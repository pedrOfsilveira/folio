// Immutable chunks are reusable across devices. Only the final manifest is a
// restore point, so a failed upload cannot replace a working backup.
import { backupParts } from './backup.js';

const api = 'https://www.googleapis.com';
const folder = 'appDataFolder';
const chunkSize = 4 * 1024 * 1024;
const prefix = 'folio-v1-';

async function digest(blob) {
  const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

export class Drive {
  constructor(token) {
    this.token = token;
    this.abort = new AbortController();
  }

  close() {
    this.abort.abort();
    this.token = null;
  }

  async request(path, options = {}) {
    const res = await fetch(api + path, {
      ...options, redirect: 'error', cache: 'no-store', signal: this.abort.signal,
      headers: { Authorization: 'Bearer ' + this.token, ...options.headers },
    });
    if (res.ok) return res;
    const reason = (await res.json().catch(() => null))?.error?.errors?.[0]?.reason;
    if (res.status === 401) this.close();
    if (reason === 'storageQuotaExceeded') throw Error('Google Drive is full. Free space and try again.');
    if (res.status === 403) throw Error('Drive denied access. Check the Drive API, consent and account permissions.');
    if (res.status === 404) throw Error('A backup file is missing. Try another backup.');
    throw Error('Drive request failed (' + res.status + '). Try again.');
  }

  async list(kind) {
    let pageToken;
    const files = [];
    do {
      const params = new URLSearchParams({
        spaces: folder, q: "trashed = false and name contains '" + prefix + kind + "-'",
        fields: 'nextPageToken,files(id,name,createdTime,size)', pageSize: '1000',
      });
      if (pageToken) params.set('pageToken', pageToken);
      const data = await (await this.request('/drive/v3/files?' + params)).json();
      files.push(...data.files);
      pageToken = data.nextPageToken;
    } while (pageToken);
    return files;
  }

  async snapshots() {
    const items = await this.list('snapshot');
    return items.sort((a, b) => b.createdTime.localeCompare(a.createdTime));
  }

  async put(name, blob) {
    const boundary = 'folio-' + crypto.randomUUID();
    const meta = JSON.stringify({ name, parents: [folder] });
    const body = new Blob([
      '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n', meta,
      '\r\n--' + boundary + '\r\nContent-Type: application/octet-stream\r\n\r\n', blob,
      '\r\n--' + boundary + '--\r\n',
    ]);
    const res = await this.request('/upload/drive/v3/files?uploadType=multipart&fields=id,name,createdTime,size', {
      method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body,
    });
    const file = await res.json();
    if (!file.id || Number(file.size) !== blob.size) throw Error('Drive did not confirm the complete upload.');
    return file;
  }

  async backup(metas, status) {
    if (!metas.length) throw Error('Add a book before backing up.');
    const { files, lib } = await backupParts(structuredClone(metas), { requireAll: true });
    files.push({ name: 'library.json', blob: new Blob([JSON.stringify(lib)]) });
    const chunks = new Map((await this.list('chunk')).map(file => [file.name, file]));
    const entries = [];
    let done = 0;
    const total = files.reduce((sum, f) => sum + f.blob.size, 0);
    for (const { name, blob } of files) {
      const parts = [];
      for (let start = 0; start < blob.size; start += chunkSize) {
        const piece = blob.slice(start, start + chunkSize);
        const hash = await digest(piece);
        const key = prefix + 'chunk-' + hash;
        let file = chunks.get(key);
        if (!file || Number(file.size) !== piece.size) {
          file = await this.put(key, piece);
          chunks.set(key, file);
        }
        parts.push([file.id, hash]);
        done += piece.size;
        status('Backing up · ' + Math.floor(99 * done / total) + '%');
      }
      entries.push({ name, parts });
    }
    const manifest = new Blob([JSON.stringify({ version: 1, entries })]);
    const key = prefix + 'snapshot-' + await digest(manifest);
    if ((await this.snapshots())[0]?.name === key) return false;
    await this.put(key, manifest);
    return true;
  }

  async get(id, hash) {
    if (!/^[\w-]+$/.test(id)) throw Error('Invalid backup file ID.');
    const res = await this.request('/drive/v3/files/' + id + '?alt=media');
    const blob = await res.blob();
    if (await digest(blob) !== hash) throw Error('Backup verification failed. Try another backup.');
    return blob;
  }

  async restore(snapshot, status) {
    const data = await this.get(snapshot.id, snapshot.name.slice((prefix + 'snapshot-').length));
    const { version, entries } = JSON.parse(await data.text());
    if (version !== 1 || !Array.isArray(entries)) throw Error('Unsupported backup format.');
    const parts = new Map();
    for (const entry of entries) {
      status('Downloading file ' + (parts.size + 1) + ' of ' + entries.length);
      const pieces = [];
      for (const [id, hash] of entry.parts) pieces.push(await this.get(id, hash));
      parts.set(entry.name, new Blob(pieces));
    }
    const lib = JSON.parse(await parts.get('library.json')?.text());
    if (lib.folio !== 1 || !Array.isArray(lib.books) || !lib.books.length ||
      lib.books.some(b => !parts.has(b.file) || (b.originalName && !parts.has('originals/' + b.id)))) {
      throw Error('Incomplete Folio backup.');
    }
    return { lib, parts };
  }
}
