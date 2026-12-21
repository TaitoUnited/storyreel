// The VoxCPM voice: otto keeps one helper process for a whole run and sends it one line at a time. A stand-in for the
// helper speaks the same protocol and writes a tone, so these tests need neither the model nor Python. The last test
// runs the real model, and only where OTTO_VOXCPM_PYTHON names its Python.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Tts } from '../scripts/lib/tts.ts';
import { sleep, tempDir } from './helpers.ts';

const REAL_PYTHON = process.env.OTTO_VOXCPM_PYTHON;
const REAL_REFERENCE = process.env.TTS_VOICE_FI;
const TTS_MODULE = fileURLToPath(new URL('../scripts/lib/tts.ts', import.meta.url));
const VOICE_SETTINGS = [
  'TTS_PROVIDER', 'OPENAI_API_KEY', 'TTS_ASR', 'TTS_API', 'TTS_MODEL', 'TTS_LOCAL_STEPS',
  'TTS_LOCAL_ENGINE', 'TTS_LOCAL_ENGINE_FI', 'TTS_LOCAL_ENGINE_EN', 'TTS_VOICE', 'TTS_VOICE_FI', 'TTS_VOICE_EN',
  'TTS_SPEED', 'TTS_SPEED_FI', 'TTS_SPEED_EN', 'TTS_INSTRUCTIONS_FI', 'TTS_INSTRUCTIONS_EN', 'OTTO_VOXCPM_PYTHON', 'OTTO_LOCAL_TTS',
];

/** Run with these voice settings and no others, then put the environment back. */
async function withVoice<T>(env: Record<string, string>, fn: () => Promise<T> | T): Promise<T> {
  const saved = { ...process.env };
  for (const k of VOICE_SETTINGS) delete process.env[k];
  Object.assign(process.env, env);
  try { return await fn(); } finally { process.env = saved; }
}

type Seen = { pid: number; started?: string[]; raw?: string; req?: { text: string; lang: string; out: string; ref?: string; seed?: number } };

/**
 * Stands in for the Python that runs voxcpm-speak.py: answers each request with 1.2 s of tone at 48 kHz, after a line
 * of chatter on stdout such as a library prints. A line with "hitaasti" gets 6 s of tone, one with "kieltäytyy" is
 * refused and one with "kaatuu" ends the process. Like the real helper it ends when its stdin closes.
 */
function standIn() {
  const dir = tempDir('voxcpm');
  const log = join(dir, 'seen.jsonl');
  const script = join(dir, 'stand-in.mjs');
  writeFileSync(script, `
import { appendFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const note = (o) => appendFileSync(${JSON.stringify(log)}, JSON.stringify({ pid: process.pid, ...o }) + '\\n');
note({ started: process.argv.slice(2) });
console.log('Loading the model');
for await (const raw of createInterface({ input: process.stdin })) {
  const req = JSON.parse(raw);
  note({ raw, req });
  if (req.text.includes('kaatuu')) process.exit(3);
  if (req.text.includes('kieltäytyy')) { console.log(JSON.stringify({ ok: false, error: 'ValueError: no' })); continue; }
  const n = req.text.includes('hitaasti') ? 288000 : 57600, wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(48000, 24); wav.writeUInt32LE(96000, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 300 * i) / 48000)), 44 + i * 2);
  writeFileSync(req.out, wav);
  console.log(JSON.stringify({ ok: true, out: req.out, sample_rate: 48000, seconds: 0.5, load_seconds: 2, device: 'stand-in' }));
}
`);
  const bin = join(dir, 'python');
  // The -c call is the check for the voxcpm package.
  writeFileSync(bin, `#!/bin/sh\n[ "$1" = -c ] && exit 0\nexec '${process.execPath}' '${script}' "$@"\n`);
  chmodSync(bin, 0o755);
  const seen = (): Seen[] => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { bin, seen, requests: () => seen().filter((s) => s.req), starts: () => seen().filter((s) => s.started) };
}

function supertonicStandIn() {
  const dir = tempDir('supertonic');
  const bin = join(dir, 'supertonic');
  const log = join(dir, 'args.txt');
  writeFileSync(bin, `#!/bin/sh
[ "$1" = version ] && exit 0
printf '%s\\n' "$@" > '${log}'
while [ "$1" != -o ]; do shift; done
exec ffmpeg -hide_banner -loglevel error -y -f lavfi -i 'sine=frequency=300:sample_rate=44100:duration=1.2' -ac 1 "$2"
`);
  chmodSync(bin, 0o755);
  return { bin, log };
}

function reference(name: string, hz: number) {
  const path = join(tempDir('reference'), name);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${hz}:sample_rate=48000:duration=0.5`, '-ac', '1', path]);
  assert.equal(r.status, 0, String(r.stderr));
  return path;
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function gone(pid: number, withinMs = 5000) {
  for (let t = 0; t < withinMs && alive(pid); t += 50) await sleep(50);
  return !alive(pid);
}

const LINES = ['Tehtävälle annetaan nyt tärkeys.', 'Valitaan tärkeydeksi korkea.', 'Tehtävä nousee listan kärkeen.'];

test('Finnish lines go to one VoxCPM helper for the whole run, and English ones still to Supertonic', async () => {
  const vox = standIn();
  const st = supertonicStandIn();
  const ref = reference('voice.wav', 220);
  const cache = tempDir('cache');
  await withVoice({ TTS_LOCAL_ENGINE_FI: 'voxcpm', OTTO_VOXCPM_PYTHON: vox.bin, OTTO_LOCAL_TTS: st.bin, TTS_VOICE_FI: ref, TTS_SPEED_EN: '1.1' }, async () => {
    const tts = new Tts(cache);
    assert.equal(tts.provider, 'local');
    assert.deepEqual([tts.modelFor('fi'), tts.modelFor('en')], ['voxcpm2', 'supertonic-3']);
    assert.equal(tts.voiceFor('fi').voice, ref);
    await tts.checkConnection();
    assert.equal(vox.starts().length, 0, 'the check does not start the helper');

    // prefetch asks for two lines at once: the helper still gets them one at a time.
    assert.equal(await tts.prefetch(LINES.map((text) => ({ text, lang: 'fi' as const }))), 3);
    assert.equal(vox.starts().length, 1);
    assert.match(vox.starts()[0].started![0], /scripts[\\/]voxcpm-speak\.py$/);
    assert.ok(existsSync(vox.starts()[0].started![0]));
    const requests = vox.requests();
    assert.deepEqual(requests.map((r) => r.req!.text).sort(), [...LINES].sort());
    assert.equal(new Set(requests.map((r) => r.pid)).size, 1);
    for (const r of requests) {
      assert.deepEqual([r.req!.lang, r.req!.ref, r.req!.seed], ['fi', ref, 42]);
      assert.match(r.raw!, /^[\x20-\x7e]+$/, 'plain ASCII on the wire');
    }
    assert.deepEqual([tts.voxcpmHelper!.lines, tts.voxcpmHelper!.device, tts.voxcpmHelper!.loadSeconds], [3, 'stand-in', 2]);

    for (const text of LINES) {
      const clip = tts.cached(text, 'fi');
      assert.ok(clip?.wav);
      assert.equal(readFileSync(clip.wav).readUInt32LE(24), 48000);
      assert.ok(clip.durationMs > 1000 && clip.durationMs < 1400, String(clip.durationMs));
      const stored = JSON.parse(readFileSync(clip.wav.replace(/wav$/, 'json'), 'utf8'));
      assert.deepEqual([stored.model, stored.voice, stored.speed], ['voxcpm2', ref, undefined]);
    }
    assert.equal((await tts.synthesize(LINES[0], 'fi')).cached, true);
    assert.equal(vox.requests().length, 3);

    assert.ok((await tts.synthesize('Two rows are ready.', 'en')).wav);
    const args = readFileSync(st.log, 'utf8').split('\n');
    assert.deepEqual(args.slice(args.indexOf('--voice'), args.indexOf('--voice') + 2), ['--voice', 'F1']);
    assert.deepEqual(args.slice(args.indexOf('--speed'), args.indexOf('--speed') + 2), ['--speed', '1.1']);
    assert.equal(vox.requests().length, 3);

    const pid = requests[0].pid;
    assert.ok(alive(pid), 'the helper stays for the next line');
    await tts.close();
    assert.ok(await gone(pid, 2000), 'and is gone after close()');
  });
  // The same cache without the engine setting: Supertonic's Finnish finds none of VoxCPM's clips.
  await withVoice({ OTTO_LOCAL_TTS: st.bin }, () => {
    const tts = new Tts(cache);
    assert.equal(tts.modelFor('fi'), 'supertonic-3');
    for (const text of LINES) assert.equal(tts.cached(text, 'fi'), null);
  });
});

test('the cache key tells the engines and the reference voices apart, and Supertonic keeps the keys it had', async () => {
  const st = supertonicStandIn();
  const cache = tempDir('cache');
  const text = 'Kaksi riviä on valmiina.';
  const key = (env: Record<string, string>) => withVoice({ TTS_PROVIDER: 'local', OTTO_LOCAL_TTS: st.bin, ...env }, () => new Tts(cache).key(text, 'fi'));
  const a = reference('a.wav', 220);
  const b = reference('b.wav', 330);
  const copy = join(tempDir('reference'), 'other-name.wav');
  copyFileSync(a, copy);

  // What this line's key was before there was a second engine: clips made then must still be found.
  assert.equal(await key({}), 'd8b008142b9df1e48f1b4c2e');
  assert.equal(await key({ TTS_LOCAL_ENGINE_EN: 'voxcpm' }), 'd8b008142b9df1e48f1b4c2e');
  const keys = [await key({}), await key({ TTS_LOCAL_ENGINE: 'voxcpm' }), await key({ TTS_LOCAL_ENGINE_FI: 'voxcpm', TTS_VOICE_FI: a }), await key({ TTS_LOCAL_ENGINE_FI: 'voxcpm', TTS_VOICE_FI: b })];
  assert.equal(new Set(keys).size, 4, keys.join(' '));
  assert.equal(await key({ TTS_LOCAL_ENGINE_FI: 'voxcpm', TTS_VOICE: copy }), keys[2], 'the same clip under another name is the same voice');
  // A voice name of the other engine is no reference clip.
  assert.equal(await key({ TTS_LOCAL_ENGINE_FI: 'voxcpm', TTS_VOICE: 'M2' }), keys[1]);
  await assert.rejects(key({ TTS_LOCAL_ENGINE_FI: 'voxcpm', TTS_VOICE_FI: '~/voices/missing.wav' }), /does not exist/);
  await assert.rejects(key({ TTS_LOCAL_ENGINE_FI: 'voxpcm' }), /TTS_LOCAL_ENGINE_FI must be supertonic or voxcpm/);
});

test('a line can ask for the other engine: Supertonic then speaks its preset voice, though the language names a reference clip', async () => {
  const vox = standIn();
  const st = supertonicStandIn();
  const ref = reference('voice.wav', 220);
  const cache = tempDir('cache');
  const text = 'Kaksi riviä on valmiina.';
  await withVoice({ TTS_LOCAL_ENGINE: 'voxcpm', OTTO_VOXCPM_PYTHON: vox.bin, OTTO_LOCAL_TTS: st.bin, TTS_VOICE_FI: ref }, async () => {
    const tts = new Tts(cache);
    assert.deepEqual([tts.modelFor('fi', 'supertonic'), tts.voiceFor('fi', 'supertonic').voice, tts.speedFor('fi', 'supertonic')], ['supertonic-3', 'M1', 1]);
    assert.notEqual(tts.key(text, 'fi', 'supertonic'), tts.key(text, 'fi'));
    // The same text in both engines is two lines to make, not one.
    assert.equal(await tts.prefetch([{ text, lang: 'fi' }, { text, lang: 'fi', engine: 'supertonic' }]), 2);
    assert.equal(vox.requests().length, 1);
    const args = readFileSync(st.log, 'utf8').split('\n');
    assert.deepEqual(args.slice(args.indexOf('--voice'), args.indexOf('--voice') + 2), ['--voice', 'M1']);
    assert.equal(JSON.parse(readFileSync(tts.cached(text, 'fi', 'supertonic')!.wav!.replace(/wav$/, 'json'), 'utf8')).model, 'supertonic-3');
    await tts.close();
  });
  await withVoice({ OPENAI_API_KEY: 'sk-test' }, () => {
    assert.throws(() => new Tts(cache).cached(text, 'fi', 'supertonic'), /TTS_PROVIDER=local/);
  });
});

test('a line can bring its own reference clip: VoxCPM copies it in place of the language\'s', async () => {
  const vox = standIn();
  const st = supertonicStandIn();
  const language = reference('language.wav', 220);
  const line = reference('line.wav', 330);
  const cache = tempDir('cache');
  const text = 'Kaksi riviä on valmiina.';
  const lineKey = await withVoice({ TTS_LOCAL_ENGINE_FI: 'voxcpm', OTTO_VOXCPM_PYTHON: vox.bin, OTTO_LOCAL_TTS: st.bin, TTS_VOICE_FI: language }, async () => {
    const tts = new Tts(cache);
    assert.equal(tts.voiceFor('fi', undefined, line).voice, line);
    assert.notEqual(tts.key(text, 'fi', undefined, line), tts.key(text, 'fi'));
    assert.equal(await tts.prefetch([{ text, lang: 'fi' }, { text, lang: 'fi', reference: line }]), 2);
    assert.deepEqual(vox.requests().map((r) => r.req!.ref).sort(), [language, line].sort());
    assert.throws(() => tts.cached(text, 'fi', 'supertonic', line), /only VoxCPM copies/);
    assert.throws(() => tts.key(text, 'fi', undefined, join(tempDir('reference'), 'missing.wav')), /missing\.wav does not exist\.$/);
    await tts.close();
    return tts.key(text, 'fi', undefined, line);
  });
  // The clip a line brings is the same voice as that clip set for the whole language, so the take is found either way.
  await withVoice({ TTS_LOCAL_ENGINE_FI: 'voxcpm', OTTO_VOXCPM_PYTHON: vox.bin, TTS_VOICE_FI: line }, () => {
    const tts = new Tts(cache);
    assert.equal(tts.key(text, 'fi'), lineKey);
    assert.ok(tts.cached(text, 'fi'));
  });
});

test('VoxCPM has no speed setting and may change voice without a reference, and the review is told both', async () => {
  const st = supertonicStandIn();
  await withVoice({ TTS_PROVIDER: 'local', OTTO_LOCAL_TTS: st.bin, TTS_LOCAL_ENGINE_FI: 'voxcpm', TTS_SPEED_FI: '0.8' }, () => {
    const tts = new Tts(tempDir('cache'));
    assert.equal(tts.speedFor('fi'), 1);
    assert.equal(tts.speedFor('en'), 1.05);
    const line = 'Tallennuksen jälkeen uusi tehtävä näkyy listan kärjessä.';
    assert.ok(tts.slow(line, 6000, 'fi'), 'a take at 8 letters a second is slow whatever TTS_SPEED_FI says');
    assert.ok(!tts.slow(line, 4400, 'fi'));
    const notes = tts.voiceNotes('fi');
    assert.equal(notes.length, 2);
    assert.match(notes[0], /without a reference voice.*TTS_VOICE_FI/);
    assert.match(notes[1], /TTS_SPEED_FI is set, but VoxCPM has no speed setting/);
    assert.deepEqual(tts.voiceNotes('en'), []);
  });
  await withVoice({ TTS_PROVIDER: 'local', OTTO_LOCAL_TTS: st.bin, TTS_LOCAL_ENGINE_FI: 'voxcpm', TTS_VOICE_FI: reference('voice.wav', 220) }, () => {
    assert.deepEqual(new Tts(tempDir('cache')).voiceNotes('fi'), []);
  });
});

test('without OTTO_VOXCPM_PYTHON the error says what to set, and a language set to VoxCPM is enough to pick the local voice', async () => {
  const takes = Tts.MAX_TAKES;
  Tts.MAX_TAKES = 1;
  try {
    await withVoice({ TTS_LOCAL_ENGINE: 'voxcpm', OTTO_LOCAL_TTS: join(tempDir('none'), 'supertonic') }, async () => {
      const tts = new Tts(tempDir('cache'));
      assert.equal(tts.provider, 'local');
      await assert.rejects(tts.checkConnection(), /set OTTO_VOXCPM_PYTHON to the python of an environment that has the voxcpm package/);
      await assert.rejects(tts.synthesize(LINES[0], 'fi'), /set OTTO_VOXCPM_PYTHON/);
    });
  } finally {
    Tts.MAX_TAKES = takes;
  }
});

test('a slow line is made again with the next seed, a helper that died is started again, and one that never answered is not', async () => {
  const vox = standIn();
  const takes = Tts.MAX_TAKES;
  Tts.MAX_TAKES = 2;
  try {
    await withVoice({ TTS_PROVIDER: 'local', TTS_LOCAL_ENGINE: 'voxcpm', OTTO_VOXCPM_PYTHON: vox.bin }, async () => {
      const tts = new Tts(tempDir('cache'));
      await tts.checkConnection();
      await tts.synthesize(LINES[0], 'fi');
      // No setting makes this voice faster, so all a slow take gets is another try, and then the log names the line.
      const slow = 'Tämä rivi luetaan aivan liian hitaasti nyt.';
      const clip = await tts.synthesize(slow, 'fi');
      assert.ok(clip.durationMs > 5500, String(clip.durationMs));
      assert.deepEqual(vox.requests().map((r) => r.req!.seed), [42, 42, 43]);
      assert.deepEqual(tts.slowLines, [slow]);
      await assert.rejects(tts.synthesize('Tämä rivi kieltäytyy.', 'fi'), /VoxCPM voice: ValueError: no/);
      assert.equal(vox.starts().length, 1);

      await assert.rejects(tts.synthesize('Tämä rivi kaatuu.', 'fi'), /the helper stopped \(3\)/);
      assert.equal(vox.starts().length, 2, 'the second take started a new helper, which died too');
      assert.ok((await tts.synthesize(LINES[1], 'fi')).wav);
      assert.equal(vox.starts().length, 3);
      await tts.close();
      for (const s of vox.starts()) assert.ok(await gone(s.pid, 2000));
    });

    const dir = tempDir('broken');
    const broken = join(dir, 'python');
    writeFileSync(broken, `#!/bin/sh\necho start >> '${join(dir, 'starts')}'\necho "ModuleNotFoundError: No module named 'voxcpm'" >&2\nexit 1\n`);
    chmodSync(broken, 0o755);
    await withVoice({ TTS_PROVIDER: 'local', TTS_LOCAL_ENGINE: 'voxcpm', OTTO_VOXCPM_PYTHON: broken }, async () => {
      const tts = new Tts(tempDir('cache'));
      await assert.rejects(tts.synthesize(LINES[0], 'fi'), /the helper stopped \(1\): ModuleNotFoundError: No module named 'voxcpm'/);
      assert.equal(readFileSync(join(dir, 'starts'), 'utf8'), 'start\n');
    });
  } finally {
    Tts.MAX_TAKES = takes;
  }
});

/** A script of its own that speaks one line and then ends in the given way, as record.ts would. */
function runScript(python: string, env: Record<string, string>, ending: string) {
  const script = join(tempDir('script'), 'speak.mjs');
  writeFileSync(script, `
import { Tts } from ${JSON.stringify(TTS_MODULE)};
const tts = new Tts(${JSON.stringify(tempDir('cache'))});
await tts.synthesize('Tehtävälle annetaan nyt tärkeys.', 'fi');
console.log('spoken');
${ending}
`);
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !VOICE_SETTINGS.includes(k)));
  const child = spawn(process.execPath, [script], { env: { ...clean, TTS_PROVIDER: 'local', TTS_LOCAL_ENGINE: 'voxcpm', OTTO_VOXCPM_PYTHON: python, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  const spoken = new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (d) => { if (String(d).includes('spoken')) resolve(); });
    child.once('exit', (code) => reject(new Error(`the script ended (${code}) before it spoke`)));
  });
  const ended = new Promise<void>((r) => child.once('exit', () => r()));
  return { child, spoken, ended };
}

test('the helper ends with the script that started it: at its end, at process.exit and when it is killed', { timeout: 60000 }, async () => {
  for (const ending of ['', 'process.exit(0);', 'setInterval(() => {}, 1000);']) {
    const vox = standIn();
    const { child, spoken, ended } = runScript(vox.bin, {}, ending);
    await spoken;
    const pid = vox.starts()[0].pid;
    if (ending.startsWith('setInterval')) {
      assert.ok(alive(pid));
      child.kill('SIGKILL');
    }
    await ended;
    assert.ok(await gone(pid), `the helper is gone after: ${ending || 'the end of the script'}`);
  }
});

test('the real model speaks Finnish at 48 kHz in one helper, which ends with a killed script even in the middle of a line', { skip: !REAL_PYTHON && 'OTTO_VOXCPM_PYTHON is not set' }, async () => {
  const voice: Record<string, string> = REAL_REFERENCE ? { TTS_VOICE_FI: REAL_REFERENCE } : {};
  await withVoice({ TTS_PROVIDER: 'local', TTS_LOCAL_ENGINE_FI: 'voxcpm', OTTO_VOXCPM_PYTHON: REAL_PYTHON!, ...voice }, async () => {
    const tts = new Tts(tempDir('cache'));
    await tts.checkConnection();
    try {
      for (const text of LINES.slice(0, 2)) {
        const clip = await tts.synthesize(text, 'fi');
        assert.equal(readFileSync(clip.wav!).readUInt32LE(24), 48000);
        assert.ok(clip.durationMs > 1000 && clip.durationMs < 6000, String(clip.durationMs));
      }
      assert.equal(tts.voxcpmHelper!.lines, 2);
      assert.ok(tts.voxcpmHelper!.device);
    } finally {
      await tts.close();
    }
  });
  assert.notEqual(spawnSync('pgrep', ['-f', 'voxcpm-speak.py']).status, 0, 'no helper is left after close()');

  const long = 'Tallennuksen jälkeen uusi tehtävä näkyy listan kärjessä, sen vieressä on punainen merkki, ja kiireelliset tehtävät nousevat aina muiden edelle.';
  const { child, spoken } = runScript(REAL_PYTHON!, voice, `void tts.synthesize(${JSON.stringify(long)}, 'fi'); setInterval(() => {}, 1000);`);
  await spoken;
  const helper = Number(spawnSync('pgrep', ['-P', String(child.pid)], { encoding: 'utf8' }).stdout.trim());
  assert.ok(helper && alive(helper), 'the helper runs under the script');
  await sleep(2000);
  child.kill('SIGKILL');
  assert.ok(await gone(helper), 'gone within five seconds of the kill, though a line was in the making');
});
