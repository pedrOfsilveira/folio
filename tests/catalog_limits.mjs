// node --test tests/catalog_limits.mjs (Node 22+)
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkResponse, requestSlot } from '../js/catalog.js';

test('shared request spacing, independent providers, Retry-After and cancellation', async () => {
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  const signal = new AbortController().signal;
  await requestSlot('openlibrary', signal);
  const start = Date.now();
  const waiting = requestSlot('openlibrary', signal);
  const rateLimit = new Response(null, { status: 429, headers: { 'Retry-After': '2' } });
  assert.throws(() => checkResponse('openlibrary', rateLimit), /429/);
  await requestSlot('google', signal);
  const cancel = new AbortController();
  const pending = requestSlot('google', cancel.signal);
  cancel.abort();
  await assert.rejects(pending, { name:'AbortError' });
  await waiting;
  assert.ok(Date.now() - start >= 1990);
  const next = Date.now();
  await requestSlot('openlibrary', signal);
  assert.ok(Date.now() - next >= 1090);
});
