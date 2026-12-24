import { googleBadge, googleEnabled, googleName } from './google-books.js';

export function mountBatch(root, ui, picked, selecting, toggleSelection) {
  const tr = (en, br) => navigator.language.startsWith('pt') ? br : en;
  const catalog = ui.app.autoCatalog;
  const q = selector => root.querySelector(selector);
  root.innerHTML = `
    <summary>${tr('Find missing book details', 'Buscar dados que faltam')}</summary>
    <p class="quiet">${tr('Sends titles and authors to Open Library. Only books without catalog details or pending searches are included. Covers stay unchanged.',
      'Envia títulos e autores à Open Library. Inclui apenas livros sem dados de catálogo e sem busca pendente. As capas são mantidas.')}</p>
    <div class="batch-actions">
      ${googleEnabled() ? `<label><input type="checkbox"> ${tr('Also try', 'Tentar também no')} ${googleName()} ${googleBadge}</label>` : ''}
      <button type="button" class="btn" data-batch="pick"></button>
      <button type="button" class="btn main" data-batch="start"></button>
    </div>
    <output role="status"></output>
    <progress aria-label="${tr('Lookup progress','Progresso da busca')}" hidden></progress>
    <button type="button" class="btn" data-batch="cancel" hidden>${tr('Cancel lookup','Cancelar busca')}</button>
    <button type="button" class="btn" data-batch="retry" hidden></button>
    <div class="batch-review"></div>`;
  const start = q('[data-batch=start]'), pick = q('[data-batch=pick]');
  const retry = q('[data-batch=retry]'), cancel = q('[data-batch=cancel]');
  const progress = q('progress'), output = q('output'), review = q('.batch-review');
  const available = () => ui.app.metas.filter(m => catalog.eligible(m));
  const targets = () => available().filter(m => !selecting() || picked.has(m.id));
  const retryable = () => available().filter(m => ['missing','failed'].includes(catalog.batch?.results.get(m.id)));
  const run = books => {
    const google = q('input');
    catalog.startBatch(new Set(books.map(m => m.id)), google?.checked);
    if (google) google.checked = false;
  };
  start.onclick = () => run(targets());
  pick.onclick = toggleSelection;
  cancel.onclick = () => catalog.cancelBatch();
  retry.onclick = () => run(retryable());

  function render() {
    const batch = catalog.batch;
    const busy = !!batch?.remaining;
    q('.batch-actions').hidden = busy;
    cancel.hidden = !busy;
    progress.hidden = !busy;
    retry.hidden = true;
    if (!busy) {
      const count = targets().length;
      start.disabled = !count;
      start.textContent = (selecting() ? tr('Search selected','Buscar selecionados') :
        tr('Search all missing','Buscar todos sem dados')) + ' (' + count + ')';
      pick.textContent = selecting() ? tr('Exit selection','Sair da seleção') : tr('Select books','Selecionar livros');
    }
    if (!batch) {
      output.textContent = available().length ? '' : tr('No books need a lookup.', 'Nenhum livro precisa de busca.');
      return;
    }
    const done = batch.results.size;
    progress.max = batch.total;
    progress.value = done;
    const state = busy ? (navigator.onLine ? tr('Searching','Buscando') : tr('Waiting for connection','Aguardando conexão'))
      : batch.cancelled ? tr('Cancelled','Cancelado') : tr('Finished','Concluído');
    const counts = { saved:0, missing:0, failed:0, skipped:0 };
    for (const outcome of batch.results.values()) if (outcome in counts) counts[outcome]++;
    const labels = { saved:tr('updated','atualizados'), missing:tr('no safe match','sem correspondência segura'),
      failed:tr('failed','com erro'), skipped:tr('skipped','ignorados') };
    const summary = Object.keys(counts).filter(k => counts[k]).map(k => counts[k] + ' ' + labels[k]);
    output.textContent = [state + ' ' + done + '/' + batch.total, ...summary].join(' · ');
    review.replaceChildren();
    if (busy) return;
    const books = retryable();
    retry.hidden = !books.length;
    retry.textContent = tr('Retry unresolved','Tentar novamente') + ' (' + books.length + ')';
    for (const book of books) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = tr('Review','Revisar') + ' · ' + book.title + ' · ' + labels[batch.results.get(book.id)];
      button.onclick = async () => {
        await ui.openDetails(book);
        const editor = ui.panel.querySelector('.catalog-editor');
        if (editor && ui.detailsOf === book.id) editor.open = true;
      };
      review.append(button);
    }
  }
  root.addEventListener('catalogchange', render);
  root.open = Boolean(catalog.batch);
  render();
  return render;
}
