import { googleConsent, googleEnabled, searchGoogle } from './google-books.js';
import { searchBooks, description, fetchCover, clean } from './catalog.js';
import * as store from './store.js';

const preference = 'folio-auto-catalog';
const pending = id => preference + ':' + id;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const normalize = value => clean(value).replace(/\s+/g, ' ').trim();
const byline = name => normalize(name).split(' ').filter(Boolean).sort().join(' ');

// An edition's localized name can differ from its work's original title.
function candidates(meta, results) {
  const title = normalize(meta.title);
  if (!title) return [];
  const exact = results.filter(b => [b.title, b.workTitle].some(t => normalize(t) === title));
  if (!exact.length) return [];
  const primary = b => byline(b.firstAuthor || b.author);
  if (!meta.author && exact.length === 1 && (title.length < 4 || !primary(exact[0]))) return [];
  return meta.author ? exact.filter(b => byline(b.author) === byline(meta.author) ||
    primary(b) === byline(meta.author)) : exact;
}

export function matchBook(meta, results) {
  const matches = candidates(meta, results);
  return matches.length === 1 ? matches[0] : undefined;
}

export class AutoCatalog {
  constructor(app) {
    this.app = app;
    this.queue = new Map();
    this.enabled = true;
    try { this.enabled = localStorage.getItem(preference) !== 'off'; } catch {}
    window.addEventListener('online', () => { this.notify(); this.run(); });
    window.addEventListener('offline', () => this.notify());
    this.syncControls();
  }

  syncControls() {
    const pt = navigator.language.startsWith('pt');
    for (const el of document.querySelectorAll('[data-auto-catalog]')) {
      el.setAttribute('aria-checked', String(this.enabled));
      if (el.dataset.autoCatalog === 'label') {
        el.textContent = (this.enabled ? '✓ ' : '') + (pt ? 'Buscar dados de novos livros' : 'Look up new books');
      }
      el.onclick = () => {
        this.enabled = !this.enabled;
        try { localStorage.setItem(preference, this.enabled ? 'on' : 'off'); } catch {}
        if (!this.enabled) for (const [id, job] of this.queue) if (!job.batch) this.cancel(id);
        this.syncControls();
      };
    }
  }

  restore() {
    for (const meta of this.app.metas) {
      try {
        if (localStorage.getItem(pending(meta.id))) this.add(meta);
      } catch {}
    }
    this.run();
  }

  notify() {
    document.getElementById('catalog-batch')?.dispatchEvent(new Event('catalogchange'));
  }

  eligible(meta) {
    return !meta.catalog && clean(meta.title) && !this.queue.has(meta.id);
  }

  add(meta, batch) {
    if ((!batch && !this.enabled) || !this.eligible(meta)) return;
    this.queue.set(meta.id, { title: meta.title, author: meta.author, batch, controller: new AbortController() });
    if (!batch) {
      try { localStorage.setItem(pending(meta.id), '1'); } catch {}
    }
  }

  startBatch(ids, google) {
    if (this.batch?.remaining) return;
    const books = this.app.metas.filter(m => ids.has(m.id) && this.eligible(m));
    if (!books.length) return;
    const batch = this.batch = {
      total: books.length, remaining: books.length, consent: google && googleConsent(),
      cache: new Map(), results: new Map(), cancelled: false,
    };
    for (const book of books) this.add(book, batch);
    this.notify();
    this.run();
  }

  cancelBatch() {
    if (!this.batch?.remaining) return;
    this.batch.cancelled = true;
    for (const [id, job] of this.queue) {
      if (job.batch === this.batch) this.cancel(id, 'cancelled', false);
    }
    this.notify();
  }

  cancel(id, outcome = 'skipped', notify = true) {
    const job = this.queue.get(id);
    if (outcome !== 'saved') job?.controller.abort();
    this.queue.delete(id);
    if (job?.batch) {
      const batch = job.batch;
      if (outcome !== 'cancelled') batch.results.set(id, outcome);
      batch.remaining--;
      if (!batch.remaining) batch.cache.clear();
    } else {
      try { localStorage.removeItem(pending(id)); } catch {}
    }
    if (notify) this.notify();
  }

  async searchGroup(job) {
    // Search several titles per request. Keep query URLs short on mobile.
    const signal = job.controller.signal;
    if (!job.group) {
      const titles = new Set();
      const jobs = [];
      for (const other of this.queue.values()) {
        if (other.batch !== job.batch || other.group) continue;
        const title = clean(other.title).slice(0, 160);
        const clause = 'title:"' + title + '"';
        if (titles.size && !titles.has(clause) &&
            (titles.size >= 8 || encodeURIComponent([...titles, clause].join(' OR ')).length > 1400)) break;
        titles.add(clause);
        jobs.push(other);
      }
      try {
        const results = await searchBooks([...titles].join(' OR '), signal, job, true);
        for (const other of jobs) other.group = { results };
      } catch (error) {
        if (!signal.aborted && navigator.onLine) {
          for (const other of jobs) other.group = { error };
        }
        throw error;
      }
    }
    if (job.group.error) throw job.group.error;
    return job.group.results;
  }

  async lookup(job, current) {
    const { batch, controller: { signal } } = job;
    const google = () => batch ? batch.consent && !batch.consent.aborted : googleEnabled();
    const query = [job.title, job.author].filter(Boolean).join(' ').slice(0, 220);
    const grouped = batch?.total >= 5;
    let results;
    try {
      results = grouped ? await this.searchGroup(job) : await searchBooks(query, signal, job);
    } catch (error) {
      if (!google() || signal.aborted || !navigator.onLine) throw error;
      results = [];
    }
    if (results === null) return null;
    const hits = candidates(job, results);
    if (hits.length > 1) return null;
    let match = hits[0];
    if (!match && google() && current() && !signal.aborted) {
      match = matchBook(job, await searchGoogle(query, signal));
      if (!google()) return null;
    }
    if (!match) return null;
    if (match.work && !grouped) match.synopsis = await description(match.work, signal).catch(() => '');
    return match;
  }

  async process(id, job) {
    const { batch, controller: { signal } } = job;
    const current = () => this.app.metas.find(b => b.id === id && !b.catalog &&
      b.title === job.title && b.author === job.author && !signal.aborted);
    if (!current()) return 'skipped';
    // Identical books share a result only within this explicit batch.
    const key = JSON.stringify([job.title, job.author]);
    let match;
    if (batch?.cache.has(key)) {
      match = batch.cache.get(key);
      if (match instanceof Error) throw match;
    } else {
      try {
        match = await this.lookup(job, current);
      } catch (error) {
        if (current() && navigator.onLine) batch?.cache.set(key, error);
        throw error;
      }
    }
    if (!current()) return 'skipped';
    if (!navigator.onLine) return 'offline';
    batch?.cache.set(key, match);
    if (!match || (match.googleId && batch?.consent?.aborted)) return 'missing';
    const { work, googleId, isbn, genre, publisher, year, rating, votes, synopsis } = match;
    const local = current();
    const cover = !batch && match.cover && local.look.coverMode === 'cloth' && !local.hasCatalogCover
      ? await fetchCover(match.cover, signal).catch(() => null) : null;
    const meta = current();
    if (!meta || !navigator.onLine) return 'skipped';
    const patch = { catalog: { work, googleId, isbn, genre, publisher, year, rating, votes, synopsis } };
    if (!meta.author && !meta.manualAuthor) patch.author = match.author;
    if (cover && !meta.hasCatalogCover && meta.look.coverMode === 'cloth') {
      patch.look = { ...meta.look, catalog: true };
      patch.hasCatalogCover = true;
    }
    if (!await store.applyLookup(meta, patch, cover, signal)) return 'skipped';
    const book = current();
    if (book) {
      Object.assign(book, patch);
      this.app.refreshMeta(book);
    }
    return 'saved';
  }

  async run() {
    if (this.running || !navigator.onLine || this.app.importing) return;
    this.running = true;
    try {
      while (this.queue.size && navigator.onLine && !this.app.importing) {
        const [id, job] = this.queue.entries().next().value;
        let outcome;
        try {
          outcome = await this.process(id, job);
        } catch (error) {
          if (!job.batch && !job.controller.signal.aborted && !job.retried &&
              (error.message === '429' || error.message === '503' || error instanceof TypeError)) {
            job.retried = true;
            if (navigator.onLine) await wait(10000);
            continue;
          }
          outcome = 'failed';
        }
        // A cancelled job may already have been replaced by a new batch.
        if (this.queue.get(id) !== job || outcome === 'offline') continue;
        if (!navigator.onLine && outcome !== 'saved') break;
        this.cancel(id, outcome);
        const ui = this.app.ui;
        if (ui.panelMode === 'details' && ui.detailsOf === id && !ui.panel.querySelector('.catalog-editor[open], input:focus, textarea:focus')) {
          const meta = this.app.metas.find(b => b.id === id);
          if (meta) {
            const y = ui.panelBody.scrollTop;
            await ui.openDetails(meta);
            ui.panelBody.scrollTop = y;
          }
        }
      }
    } finally { this.running = false; }
  }
}
