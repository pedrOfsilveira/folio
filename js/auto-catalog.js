import { googleEnabled, searchGoogle } from './google-books.js';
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
    window.addEventListener('online', () => this.run());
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
        if (!this.enabled) for (const id of this.queue.keys()) this.cancel(id);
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

  add(meta) {
    if (!this.enabled || meta.catalog || !meta.title || this.queue.has(meta.id)) return;
    this.queue.set(meta.id, { title: meta.title, author: meta.author, controller: new AbortController() });
    try { localStorage.setItem(pending(meta.id), '1'); } catch {}
  }

  cancel(id) {
    this.queue.get(id)?.controller.abort();
    this.queue.delete(id);
    try { localStorage.removeItem(pending(id)); } catch {}
  }

  async run() {
    if (this.running || !this.enabled || !navigator.onLine || this.app.importing) return;
    this.running = true;
    try {
      while (this.queue.size && navigator.onLine && !this.app.importing) {
        const [id, job] = this.queue.entries().next().value;
        const signal = job.controller.signal;
        const current = () => this.app.metas.find(b => b.id === id && !b.catalog && b.title === job.title && b.author === job.author);
        try {
          if (current()) {
            const query = [job.title, job.author].filter(Boolean).join(' ').slice(0, 220);
            let results;
            try {
              results = await searchBooks(query, signal, job);
            } catch (error) {
              if (!googleEnabled() || signal.aborted || !navigator.onLine) throw error;
              results = [];
            }
            const hits = candidates(job, results);
            // Multiple plausible editions require manual review, even across providers.
            let match = hits.length === 1 ? hits[0] : undefined;
            if (!hits.length && googleEnabled() && current() && !signal.aborted) {
              const alternatives = await searchGoogle(query, signal);
              match = matchBook(job, alternatives);
              if (!googleEnabled()) match = undefined;
            }
            if (match && current()) {
              const { work, googleId, isbn, genre, publisher, year, rating, votes } = match;
              const synopsis = googleId ? match.synopsis : await description(work, signal).catch(() => '');
              const local = current();
              const cover = match.cover && local?.look.coverMode === 'cloth' && !local.hasCatalogCover
                ? await fetchCover(match.cover, signal).catch(() => null) : null;
              const meta = current();
              if (meta && !signal.aborted && navigator.onLine) {
                const patch = { author: meta.author || match.author, catalog: { work, googleId, isbn, genre, publisher, year, rating, votes, synopsis } };
                if (cover && !meta.hasCatalogCover && meta.look.coverMode === 'cloth') {
                  patch.look = { ...meta.look, catalog: true };
                  patch.hasCatalogCover = true;
                }
                const saved = await store.applyLookup(meta, patch, cover);
                if (saved && current() && !signal.aborted) {
                  const book = current();
                  Object.assign(book, patch);
                  this.app.refreshMeta(book);
                }
              }
            }
          }
        } catch (error) {
          if (!signal.aborted && (error.message === '429' || error.message === '503' || error instanceof TypeError) && !job.retried) {
            job.retried = true;
            if (navigator.onLine) await wait(10000);
            continue;
          }
        }
        if (!navigator.onLine) break;
        this.cancel(id);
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
