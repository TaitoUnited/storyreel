// A player shows a video's first frame as its still, so a video that opens with its title card starts on it.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { Demo } from '../scripts/lib/demo.ts';
import { PACES } from '../scripts/lib/pacing.ts';
import { Tts } from '../scripts/lib/tts.ts';
import type { Timeline } from '../scripts/lib/timeline.ts';
import type { PageSession } from '../scripts/lib/session.ts';
import { tempDir, openSession, serve, sleep, startChrome, type TestChrome, type TestServer } from './helpers.ts';

let chrome: TestChrome;
let server: TestServer;
let s: PageSession;

function newDemo() {
  const timeline: Timeline = { meta: {} as Timeline['meta'], durationMs: 0, events: [], cuts: [], narration: [], chapters: [] };
  process.env.TTS_PROVIDER = 'none';
  const demo = new Demo({
    mode: 'record', session: s, pace: PACES.brisk, lang: 'en', tts: new Tts(tempDir('tts')), capture: null, timeline,
    story: { key: 'T-1', title: 'Test', summary: 'A story', acceptance: [] } as never, footer: '', log: () => {},
  });
  return { demo, timeline };
}

type Node = { nodeId: number; attributes?: string[]; children?: Node[]; shadowRoots?: Node[] };

/** The card's opacity, read through the overlay's closed shadow root. */
async function cardOpacity(): Promise<number> {
  const { root } = await s.send<{ root: Node }>('DOM.getDocument', { depth: -1, pierce: true });
  const find = (n: Node): Node | undefined => {
    const a = n.attributes ?? [];
    const cls = a[a.indexOf('class') + 1];
    if (a.includes('class') && cls.split(' ').includes('card')) return n;
    for (const c of [...(n.shadowRoots ?? []), ...(n.children ?? [])]) {
      const hit = find(c);
      if (hit) return hit;
    }
  };
  const card = find(root);
  assert.ok(card, 'the card is in the page');
  const { object } = await s.send('DOM.resolveNode', { nodeId: card.nodeId });
  const r = await s.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: 'function () { return getComputedStyle(this).opacity; }', returnByValue: true });
  return Number(r.result.value);
}

/** Runs the title card and reads the card's opacity as soon as it has been put up. */
async function titleCardOpacity(demo: Demo, timeline: Timeline) {
  const run = demo.titleCard();
  while (!timeline.events.some((e) => e.type === 'card')) await sleep(5);
  const opacity = await cardOpacity();
  await run;
  return opacity;
}

before(async () => {
  chrome = await startChrome();
  server = await serve({ '/': '<!doctype html><body style="margin:40px"><p>The app</p>' });
  s = await openSession(chrome, server.base);
});
after(async () => {
  await s?.close();
  server?.close();
  await chrome?.close();
});

test('a title card that opens the video is on screen at once, and the frames before it are cut', async () => {
  await s.goto('/');
  const { demo, timeline } = newDemo();
  assert.equal(await titleCardOpacity(demo, timeline), 1);
  const card = timeline.events.find((e) => e.type === 'card')!;
  assert.deepEqual(timeline.cuts, [{ start: 0, end: card.t + 200, reason: 'opening' }]);
});

test('a title card after something else fades in, and nothing before it is cut', async () => {
  await s.goto('/');
  const { demo, timeline } = newDemo();
  await demo.say('First a line about the app.');
  assert.ok(await titleCardOpacity(demo, timeline) < 1);
  assert.ok(!timeline.cuts.some((c) => c.reason === 'opening'));
});
