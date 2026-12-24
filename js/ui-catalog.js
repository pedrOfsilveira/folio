import { googleBadge, googleEnabled, googleLink, googleName, searchGoogle } from './google-books.js';
import { coverUrl, description, fetchCover, fileStem, searchBooks } from './catalog.js';
import { esc } from './ui-common.js';
import { saveCatalog } from './store.js';

export function mountCatalog(root, ui, meta, timeLabel = '') {
  const pt = navigator.language.startsWith('pt');
  const tr = (en, br) => pt ? br : en;
  const q = s => root.querySelector(s);
  const current = () => root.isConnected && ui.panelMode === 'details' && !ui.panel.hidden;
  const c = meta.catalog || {};
  const labels = {
    title: tr('Title', 'Título'), author: tr('Author', 'Autor'), genre: tr('Genre / subjects', 'Gênero / assuntos'),
    publisher: tr('Publisher', 'Editora'), year: tr('Year', 'Ano'), isbn: 'ISBN',
  };
  const rating = item => item.rating ? '★ ' + item.rating + '/5 · ' + (item.googleId ? googleName() : 'Open Library') + ' (' + item.votes + ')' : '';
  const genres = String(c.genre || '').split(' · ').filter(Boolean);
  const facts = [
    [tr('Publisher', 'Editora'), c.publisher], [tr('Published', 'Publicação'), c.year],
    ['ISBN', c.isbn], [tr('Reading time','Tempo de leitura'), timeLabel],
  ].filter(([, value]) => value);
  const waiting = ui.app.autoCatalog.queue.has(meta.id);
  const googleSource = googleLink(c.googleId);
  const openSource = /^\/works\/OL\d+W$/.test(c.work)
    ? `<a href="https://openlibrary.org${esc(c.work)}" target="_blank" rel="noopener noreferrer">Open Library</a>` : '';
  root.innerHTML = `
    ${waiting ? `<p class="quiet" role="status">${navigator.onLine ? tr('Looking up book details…','Buscando dados do livro…') : tr('Will search when online','Busca pendente até a conexão voltar')}</p>` : ''}
    ${genres.length ? `<div class="book-genres">${genres.map(g => '<span>' + esc(g) + '</span>').join('')}</div>` : ''}
    ${c.synopsis ? `<div class="book-summary"><h3>${tr('Synopsis','Sinopse')}</h3>
      <p class="synopsis" id="book-description">${esc(c.synopsis)}</p>
      <button type="button" class="read-more" aria-controls="book-description" aria-expanded="false" hidden>${tr('Read more','Ler mais')}</button></div>` : ''}
    ${facts.length ? `<dl class="book-facts">${facts.map(([k,v]) => '<div><dt>' + k + '</dt><dd>' + esc(v) + '</dd></div>').join('')}</dl>` : ''}
    ${googleSource ? `<div class="google-source">${googleBadge}${googleSource}</div>` : ''}
    ${openSource ? `<div class="book-source">${tr('Source','Fonte')} · ${openSource}</div>` : ''}
    <details class="catalog-editor">
      <summary>${meta.catalog ? tr('Edit or find another edition','Editar ou buscar outra edição') : tr('Find book details', 'Buscar dados do livro')}</summary>
      <p class="quiet">${tr('Search Open Library by title, author or ISBN. Your file stays on this device.', 'Busque por título, autor ou ISBN na Open Library. O arquivo fica no aparelho.')}</p>
      <form class="line"><div class="card"><input type="search" aria-label="Title / ISBN" maxlength="220" required></div>
        <button class="btn" type="submit">${tr('Search', 'Buscar')}</button></form>
      ${googleEnabled() ? `<div class="google-source"><button type="button" class="btn search-google">${tr('Search Google Books', 'Buscar no Google Livros')}</button>${googleBadge}</div>` : ''}
      <p class="quiet" role="status"></p>
      <div class="catalog-results"></div>
      <button type="button" class="btn manual">${tr('Edit manually', 'Editar manualmente')}</button>
      <div class="catalog-review" hidden></div>
    </details>`;
  const more = q('.read-more');
  if (more) {
    const paragraph = q('.synopsis');
    const measure = () => {
      if (!paragraph.isConnected || !paragraph.clientHeight) return;
      more.hidden = !paragraph.classList.contains('expanded') && paragraph.scrollHeight <= paragraph.clientHeight + 1;
    };
    requestAnimationFrame(measure);
    document.fonts.ready.then(measure);
    more.onclick = () => {
      const expanded = paragraph.classList.toggle('expanded');
      more.setAttribute('aria-expanded', String(expanded));
      more.textContent = expanded ? tr('Show less','Mostrar menos') : tr('Read more','Ler mais');
    };
  }
  const input = q('input');
  const results = q('.catalog-results'), review = q('.catalog-review'), status = q('.catalog-editor [role=status]');
  let controller, saving = false;
  root.addEventListener('keydown', e => e.stopPropagation());
  q('.catalog-editor').ontoggle = e => {
    if (e.target.open && !input.value) input.value = meta.catalog?.isbn || [meta.title, meta.author].filter(Boolean).join(' ');
  };

  function reset() {
    controller?.abort();
    controller = new AbortController();
    status.textContent = '';
    review.hidden = true;
    results.replaceChildren();
    return controller.signal;
  }

  q('form').onsubmit = async e => {
    e.preventDefault();
    search(false);
  };
  const google = q('.search-google');
  if (google) google.onclick = () => search(true);

  async function search(useGoogle) {
    if (saving || !input.value.trim()) return;
    const signal = reset();
    status.textContent = tr('Searching…', 'Buscando…');
    try {
      const books = await (useGoogle ? searchGoogle : searchBooks)(input.value.trim(), signal, meta);
      if (signal.aborted || !current()) return;
      status.textContent = books.length ? tr('Choose a result to review', 'Escolha um resultado para revisar') :
        tr('No matches. Try an ISBN or a shorter title.', 'Nenhum resultado. Tente o ISBN ou um título mais curto.');
      for (const book of books) {
        const b = document.createElement('button');
        b.type = 'button';
        const url = coverUrl(book.cover);
        const details = [book.author, book.isbn, [book.publisher, book.year].filter(Boolean).join(' · '), rating(book)].filter(Boolean);
        b.innerHTML = `${url ? '<img referrerpolicy="no-referrer" alt="" src="' + esc(url) + '">' : ''}
          <span><strong>${esc(book.title)}</strong>${details.map(v => '<small>' + esc(v) + '</small>').join('')}</span>`;
        if (url) b.querySelector('img').onerror = e => e.target.hidden = true;
        b.onclick = () => edit(book);
        results.append(b);
        if (book.googleId) results.insertAdjacentHTML('beforeend', googleLink(book.googleId));
      }
    } catch (err) {
      if (!signal.aborted) status.textContent = useGoogle && ['400','401','403'].includes(err.message) ?
        tr('Check your Books API key and restrictions.', 'Verifique a chave da Books API e suas restrições.') :
        err.message === '429' ?
        tr('Too many searches. Try again shortly.', 'Muitas buscas. Tente de novo em instantes.') :
        tr('Catalog unavailable. You can edit offline.', 'Catálogo indisponível. Você pode editar offline.');
    }
  }

  q('.manual').onclick = () => edit();
  async function edit(book) {
    if (saving) return;
    const signal = reset();
    const item = book ? { ...book } : { ...c, title: meta.title, author: meta.author };
    if (book && !book.googleId) {
      status.textContent = tr('Loading synopsis…', 'Carregando sinopse…');
      try { item.synopsis = await description(book.work, signal); } catch { /* Other fields remain usable. */ }
      if (signal.aborted || !current()) return;
    }
    if (book) {
      // Don't erase manually entered details when the catalog is incomplete.
      for (const k of ['genre', 'publisher', 'year', 'isbn', 'synopsis']) {
        if (!item[k] || (book.googleId && c[k])) item[k] = c[k] || '';
      }
      if (book.googleId) {
        item.title = meta.title || item.title;
        item.author = meta.author || item.author;
      }
      status.textContent = item.synopsis ? '' : tr('No synopsis available.', 'Sinopse indisponível.');
    }
    const url = book && coverUrl(book.cover);
    const ext = meta.originalName?.match(/\.(epub|mobi|azw3|fb2)$/i)?.[0];
    review.hidden = false;
    review.innerHTML = `
      <div class="line">
        ${url ? '<img alt="" referrerpolicy="no-referrer" src="' + esc(url) + '">' : ''}
        <div>${rating(item) ? '<p class="quiet">' + esc(rating(item)) + '</p>' : ''}
        ${url ? '<label><input type="checkbox" class="use-cover" ' + (meta.hasCatalogCover ? '' : 'checked') + '> ' + tr('Use this cover', 'Usar esta capa') + '</label>' : ''}
        ${item.googleId ? googleLink(item.googleId) : book ? '<a target="_blank" rel="noopener noreferrer" href="https://openlibrary.org' + esc(book.work) + '">Open Library</a>' : ''}</div>
      </div>
      <label>${tr('Choose a cover from this device', 'Escolher capa do aparelho')}<input type="file" accept="image/jpeg,image/png,image/webp"></label>
      ${Object.entries(labels).map(([k, label]) => `<label>${label}<div class="card"><input type="text" name="${k}" maxlength="300" value="${esc(item[k] || (k === 'author' ? meta.author : ''))}"></div></label>`).join('')}
      <label>${tr('Synopsis', 'Sinopse')}<textarea rows="5" maxlength="8000">${esc(item.synopsis)}</textarea></label>
      <label><input class="rename" type="checkbox" ${item.googleId ? '' : 'checked'}> ${tr('Rename in Folio and downloads', 'Renomear no Folio e nos downloads')}</label>
      <p class="quiet filename"></p><p role="alert"></p>
      <div class="line"><button type="button" class="btn cancel">${tr('Cancel', 'Cancelar')}</button>
      <button type="button" class="btn main apply">${tr('Apply', 'Aplicar')}</button></div>`;
    const val = k => q('[name="' + k + '"]').value.trim();
    const stem = () => fileStem(val('author'), val('title'));
    const preview = () => {
      q('.filename').textContent = q('.rename').checked ? stem() + (ext || '.pdf') : (meta.originalName || meta.fileName);
    };
    review.oninput = preview;
    preview();
    q('.cancel').onclick = () => {
      if (!saving) { reset(); q('.catalog-editor').open = false; }
    };
    q('.apply').onclick = async () => {
      if (!val('title')) return q('[name=title]').focus();
      if (saving) return;
      saving = true;
      const file = q('input[type=file]').files[0];
      const useCover = file || q('.use-cover')?.checked;
      const catalog = { synopsis: q('textarea').value.trim(), rating: item.rating, votes: item.votes, work: item.work, googleId: item.googleId };
      for (const k of ['genre', 'publisher', 'year', 'isbn']) catalog[k] = val(k);
      const patch = { title: val('title'), author: val('author'), catalog };
      if (q('.rename').checked) {
        patch.fileName = stem() + '.pdf';
        if (ext) patch.originalName = stem() + ext;
      }
      const controls = root.querySelectorAll('button, input, textarea');
      controls.forEach(el => el.disabled = true);
      const alert = q('[role=alert]');
      alert.textContent = tr('Saving…', 'Salvando…');
      let cover;
      try {
        if (useCover) {
          cover = await fetchCover(file || item.cover, signal);
          patch.hasCatalogCover = true;
          patch.look = { ...meta.look, catalog: true };
        }
        if (!current()) return;
        if (!ui.app.metas.includes(meta)) throw Error('Stale book');
        ui.app.autoCatalog.cancel(meta.id);
        if (!await saveCatalog(meta.id, patch, cover)) throw Error('Stale book');
        Object.assign(meta, patch);
        ui.app.refreshMeta(meta);
        if (current()) {
          ui.openDetails(meta);
          ui.syncName();
          ui.toast(tr('Book updated', 'Livro atualizado'));
        }
      } catch {
        alert.textContent = useCover && !cover ?
          tr('Cover unavailable. Try another image (up to 8 MB).', 'Capa indisponível. Tente outra imagem (até 8 MB).') :
          tr('Could not save. Check device storage.', 'Não foi possível salvar. Confira o espaço disponível.');
      } finally {
        saving = false;
        controls.forEach(el => el.disabled = false);
      }
    };
  }
}
