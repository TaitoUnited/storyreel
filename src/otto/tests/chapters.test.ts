// Chapters number themselves, and the summary card lists them, with a box to tick only where a check passed.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { Demo } from '../scripts/lib/demo.ts';
import { PACES } from '../scripts/lib/pacing.ts';
import { storyboard } from '../scripts/lib/storyboard.ts';
import { Tts } from '../scripts/lib/tts.ts';
import type { Timeline } from '../scripts/lib/timeline.ts';
import type { PageSession } from '../scripts/lib/session.ts';
import { tempDir, openSession, serve, startChrome, type TestChrome, type TestServer } from './helpers.ts';

let chrome: TestChrome;
let server: TestServer;
let s: PageSession;

function newDemo() {
  const timeline: Timeline = { meta: {} as Timeline['meta'], durationMs: 0, events: [], cuts: [], narration: [], chapters: [] };
  process.env.TTS_PROVIDER = 'none';
  const demo = new Demo({
    mode: 'record', session: s, pace: PACES.brisk, lang: 'en', tts: new Tts(tempDir('tts')), capture: null, timeline,
    story: { key: 'T-1', title: 'Test' } as never, footer: '', log: () => {},
  });
  return { demo, timeline };
}

type Node = { nodeName: string; nodeValue?: string; attributes?: string[]; children?: Node[]; shadowRoots?: Node[] };
const kids = (n: Node) => [...(n.shadowRoots ?? []), ...(n.children ?? [])];
const classes = (n: Node) => {
  const a = n.attributes ?? [];
  return a.includes('class') ? a[a.indexOf('class') + 1].split(' ') : [];
};
const find = (n: Node, cls: string): Node | undefined => (classes(n).includes(cls) ? n : kids(n).map((k) => find(k, cls)).find(Boolean));
const text = (n: Node): string => (n.nodeName === '#text' ? n.nodeValue ?? '' : kids(n).map(text).join(''));

/** The summary card's rows, read through the overlay's closed shadow root. */
async function summaryRows() {
  const { root } = await s.send<{ root: Node }>('DOM.getDocument', { depth: -1, pierce: true });
  const list = find(root, 'chapters');
  assert.ok(list, 'the summary card lists the chapters');
  return (list.children ?? []).map((li) => ({ no: text(find(li, 'no')!), title: text(find(li, 'tx')!), box: !!find(li, 'box') }));
}

before(async () => {
  chrome = await startChrome();
  server = await serve({ '/': '<!doctype html><body style="margin:40px"><p id="app">The app</p>' });
  s = await openSession(chrome, server.base);
});
after(async () => {
  await s?.close();
  server?.close();
  await chrome?.close();
});

test('chapters are numbered in order and read their title; the summary gives a box to the one that had a check', async () => {
  await s.goto('/');
  const { demo, timeline } = newDemo();
  await demo.chapter('Tasks have a priority');
  await demo.verify('#app', 'Still there');
  await demo.chapter({ en: 'Deleting asks first', fi: 'Poisto kysyy ensin' }, { announce: false });
  await demo.outroCard();
  assert.deepEqual(timeline.chapters.map((c) => [c.id, c.title, c.verified]), [['1', 'Tasks have a priority', true], ['2', 'Deleting asks first', false]]);
  assert.deepEqual(demo.lines.map((l) => l.text), ['Tasks have a priority.']);
  assert.deepEqual(await summaryRows(), [{ no: '1', title: 'Tasks have a priority', box: true }, { no: '2', title: 'Deleting asks first', box: false }]);
});

test('a storyboard that still lists acceptance criteria is refused', () => {
  assert.throws(() => storyboard({ story: { key: 'T-1', title: 'Test', acceptance: [] } as never, scenes: async () => {} }), /story\.acceptance is gone/);
});
