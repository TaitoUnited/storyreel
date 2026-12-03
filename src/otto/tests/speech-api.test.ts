// TTS_API=speech: the /audio/speech endpoint speaks with the model TTS_MODEL names, and has no default model, since
// OpenAI ends its own models for it. Runs against a stand-in server, without any real service.
import { after, afterEach, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Tts } from '../scripts/lib/tts.ts';
import { serve, tempDir, type TestServer } from './helpers.ts';

let server: TestServer;
let calls: Array<{ url: string; body: Record<string, unknown> }> = [];

/** Answers with a second of a tone as 24 kHz PCM16, the format the request asks for. */
function speech(req: IncomingMessage, res: ServerResponse) {
  const chunks: Buffer[] = [];
  req.on('data', (d) => chunks.push(d));
  req.on('end', () => {
    calls.push({ url: req.url ?? '', body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
    const pcm = Buffer.alloc(24000 * 2);
    for (let i = 0; i < 24000; i++) pcm.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 300 * i) / 24000)), i * 2);
    res.writeHead(200, { 'content-type': 'audio/pcm' }).end(pcm);
  });
}

const ENV = ['TTS_PROVIDER', 'TTS_API', 'TTS_MODEL', 'TTS_ASR', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'AZURE_TTS_ENDPOINT', 'AZURE_TTS_DEPLOYMENT', 'AZURE_TTS_KEY', 'AZURE_TTS_KEY_HEADER', 'AZURE_TTS_WS_URL', 'AZURE_TTS_API_VERSION'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
function tts(env: Record<string, string>) {
  for (const k of ENV) delete process.env[k];
  Object.assign(process.env, { TTS_API: 'speech', TTS_ASR: 'off' }, env);
  return new Tts(tempDir('speech'));
}
const openai = () => ({ TTS_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test-key-not-real', OPENAI_BASE_URL: `${server.base}/v1` });
const azure = () => ({ TTS_PROVIDER: 'azure', AZURE_TTS_ENDPOINT: server.base, AZURE_TTS_DEPLOYMENT: 'my-voice', AZURE_TTS_KEY: 'key-not-real' });

before(async () => {
  server = await serve({ '/v1/audio/speech': speech, '/openai/deployments/my-voice/audio/speech': speech });
});
afterEach(() => { calls = []; });
after(() => {
  server?.close();
  for (const k of ENV) { if (saved[k] == null) delete process.env[k]; else process.env[k] = saved[k]; }
});

test('without TTS_MODEL the endpoint is refused, with the date and what to set', () => {
  assert.throws(() => tts(openai()), /TTS_API=speech needs TTS_MODEL: .*6 January 2027.*Remove TTS_API .*or set TTS_MODEL/);
  assert.throws(() => tts(azure()), /TTS_API=speech needs TTS_MODEL/);
  assert.throws(() => tts({ ...openai(), TTS_MODEL: '' }), /TTS_API=speech needs TTS_MODEL/);
});

test('a voice that never calls the endpoint is left alone', () => {
  assert.equal(tts({ TTS_PROVIDER: 'none' }).provider, 'none');
  assert.equal(tts({ TTS_PROVIDER: 'local' }).model, 'supertonic-3');
});

test('with TTS_MODEL a line is spoken by that model', async () => {
  const line = 'Two rows are ready.';
  const t = tts({ ...openai(), TTS_MODEL: 'some-speech-model' });
  await t.checkConnection();
  const clip = await t.synthesize(line, 'en');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/v1/audio/speech');
  assert.equal(calls[0].body.model, 'some-speech-model');
  assert.equal(calls[0].body.input, line);
  assert.equal(readFileSync(clip.wav!).readUInt32LE(24), 48000);

  await tts({ ...azure(), TTS_MODEL: 'tts-1-hd' }).synthesize(line, 'en');
  assert.equal(calls[1].url, '/openai/deployments/my-voice/audio/speech?api-version=2025-03-01-preview');
  assert.equal(calls[1].body.model, 'tts-1-hd');
});
