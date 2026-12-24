// The key and consent live only for this page. No Drive or storage access.
import { requestSlot, checkResponse } from './catalog.js';

let session;
export const googleConsent = () => session?.controller.signal;
export const googleEnabled = () => Boolean(session);
export const googleName = () => navigator.language.startsWith('pt') ? 'Google Livros' : 'Google Books';
export const googleBadge = '<img class="google-badge" src="assets/poweredby.png" alt="Powered by Google">';
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);

export function googleLink(id) {
  return validId(id) ? `<a target="_blank" rel="noopener noreferrer" href="https://books.google.com/books?id=${id}">${googleName()}</a>` : '';
}

export function mountGoogleSettings(root) {
  const tr = (en, br) => navigator.language.startsWith('pt') ? br : en;
  const active = googleEnabled();
  root.innerHTML = `<h3>${googleName()}</h3>
    <p class="quiet">${tr(
      'Optional until reload. With automatic lookup on, sends title and author if Open Library cannot identify a new book. Manual searches send your query only when you choose Google Books.',
      'Opcional até recarregar a página. Com a busca automática ativa, envia título e autor se a Open Library não identificar um livro novo. Na busca manual, só envia a consulta quando você escolhe Google Livros.')}</p>
    ${active ? '' : `<label for="books-key">${tr('Dedicated Books API key', 'Chave exclusiva da Books API')}</label>
      <div class="card"><input id="books-key" type="password" autocomplete="off" spellcheck="false"></div>
      <p class="quiet">${tr('Visible in browser requests. Restrict to Books API and this site.','Visível nas requisições do navegador. Restrinja à Books API e a este site.')}</p>`}
    <button type="button" class="btn" id="toggle-books">${active ? tr('Disable', 'Desativar') : tr('Enable', 'Ativar')}</button>`;
  const button = root.querySelector('button');
  const input = root.querySelector('input');
  if (input) {
    button.disabled = true;
    input.oninput = () => button.disabled = !input.value.trim();
  }
  button.onclick = () => {
    session?.controller.abort();
    session = active ? undefined : { key: input.value.trim(), controller: new AbortController() };
    mountGoogleSettings(root);
  };
}

const text = value => typeof value === 'string' ? value.trim() : '';
const strings = values => Array.isArray(values) ? values.map(text).filter(Boolean) : [];

export async function searchGoogle(query, signal) {
  if (!session || !navigator.onLine) return [];
  const digits = query.replace(/[\s-]/g, '').toUpperCase();
  const isbn = /^(?:\d{9}[\dX]|\d{13})$/.test(digits) ? digits : '';
  const params = new URLSearchParams({
    q: isbn ? 'isbn:' + isbn : query, printType: 'books', maxResults: 10,
    fields: 'items(id,volumeInfo(title,authors,publisher,publishedDate,industryIdentifiers,categories,description,averageRating,ratingsCount))',
  });
  await requestSlot('google', AbortSignal.any([signal, googleConsent()]));
  const combined = AbortSignal.any([signal, session.controller.signal, AbortSignal.timeout(15000)]);
  const response = await fetch('https://www.googleapis.com/books/v1/volumes?' + params, {
    headers: { 'X-Goog-Api-Key': session.key }, credentials: 'omit', cache: 'no-store',
    redirect: 'error', referrerPolicy: 'strict-origin', signal: combined,
  });
  checkResponse('google', response);
  const data = await response.json();
  combined.throwIfAborted();
  const books = [];
  for (const item of data.items || []) {
    const v = item?.volumeInfo;
    if (!validId(item?.id) || !text(v?.title)) continue;
    const authors = strings(v.authors);
    const ids = Array.isArray(v.industryIdentifiers) ? v.industryIdentifiers : [];
    const numbers = ids.filter(i => ['ISBN_13','ISBN_10'].includes(i?.type)).map(i => text(i.identifier));
    books.push({
      googleId: item.id, title: text(v.title), author: authors.join(', '), firstAuthor: authors[0],
      publisher: text(v.publisher), year: text(v.publishedDate), genre: strings(v.categories).join(' · '),
      isbn: numbers.includes(isbn) ? isbn : numbers.find(n => n.length === 13) || numbers[0] || '',
      synopsis: text(v.description), rating: v.averageRating > 0 && v.averageRating <= 5 ? String(Number(v.averageRating)) : '',
      votes: Number(v.ratingsCount) || 0,
    });
  }
  return books;
}
