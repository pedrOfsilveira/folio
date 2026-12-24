// Manual and background lookups share the public API request budget.
const nextRequest = new Map();

export async function requestSlot(provider, signal) {
  signal.throwIfAborted();
  while (nextRequest.get(provider) > Date.now()) {
    await new Promise((resolve, reject) => {
      const stop = () => { clearTimeout(timer); reject(signal.reason); };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', stop);
        resolve();
      }, Math.min(60000, nextRequest.get(provider) - Date.now()));
      signal.addEventListener('abort', stop, { once: true });
    });
    signal.throwIfAborted();
  }
  if (!navigator.onLine) throw TypeError('Offline');
  nextRequest.set(provider, Date.now() + 1100);
}

export function checkResponse(provider, response) {
  if (response.ok) return;
  if ([429, 503].includes(response.status)) {
    const retry = response.headers.get('Retry-After');
    const until = /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry);
    nextRequest.set(provider, Math.max(nextRequest.get(provider), until || Date.now() + 10000));
  }
  throw Error(String(response.status));
}
const base = 'https://openlibrary.org';
const fields = ['key','title','author_name','cover_i','ratings_average','ratings_count','subject',
  'first_publish_year','editions','editions.key','editions.title','editions.cover_i',
  'editions.publisher','editions.publish_date','editions.isbn'].join(',');
const text = v => typeof v === 'string' ? v.trim() : '';
const list = v => Array.isArray(v) ? v.map(text).filter(Boolean) : [];
export const clean = s => text(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const workKey = /^\/works\/OL\d+W$/;

async function request(url, signal) {
  const provider = url.startsWith(base + '/') ? 'openlibrary' : 'covers';
  await requestSlot(provider, signal);
  const response = await fetch(url, {
    credentials: 'omit', referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  checkResponse(provider, response);
  return response;
}

export async function searchBooks(query, signal, meta, grouped = false) {
  const digits = query.replace(/[\s-]/g, '').toUpperCase();
  const isbn = /^(?:\d{9}[\dX]|\d{13})$/.test(digits) ? digits : '';
  const params = new URLSearchParams({
    q: isbn ? 'isbn:' + isbn : query, fields, limit: grouped ? 100 : 8,
    lang: navigator.language.startsWith('pt') ? 'pt' : 'en',
  });
  const data = await (await request(base + '/search.json?' + params, signal)).json();
  // A truncated set cannot establish a unique match for any one title.
  if (grouped && (data.numFoundExact === false || data.numFound > data.docs.length ||
      (data.numFound == null && data.docs.length >= 100))) return null;
  const terms = clean(query).split(' ').filter(Boolean);
  const books = [];
  for (const work of data.docs) {
    if (!workKey.test(work.key)) continue;
    const ed = work.editions?.docs?.[0] || {};
    const subjects = list(work.subject).filter(s => s.length <= 55);
    const genres = subjects.filter(s => /fiction|romance|fantasy|fantasia|mystery|poetry|poesia|biograf|biograph|horror|drama|thriller|adventure|aventura|hist[oó]ria|ficção|novel/i.test(s));
    const ids = list(ed.isbn);
    const title = text(ed.title) || text(work.title);
    if (!title) continue;
    const author = list(work.author_name).join(', ');
    const full = clean(title + ' ' + author);
    const score = (isbn && ids.includes(isbn) ? 100 : 0) + (clean(title) === clean(meta.title) ? 10 : 0)
      + (meta.author && clean(author) === clean(meta.author) ? 8 : 0)
      + terms.filter(t => full.includes(t)).length * 4;
    const average = Number(work.ratings_average);
    books.push({
      score, work: work.key, workTitle: text(work.title), firstAuthor: list(work.author_name)[0], title, author, publisher: list(ed.publisher)[0] || '',
      year: String(ed.publish_date?.[0] || work.first_publish_year || ''),
      isbn: ids.includes(isbn) ? isbn : ids.find(s => s.length === 13) || ids[0] || '',
      genre: (genres.length ? genres : subjects).slice(0, 3).join(' · '),
      rating: average > 0 && average <= 5 ? average.toFixed(1) : '',
      votes: Number(work.ratings_count) || 0, cover: ed.cover_i || work.cover_i,
    });
  }
  return books.sort((a, b) => b.score - a.score);
}

export async function description(work, signal) {
  if (!workKey.test(work)) return '';
  const data = await (await request(base + work + '.json', signal)).json();
  return text(data.description?.value || data.description).replace(/\*\*/g, '').slice(0, 8000);
}

export function coverUrl(id, size = 'M') {
  return Number.isSafeInteger(id) && id > 0 ? 'https://covers.openlibrary.org/b/id/' + id + '-' + size + '.jpg?default=false' : '';
}

export async function fetchCover(value, signal) {
  const blob = value instanceof File ? value : await (await request(coverUrl(value, 'L'), signal)).blob();
  if (blob.size > 8000000 || !['image/jpeg','image/png','image/webp'].includes(blob.type)) throw Error('Invalid cover');
  const image = await createImageBitmap(blob);
  try {
    if (image.width < 2 || image.height < 2) throw Error('Empty cover');
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1400 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(Error('Invalid cover')), 'image/jpeg', 0.9));
  } finally { image.close(); }
}

export function fileStem(author, title) {
  const clean = [author, title].filter(Boolean).join(' - ').normalize('NFC')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim();
  let name = '', length = 0;
  const encoder = new TextEncoder();
  for (const char of clean) {
    length += encoder.encode(char).length;
    if (length > 220) break;
    name += char;
  }
  name = name.replace(/[. ]+$/, '') || 'Book';
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ? '_' + name : name;
}
