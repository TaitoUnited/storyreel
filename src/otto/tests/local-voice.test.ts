// The local voice: otto runs the supertonic command and turns what it writes into a 48 kHz clip. A stand-in command
// writes a tone, so the test needs neither the model nor Python.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Tts } from '../scripts/lib/tts.ts';
import { tempDir } from './helpers.ts';

function standIn() {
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

test('the local voice is picked when no cloud key is set, and makes a 48 kHz clip', async () => {
  const { bin, log } = standIn();
  const saved = { ...process.env };
  for (const k of ['TTS_PROVIDER', 'OPENAI_API_KEY', 'TTS_ASR', 'TTS_VOICE', 'TTS_VOICE_FI', 'TTS_VOICE_EN', 'TTS_LOCAL_ENGINE', 'TTS_LOCAL_ENGINE_FI', 'TTS_LOCAL_ENGINE_EN']) delete process.env[k];
  process.env.OTTO_LOCAL_TTS = bin;
  try {
    const tts = new Tts(tempDir('cache'));
    assert.equal(tts.provider, 'local');
    assert.equal(tts.model, 'supertonic-3');
    assert.equal(tts.asrModel, null);
    await tts.checkConnection();

    const clip = await tts.synthesize('-Kaksi riviä on valmiina.', 'fi');
    assert.ok(clip.wav);
    const wav = readFileSync(clip.wav!);
    assert.equal(wav.readUInt32LE(24), 48000);
    assert.ok(clip.durationMs > 1000 && clip.durationMs < 1400, String(clip.durationMs));

    const args = readFileSync(log, 'utf8').split('\n');
    assert.deepEqual(args.slice(args.indexOf('--lang'), args.indexOf('--lang') + 2), ['--lang', 'fi']);
    assert.deepEqual(args.slice(args.indexOf('--voice'), args.indexOf('--voice') + 2), ['--voice', 'M1']);
    assert.equal(args[args.indexOf('--') + 1], '-Kaksi riviä on valmiina.');

    assert.equal((await tts.synthesize('-Kaksi riviä on valmiina.', 'fi')).cached, true);
  } finally {
    process.env = saved;
  }
});
