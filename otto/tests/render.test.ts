// Rendering runs ffmpeg with the options it needs, on whatever ffmpeg is installed: a release that drops one fails here,
// not after a full recording.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '../scripts/render.ts';
import type { Timeline } from '../scripts/lib/timeline.ts';
import { tempDir } from './helpers.ts';

const ffmpeg = (...args: string[]) => {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
};

test('renders a recording with a cut, a narration clip and chapters', async () => {
  const dir = tempDir('render');
  const work = join(dir, 'work');
  mkdirSync(work);
  ffmpeg('-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(work, 'capture.mp4'));
  ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=0.5', '-ac', '1', '-c:a', 'pcm_s16le', join(work, 'line.wav'));
  const timeline: Timeline = {
    meta: { key: 'T-1', title: 'Render test', fps: 30, lang: 'en' },
    durationMs: 3000,
    events: [],
    cuts: [{ start: 1000, end: 1500, reason: 'load' }],
    narration: [{ t: 1600, text: 'A line.', wav: join(work, 'line.wav'), durationMs: 500, id: 1 }],
    chapters: [{ t: 200, id: 'AC1', title: 'It renders', verified: true }],
  };
  writeFileSync(join(work, 'timeline.json'), JSON.stringify(timeline));

  const r = await render(dir, { log: () => {} });

  assert.equal(r.durationMs, 2500);
  assert.ok(existsSync(join(dir, 'video.mp4')));
  assert.ok(existsSync(join(dir, 'poster.jpg')));
  assert.match(readFileSync(join(dir, 'chapters.md'), 'utf8'), /AC1: It renders/);
  assert.match(readFileSync(join(dir, 'captions.vtt'), 'utf8'), /00:00:01\.100 --> /);
});
