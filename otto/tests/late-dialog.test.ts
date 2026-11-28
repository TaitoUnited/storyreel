// A confirm that opens only after the click's request returns belongs to that click, not to the next action.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { Demo } from '../scripts/lib/demo.ts';
import { PACES } from '../scripts/lib/pacing.ts';
import { Tts } from '../scripts/lib/tts.ts';
import type { Timeline } from '../scripts/lib/timeline.ts';
import type { PageSession } from '../scripts/lib/session.ts';
import { tempDir, openSession, serve, startChrome, type TestChrome, type TestServer } from './helpers.ts';

const PAGE = `<!doctype html><body style="margin:40px">
<button id="save" style="width:200px;height:50px" onclick="fetch('/save').then(()=>{out.textContent=confirm('Saved. Open it?')?'yes':'no'})">save</button>
<div id="out"></div>`;

let chrome: TestChrome;
let server: TestServer;
let s: PageSession;

before(async () => {
  chrome = await startChrome();
  server = await serve({ '/': PAGE, '/save': (_q, res) => void setTimeout(() => res.writeHead(200).end('ok'), 300) });
  s = await openSession(chrome, server.base);
});
after(async () => {
  await s?.close();
  server?.close();
  await chrome?.close();
});

test('a confirm after a request is shown and answered as part of the click', async () => {
  await s.goto('/');
  const timeline: Timeline = { meta: {} as Timeline['meta'], durationMs: 0, events: [], cuts: [], narration: [], chapters: [] };
  process.env.TTS_PROVIDER = 'none';
  const demo = new Demo({
    mode: 'record', session: s, pace: PACES.brisk, lang: 'en', tts: new Tts(tempDir('tts')), capture: null, timeline,
    story: { key: 'T-1', title: 'Test', acceptance: [] } as never, footer: '', log: () => {},
  });
  await demo.begin();
  await demo.click('#save');
  const dialogs = timeline.events.filter((e) => e.type === 'dialog');
  assert.deepEqual(dialogs.map((e) => (e as { message?: string }).message), ['Saved. Open it?']);
  assert.equal(await s.eval('out.textContent'), 'yes');
});
