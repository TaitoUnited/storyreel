// The listening check on this machine (TTS_ASR=local): otto keeps one Whisper helper for a whole run and sends it one
// clip at a time. A stand-in for the helper speaks the same protocol and hears what the test tells it to, so these
// tests need neither the model nor Python. The last test runs the real models, and only where OTTO_ASR_PYTHON and
// OTTO_VOXCPM_PYTHON name their Python.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkHeard } from '../scripts/lib/heard.ts';
import { Tts } from '../scripts/lib/tts.ts';
import { sleep, tempDir } from './helpers.ts';

const REAL_ASR_PYTHON = process.env.OTTO_ASR_PYTHON;
const REAL_VOXCPM_PYTHON = process.env.OTTO_VOXCPM_PYTHON;
const REAL_REFERENCE = process.env.TTS_VOICE_FI;
const HELPER = fileURLToPath(new URL('../scripts/whisper-listen.py', import.meta.url));
const SETTINGS = [
  'TTS_PROVIDER', 'OPENAI_API_KEY', 'TTS_ASR', 'TTS_ASR_MODEL', 'TTS_ASR_PROMPT', 'TTS_API', 'TTS_MODEL', 'TTS_LOCAL_STEPS',
  'TTS_LOCAL_ENGINE', 'TTS_LOCAL_ENGINE_FI', 'TTS_LOCAL_ENGINE_EN', 'TTS_VOICE', 'TTS_VOICE_FI', 'TTS_VOICE_EN',
  'TTS_SPEED', 'TTS_SPEED_FI', 'TTS_SPEED_EN', 'OTTO_VOXCPM_PYTHON', 'OTTO_ASR_PYTHON', 'OTTO_LOCAL_TTS',
];

async function withSettings<T>(env: Record<string, string>, fn: () => Promise<T> | T): Promise<T> {
  const saved = { ...process.env };
  for (const k of SETTINGS) delete process.env[k];
  Object.assign(process.env, env);
  try { return await fn(); } finally { process.env = saved; }
}

type Seen = { pid: number; started?: string[]; raw?: string; req?: { wav: string; lang: string; prompt?: string } };

/**
 * Stands in for the Python that runs whisper-listen.py. Each clip is heard as the next text of `heard`, after a line
 * of chatter on stdout such as a library prints. --check answers with `check`.
 */
function whisperStandIn(check: object = { missing: [], cached: true, device: 'stand-in' }) {
  const dir = tempDir('whisper');
  const log = join(dir, 'seen.jsonl');
  const queue = join(dir, 'heard.json');
  writeFileSync(queue, '[]');
  const script = join(dir, 'stand-in.mjs');
  writeFileSync(script, `
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
if (process.argv.includes('--check')) { console.log(JSON.stringify({ ok: true, ...${JSON.stringify(check)} })); process.exit(0); }
const note = (o) => appendFileSync(${JSON.stringify(log)}, JSON.stringify({ pid: process.pid, ...o }) + '\\n');
note({ started: process.argv.slice(2) });
console.log('Loading weights');
let n = 0;
for await (const raw of createInterface({ input: process.stdin })) {
  const req = JSON.parse(raw);
  note({ raw, req });
  if (!existsSync(req.wav)) { console.log(JSON.stringify({ ok: false, error: 'no such clip' })); continue; }
  const text = JSON.parse(readFileSync(${JSON.stringify(queue)}, 'utf8'))[n++] ?? '';
  console.log(JSON.stringify({ ok: true, text, seconds: 0.25, load_seconds: 1, device: 'stand-in' }));
}
`);
  const bin = join(dir, 'python');
  writeFileSync(bin, `#!/bin/sh\nexec '${process.execPath}' '${script}' "$@"\n`);
  chmodSync(bin, 0o755);
  const seen = (): Seen[] => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return {
    bin,
    hears: (...texts: string[]) => writeFileSync(queue, JSON.stringify(texts)),
    requests: () => seen().filter((s) => s.req),
    starts: () => seen().filter((s) => s.started),
  };
}

/** A Supertonic command that writes 1.2 s of tone and counts its lines. */
function voiceStandIn() {
  const dir = tempDir('supertonic');
  const bin = join(dir, 'supertonic');
  const count = join(dir, 'lines');
  writeFileSync(bin, `#!/bin/sh
[ "$1" = version ] && exit 0
echo x >> '${count}'
while [ "$1" != -o ]; do shift; done
exec ffmpeg -hide_banner -loglevel error -y -f lavfi -i 'sine=frequency=300:sample_rate=44100:duration=1.2' -ac 1 "$2"
`);
  chmodSync(bin, 0o755);
  return { bin, lines: () => (existsSync(count) ? readFileSync(count, 'utf8').trim().split('\n').length : 0) };
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function gone(pid: number, withinMs = 5000) {
  for (let t = 0; t < withinMs && alive(pid); t += 50) await sleep(50);
  return !alive(pid);
}

const LINE = 'Tavarat pakataan kolmeenkymmeneenviiteen laatikkoon.';
const WRONG_CASE = 'Tavarat pakataan kolmekymmentäviisi laatikkoon.';

test('TTS_ASR=local: one Whisper helper hears every take, and a line heard wrong is made again', async () => {
  const ear = whisperStandIn();
  const voice = voiceStandIn();
  await withSettings({ TTS_PROVIDER: 'local', TTS_ASR: 'local', OTTO_LOCAL_TTS: voice.bin, OTTO_ASR_PYTHON: ear.bin }, async () => {
    const tts = new Tts(tempDir('cache'));
    assert.deepEqual([tts.asr, tts.asrModel, tts.asrPrompt, tts.heardBar], ['local', 'openai/whisper-large-v3', 'none', 1]);

    ear.hears(WRONG_CASE, LINE);
    const clip = await tts.synthesize(LINE, 'fi');
    assert.equal(clip.heardOk, true);
    assert.equal(clip.heard, LINE);
    assert.equal(voice.lines(), 2, 'the take heard in the wrong case was made again');
    assert.equal(JSON.parse(readFileSync(clip.wav!.replace(/wav$/, 'json'), 'utf8')).heardChecked, 'openai/whisper-large-v3');
    assert.equal(tts.asrCalls, 2);
    const requests = ear.requests();
    assert.equal(ear.starts().length, 1);
    assert.match(ear.starts()[0].started![0], /scripts[\\/]whisper-listen\.py$/);
    assert.equal(ear.starts()[0].started![1], 'openai/whisper-large-v3');
    for (const r of requests) {
      assert.equal(r.req!.lang, 'fi');
      assert.equal(r.req!.prompt, undefined, 'Whisper is told nothing by default');
      assert.match(r.req!.wav, /\.wav$/);
    }
    assert.equal((await tts.synthesize(LINE, 'fi')).cached, true);
    assert.equal(ear.requests().length, 2, 'a clip heard right is not heard again');

    // One ending dropped in a 13-word line: 92 % of the words, which OpenAI's check lets pass, is made again here.
    const long = 'Toisen näytön sisältöä on muutettu sen jälkeen, kun laite viimeksi latasi sen.';
    ear.hears('', '', long.replace('sisältöä', 'sisältö'), long);
    const fixed = await tts.synthesize(long, 'fi');
    assert.deepEqual([fixed.heard, fixed.heardMatch, fixed.heardBar], [long, 1, 1]);
    assert.equal(voice.lines(), 4);

    // A line the voice keeps getting wrong: every take is heard, and the review is told.
    const other = 'Kahdeksantoista tuhannen ruuvin lähetys lähtee huomenna.';
    ear.hears(...Array(7).fill('Kahdeksantoista tuhatta ruuvin lähetys lähtee huomenna.'));
    const bad = await tts.synthesize(other, 'fi');
    assert.equal(bad.heardOk, false);
    assert.match(bad.heardProblems!.join(), /"kahdeksantoistatuhannen" \(18000\) not heard/);
    assert.equal(voice.lines(), 4 + Tts.MAX_TAKES);
    assert.deepEqual(tts.mismatches.map((m) => m.text), [other]);
    assert.deepEqual(new Set(ear.requests().map((r) => r.pid)).size, 1, 'one helper for the whole run');
    assert.deepEqual([tts.whisperHelper!.lines, tts.whisperHelper!.device, tts.whisperHelper!.loadSeconds], [4 + Tts.MAX_TAKES, 'stand-in', 1]);

    const pid = requests[0].pid;
    assert.ok(alive(pid), 'the helper stays for the next clip');
    await tts.close();
    assert.ok(await gone(pid, 2000), 'and is gone after close()');
  });
});

test('clips made with the check off are heard once it is on, and a good one is kept without a new take', async () => {
  const ear = whisperStandIn();
  const voice = voiceStandIn();
  const cache = tempDir('cache');
  await withSettings({ TTS_PROVIDER: 'local', OTTO_LOCAL_TTS: voice.bin, OTTO_ASR_PYTHON: ear.bin }, async () => {
    const tts = new Tts(cache);
    assert.equal(tts.asr, null, 'off by default with the local voice');
    await tts.synthesize(LINE, 'fi');
  });
  await withSettings({ TTS_PROVIDER: 'local', TTS_ASR: 'local', OTTO_LOCAL_TTS: voice.bin, OTTO_ASR_PYTHON: ear.bin }, async () => {
    const tts = new Tts(cache);
    assert.equal(tts.cached(LINE, 'fi'), null, 'not heard yet');
    ear.hears('Tavarat pakataan 35 laatikkoon.');
    const clip = await tts.synthesize(LINE, 'fi');
    assert.equal(clip.heardOk, true);
    assert.deepEqual(checkHeard(LINE, clip.heard!, 'fi').caseUnchecked, ['kolmeenkymmeneenviiteen'], 'digits pass on their value, and the review is told the case went unchecked');
    assert.equal(voice.lines(), 1);
    assert.equal(ear.requests().length, 1);
    await tts.close();
  });
});

test('Whisper runs with OTTO_ASR_PYTHON, else VoxCPM\'s Python, and says what to set when there is neither', async () => {
  const ear = whisperStandIn({ missing: [], cached: false, device: 'stand-in' });
  await withSettings({ TTS_PROVIDER: 'local', TTS_ASR: 'local', OTTO_VOXCPM_PYTHON: ear.bin }, () => {
    const w = new Tts(tempDir('cache')).checkLocalListening();
    assert.deepEqual([w.device, w.cached], ['stand-in', false]);
    assert.deepEqual(w.download.slice(0, 1), [ear.bin]);
    assert.deepEqual(w.download.slice(2), ['openai/whisper-large-v3', '--download']);
  });
  await withSettings({ TTS_PROVIDER: 'local', TTS_ASR: 'local' }, async () => {
    const tts = new Tts(tempDir('cache'));
    assert.throws(() => tts.checkLocalListening(), /no Python to run with: set OTTO_ASR_PYTHON/);
    await assert.rejects(tts.transcribe(join(tempDir('clip'), 'clip.wav'), 'fi'), /set OTTO_ASR_PYTHON/);
  });
  const lacking = whisperStandIn({ missing: ['torch', 'transformers'], device: 'stand-in' });
  await withSettings({ TTS_PROVIDER: 'local', TTS_ASR: 'local', OTTO_ASR_PYTHON: lacking.bin }, () => {
    assert.throws(() => new Tts(tempDir('cache')).checkLocalListening(), /has no torch, transformers: install them into its environment/);
  });
  await withSettings({ TTS_PROVIDER: 'local', TTS_ASR: 'local', OTTO_ASR_PYTHON: join(tempDir('none'), 'python') }, () => {
    assert.throws(() => new Tts(tempDir('cache')).checkLocalListening(), /OTTO_ASR_PYTHON names .*python, which does not run/);
  });
  // An OpenAI voice can be heard here too, and the check stays off for a silent run.
  await withSettings({ TTS_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test-key-not-real', TTS_ASR: 'local' }, () => assert.equal(new Tts(tempDir('cache')).asr, 'local'));
  await withSettings({ TTS_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test-key-not-real' }, () => {
    const tts = new Tts(tempDir('cache'));
    assert.deepEqual([tts.asr, tts.heardBar], ['openai', 0.9], 'OpenAI\'s check keeps its slack for a misheard word');
  });
  await withSettings({ TTS_PROVIDER: 'none', TTS_ASR: 'local' }, () => assert.equal(new Tts(tempDir('cache')).asrModel, null));
});

const python3 = spawnSync('python3', ['-c', 'import torch, transformers'], { stdio: 'ignore' });
test('the real helper\'s check names the packages a Python lacks', { skip: (python3.error || python3.status === 0) && 'no python3 that lacks torch' }, async () => {
  const r = spawnSync('python3', [HELPER, 'openai/whisper-large-v3', '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const a = JSON.parse(r.stdout);
  assert.equal(a.ok, true);
  assert.ok(a.missing.includes('torch') || a.missing.includes('transformers'), r.stdout);
  await withSettings({ TTS_PROVIDER: 'local', TTS_ASR: 'local', OTTO_ASR_PYTHON: 'python3' }, () => {
    assert.throws(() => new Tts(tempDir('cache')).checkLocalListening(), /python3 has no .*(torch|transformers)/);
  });
});

test('the real Whisper hears VoxCPM2\'s Finnish here, numbers as digits, and a wrong case ending fails', { skip: !(REAL_ASR_PYTHON && REAL_VOXCPM_PYTHON) && 'OTTO_ASR_PYTHON and OTTO_VOXCPM_PYTHON are not both set', timeout: 10 * 60 * 1000 }, async () => {
  const voice: Record<string, string> = REAL_REFERENCE ? { TTS_VOICE_FI: REAL_REFERENCE } : {};
  await withSettings({ TTS_PROVIDER: 'local', TTS_LOCAL_ENGINE_FI: 'voxcpm', TTS_ASR: 'local', OTTO_ASR_PYTHON: REAL_ASR_PYTHON!, OTTO_VOXCPM_PYTHON: REAL_VOXCPM_PYTHON!, ...voice }, async () => {
    const tts = new Tts(tempDir('cache'));
    assert.ok(tts.checkLocalListening().cached, 'the model is downloaded');
    try {
      const line = 'Hyväksymiskriteeri yksi. Valinta säilyi, ja sovellus avautui Laitteet-sivulle.';
      const clip = await tts.synthesize(line, 'fi');
      assert.ok(clip.heardOk, `heard "${clip.heard}": ${clip.heardProblems?.join('; ')}`);
      assert.ok(checkHeard(line.replace('yksi', 'kaksi'), clip.heard!, 'fi').problems.some((p) => p.includes('not heard')), 'a wrong number fails');
      // The voice saying a wrong case ending, as VoxCPM2 now and then does: heard so, the take is made again.
      const slip = await tts.synthesize(line.replace('sivulle', 'sivulla'), 'fi');
      const heard = await tts.transcribe(slip.wav!, 'fi');
      assert.ok(checkHeard(line, heard, 'fi').score < 0.9, `heard "${heard}"`);
      assert.ok(tts.whisperHelper!.lines >= 3);
    } finally {
      await tts.close();
    }
  });
  assert.notEqual(spawnSync('pgrep', ['-f', 'whisper-listen.py']).status, 0, 'no helper is left after close()');
});
