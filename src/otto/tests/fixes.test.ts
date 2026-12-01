// Fixes from a review: hash-only navigation, text checks on form fields, late checkboxes, a closed connection,
// secret field names and odd capture sizes.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { connectBrowser } from '../scripts/lib/cdp.ts';
import { even } from '../scripts/lib/capture.ts';
import { Demo, SECRET_FIELD } from '../scripts/lib/demo.ts';
import { PACES } from '../scripts/lib/pacing.ts';
import { Tts } from '../scripts/lib/tts.ts';
import type { Timeline } from '../scripts/lib/timeline.ts';
import type { PageSession } from '../scripts/lib/session.ts';
import { tempDir, openSession, serve, startChrome, type TestChrome, type TestServer } from './helpers.ts';

const PAGE = `<!doctype html><body style="margin:40px">
<p id="top">top</p>
<input id="name" value="Ada Lovelace">
<select id="size"><option value="s">Small</option><option value="l" selected>Large</option></select>
<div id="later"></div>
<script>setTimeout(() => { later.innerHTML = '<input type="checkbox" id="agree" checked style="width:30px;height:30px">'; }, 600)</script>`;

let chrome: TestChrome;
let server: TestServer;
let s: PageSession;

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

function newDemo() {
  const timeline: Timeline = { meta: {} as Timeline['meta'], durationMs: 0, events: [], cuts: [], narration: [], chapters: [] };
  process.env.TTS_PROVIDER = 'none';
  return new Demo({
    mode: 'record', session: s, pace: PACES.brisk, lang: 'en', tts: new Tts(tempDir('tts')), capture: null, timeline,
    story: { key: 'T-1', title: 'Test', acceptance: [] } as never, footer: '', log: () => {},
  });
}

test('goto to a #fragment of the open page returns without waiting for a load', async () => {
  await s.goto('/');
  const started = Date.now();
  await s.goto('/#later');
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
  assert.equal(await s.eval(() => location.hash), '#later');
});

test('waitFor with text reads an input value and a selected option', async () => {
  await s.goto('/');
  await s.waitFor('#name', { text: 'Lovelace', timeout: 1500 });
  await s.waitFor('#size', { text: 'Large', timeout: 1500 });
});

test('check() leaves a checkbox alone when it appears already checked', async () => {
  await s.goto('/');
  const demo = newDemo();
  await demo.check('#agree', true);
  assert.equal(await s.eval(() => (document.querySelector('#agree') as HTMLInputElement).checked), true);
});

test('a command sent after the connection closed fails at once', async () => {
  const cdp = await connectBrowser(chrome.port);
  cdp.close();
  await new Promise((r) => setTimeout(r, 100));
  await assert.rejects(cdp.send('Browser.getVersion'), /connection closed/);
});

test('arguments reach the page as they were given, whatever characters they hold', async () => {
  await s.goto('/');
  const odd = ['</script><script>', 'a < b', 'line\u2028and\u2029paragraph', 'back\\slash "quoted"', { nested: ['<'] }];
  assert.deepEqual(await s.eval((...given: unknown[]) => given, ...odd), odd);
});

test('secret field names', () => {
  for (const name of ['password', 'api_key', 'apiKey', 'pin', 'pin_code', 'otp', 'one-time-code', 'cc-number', 'cvv']) assert.match(name, SECRET_FIELD, name);
  for (const name of ['spinner', 'footprint', 'shipping', 'name', 'email']) assert.doesNotMatch(name, SECRET_FIELD, name);
});

test('capture sizes are rounded up to even numbers for H.264', () => {
  assert.deepEqual([even(1599), even(1600), even(901)], [1600, 1600, 902]);
});
