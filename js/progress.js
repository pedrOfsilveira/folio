// Each browser writes its own tiny Drive record. Concurrent readers never
// overwrite another device's position, even if both were offline.
import { fromOf, pagesAt, spreadOf } from './leaves.js';

export function savedPage(meta) {
  const { left, right } = pagesAt(fromOf(meta), meta.pages, meta.spread || 0);
  return (meta.side ? right || left : left || right) || meta.pages;
}

const key = meta => 'folio-position:' + meta.id;

function remember(meta, time) {
  try {
    localStorage.setItem(key(meta), JSON.stringify({ page: savedPage(meta), time }));
  } catch { /* The reader still saves the page in IndexedDB. */ }
}

function timestamp(meta) {
  try {
    const item = JSON.parse(localStorage.getItem(key(meta)));
    if (item?.page === savedPage(meta) && Number.isSafeInteger(item.time)) return item.time;
  } catch { /* No local sync history. */ }
  return 0;
}

export class ProgressSync {
  constructor(app, drive, notify, expired) {
    this.app = app;
    this.drive = drive;
    this.notify = notify;
    this.expired = expired;
    this.jobs = new Map();
    this.abort = new AbortController();
    const options = { signal: this.abort.signal };
    const wake = () => {
      if (document.hidden) return;
      for (const job of this.jobs.values()) this.schedule(job);
    };
    window.addEventListener('online', wake, options);
    document.addEventListener('visibilitychange', wake, options);
    window.addEventListener('focus', wake, options);
    const reader = app.reader;
    if (reader.active && reader.phase !== 'closing') this.open(reader.meta);
    else notify('Open a book to sync your page.');
  }

  stop() {
    this.abort.abort();
    for (const job of this.jobs.values()) clearTimeout(job.timer);
    this.jobs.clear();
  }

  open(meta) {
    if (!meta.fingerprint) return this.notify('This book has no file identifier.');
    let job = this.jobs.get(meta);
    if (!job) {
      const id = key(meta) + ':writer';
      let writer;
      try {
        writer = localStorage.getItem(id) || crypto.randomUUID();
        localStorage.setItem(id, writer);
      } catch { writer = crypto.randomUUID(); }
      job = { meta, writer, time: timestamp(meta), seen: 0, pending: false };
      this.jobs.set(meta, job);
    }
    job.open = true;
    this.schedule(job);
  }

  changed(meta) {
    const job = this.jobs.get(meta);
    if (!job) return;
    job.time = Math.max(Date.now(), job.time + 1, job.seen + 1);
    remember(meta, job.time);
    job.pending = true;
    job.due = Date.now() + 3000;
    this.schedule(job, 3000);
  }

  close(meta) {
    const job = this.jobs.get(meta);
    if (!job) return;
    job.open = false;
    job.due = 0;
    this.schedule(job);
  }

  schedule(job, delay = 0) {
    if (this.jobs.get(job.meta) !== job) return;
    clearTimeout(job.timer);
    if (!job.open && !job.pending) {
      this.jobs.delete(job.meta);
      return;
    }
    job.timer = setTimeout(() => this.check(job), delay);
  }

  async check(job) {
    if (job.running || this.jobs.get(job.meta) !== job) return;
    if (!this.app.metas.some(book => book.id === job.meta.id)) {
      this.jobs.delete(job.meta);
      return;
    }
    if (document.hidden || !navigator.onLine) {
      this.notify('Sync paused. Your page is saved locally.');
      return; // visibilitychange or online wakes paused jobs
    }
    const { meta, time } = job;
    const reader = this.app.reader;
    const signal = this.abort.signal;
    let delay = 15000;
    job.running = true;
    try {
      const records = await this.drive.positions(meta, signal);
      if (signal.aborted || this.jobs.get(meta) !== job || job.time !== time || document.hidden) return;
      const latest = records[0];
      const page = savedPage(meta);
      if (latest && latest.time >= time) {
        job.pending = false;
        if (latest.time <= job.seen) {
          if (latest.time === time) this.notify('Page synced · ' + new Date().toLocaleTimeString());
          return;
        }
        const same = latest.page === page || (meta.side == null && spreadOf(fromOf(meta), latest.page) === meta.spread);
        if (!same) {
          if (!job.open || reader.meta !== meta) return;
          if (!reader.canTurn() || reader.flights.length || reader.gesture || reader.finger || reader._saveT || reader.drawing) {
            delay = 1500;
            return;
          }
          job.seen = latest.time;
          const question = navigator.language.startsWith('pt')
            ? 'Continuar da página ' + latest.page + ' salva no Google Drive?'
            : 'Continue from page ' + latest.page + ' saved in Google Drive?';
          if (!confirm(question)) return this.notify('Kept your local page.');
          reader.resumePage(latest.page);
        }
        job.seen = job.time = latest.time;
        remember(meta, latest.time);
      } else {
        if (!time && !meta.spread && page <= 2) return this.notify('Waiting for a page turn.');
        const own = records.find(item => item.writer === job.writer);
        const stamp = time || Date.now();
        await this.drive.writePosition(meta, own?.id, { writer: job.writer, time: stamp, page }, signal);
        if (signal.aborted || job.time !== time) return;
        job.pending = false;
        job.seen = job.time = stamp;
        remember(meta, stamp);
      }
      this.notify('Page synced · ' + new Date().toLocaleTimeString());
    } catch {
      if (signal.aborted) return;
      if (!this.drive.token) return this.expired();
      this.notify('Could not sync. Your page is saved locally. Retrying…');
      delay = 30000;
    } finally {
      job.running = false;
      if (job.time !== time && job.pending) delay = Math.max(0, job.due - Date.now());
      this.schedule(job, delay);
    }
  }
}
