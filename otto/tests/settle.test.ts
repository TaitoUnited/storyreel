// Waiting for a page to settle: a request the next page load cancels, without a word, must not hold it up.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PageSession } from '../scripts/lib/session.ts';
import { openSession, serve, startChrome, type TestChrome, type TestServer } from './helpers.ts';

let chrome: TestChrome;
let server: TestServer;
let s: PageSession;

before(async () => {
  chrome = await startChrome();
  server = await serve({
    // Chrome fetches the favicon once a page has loaded. A page load right after cancels that fetch, and the
    // session hears neither a loadingFinished nor a loadingFailed for it.
    '/a': '<!doctype html><title>a</title><script>addEventListener("load", () => setTimeout(() => { location.href = "/b"; }, 50))</script>',
    // b has an icon of its own, since Chrome holds a second fetch of /favicon.ico until the first one ends.
    '/b': '<!doctype html><title>b</title><link rel="icon" href="/b.ico"><div id="b">b</div>',
    '/b.ico': (_q, res) => void res.writeHead(404).end(),
    '/favicon.ico': (_q, res) => void setTimeout(() => res.writeHead(404).end(), 6000),
  });
  s = await openSession(chrome, server.base);
});
after(async () => {
  await s?.close();
  server?.close();
  await chrome?.close();
});

test('a request the next page load cancels does not hold up settle', async () => {
  await s.goto('/a');
  await s.waitFor('#b');
  const start = Date.now();
  await s.settle(300, 8000);
  assert.ok(Date.now() - start < 3000, `settle took ${Date.now() - start} ms`);
});
