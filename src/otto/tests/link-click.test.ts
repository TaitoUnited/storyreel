// A click on a link must open its page. A client-side router changes the address without a page load, and the
// page may add to the address once it has opened, as a blog list adds its paging.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { Demo } from '../scripts/lib/demo.ts';
import { PACES } from '../scripts/lib/pacing.ts';
import { Tts } from '../scripts/lib/tts.ts';
import type { Timeline } from '../scripts/lib/timeline.ts';
import type { PageSession } from '../scripts/lib/session.ts';
import { tempDir, openSession, serve, startChrome, type TestChrome, type TestServer } from './helpers.ts';

const PAGE = `<!doctype html><body style="margin:0;font:16px sans-serif">
<a id="routed" href="/blog/" style="display:block;margin:100px 0 0 200px;width:200px;height:40px">routed</a>
<a id="cancelled" href="/blog/" style="display:block;margin:40px 0 0 200px;width:200px;height:40px">cancelled</a>
<script>
  routed.addEventListener('click', (e) => {
    e.preventDefault();
    history.pushState(null, '', '/blog/');
    setTimeout(() => history.replaceState(null, '', '/blog/?posts=30'), 50);
  });
  cancelled.addEventListener('click', (e) => e.preventDefault());
</script>`;

let chrome: TestChrome;
let server: TestServer;
let s: PageSession;

function newDemo() {
  const timeline: Timeline = { meta: {} as Timeline['meta'], durationMs: 0, events: [], cuts: [], narration: [], chapters: [] };
  process.env.TTS_PROVIDER = 'none';
  return new Demo({
    mode: 'record', session: s, pace: PACES.brisk, lang: 'en', tts: new Tts(tempDir('tts')), capture: null, timeline,
    story: { key: 'T-1', title: 'Test', acceptance: [] } as never, footer: '', log: () => {},
  });
}

before(async () => {
  chrome = await startChrome();
  server = await serve({ '/': PAGE });
  s = await openSession(chrome, server.base);
});
after(async () => {
  await s?.close();
  server?.close();
  await chrome?.close();
});

async function freshPage() {
  await s.goto('/');
  await s.overlay('activate', { cursor: { x: 800, y: 700, visible: true }, chip: null, caption: null });
}

test('a link whose page adds a query to the address counts as opened', async () => {
  await freshPage();
  await newDemo().click('#routed');
  assert.equal(await s.eval(() => location.pathname + location.search), '/blog/?posts=30');
});

test('a click on a link to the page already open passes', async () => {
  await freshPage();
  const demo = newDemo();
  await demo.click('#routed');
  await demo.click('#routed');
});

test('a link the page cancels still fails', async () => {
  await freshPage();
  await assert.rejects(newDemo().click('#cancelled'), /clicking the link to .*\/blog\/ did not open it/);
});
