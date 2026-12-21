// The preflight must find real problems, say how to fix them, and never print a secret.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve, startChrome, tempDir, type TestChrome } from './helpers.ts';

const script = new URL('../scripts/preflight.ts', import.meta.url).pathname;
let chrome: TestChrome;

function run(args: string[], env: Record<string, string> = {}): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    // A cwd without .env.local, and no inherited keys: the test decides what is configured.
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(OPENAI|TTS_|OTTO_|APP_URL|CDP_PORT)/.test(k)));
    const p = spawn(process.execPath, [script, ...args], { env: { ...clean, TTS_PROVIDER: 'none', ...env }, cwd: '/tmp' });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('exit', (code) => resolve({ code: code ?? -1, out }));
  });
}

before(async () => { chrome = await startChrome(); });
after(async () => { await chrome?.close(); });

test('all good: exit 0, and a missing voice is only a warning', async () => {
  const app = await serve({ '/': '<!doctype html><body style="font-family:sans-serif">hello' });
  const r = await run(['--port', String(chrome.port), '--app', app.base]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /ok\s+mouse input/);
  assert.match(r.out, /ok\s+screen capture/);
  assert.match(r.out, /warn\s+narration: no voice configured/);
  assert.match(r.out, /Ready to record/);
  app.close();
});

test('no Chrome: exit 1, and the fix is a command to run', async () => {
  const r = await run(['--port', '1']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /FAIL\s+port 1: no Chrome/);
  assert.match(r.out, /fix: \S.* --headless=new --remote-debugging-port=1 /);
});

test('that fix first turns off Chrome\'s password warning in a new profile, and leaves a used profile alone', async () => {
  const r = await run(['--port', '1']);
  const beforeChrome = /fix: (\[ -e .+?"\)); /.exec(r.out)?.[1];
  assert.ok(beforeChrome, r.out);
  const home = tempDir('home');
  const prefs = join(home, '.cache', 'otto-chrome', 'Default', 'Preferences');
  execFileSync('bash', ['-c', beforeChrome], { env: { ...process.env, HOME: home } });
  assert.equal(JSON.parse(readFileSync(prefs, 'utf8')).profile.password_manager_leak_detection, false);
  writeFileSync(prefs, '{"used":true}');
  execFileSync('bash', ['-c', beforeChrome], { env: { ...process.env, HOME: home } });
  assert.equal(readFileSync(prefs, 'utf8'), '{"used":true}');
});

test('an NTLM app without credentials fails and says what to set', async () => {
  const app = await serve({ '/': (_q, res) => void res.writeHead(401, { 'www-authenticate': 'NTLM' }).end() });
  const r = await run(['--port', String(chrome.port), '--app', app.base]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /FAIL\s+browser sign-in: the app asks for NTLM, and no credentials are set/);
  assert.match(r.out, /OTTO_HTTP_USER/);
  app.close();
});

test('a font the machine lacks is pointed out', async () => {
  const app = await serve({ '/': '<!doctype html><body style="font-family:\'Font That Does Not Exist\',serif">hello' });
  const r = await run(['--port', String(chrome.port), '--app', app.base]);
  assert.match(r.out, /warn\s+fonts: the page asks for Font That Does Not Exist, but Chrome draws it with/);
  app.close();
});

test('a language set to VoxCPM without its Python fails and says what to set', async () => {
  // Every voice setting is set here, some to nothing, so a .env.local in the skill folder cannot fill one in.
  const r = await run(['--port', '1'], { TTS_PROVIDER: 'local', TTS_LOCAL_ENGINE_FI: 'voxcpm', TTS_LOCAL_ENGINE_EN: 'supertonic', OTTO_VOXCPM_PYTHON: '', TTS_VOICE_FI: '', TTS_VOICE_EN: '' });
  assert.match(r.out, /FAIL\s+narration: local, voxcpm2 for fi and supertonic-3 for en, voices fi=the model's own en=F1: .*set OTTO_VOXCPM_PYTHON/);
});

test('the local listening check: no Python fails, and a model not downloaded yet is a warning with the command that downloads it', async () => {
  const none = await run(['--port', '1'], { TTS_PROVIDER: 'local', TTS_ASR: 'local', OTTO_ASR_PYTHON: '', OTTO_VOXCPM_PYTHON: '' });
  assert.match(none.out, /FAIL\s+listening check: the local listening check has no Python to run with: set OTTO_ASR_PYTHON/);
  const python = join(tempDir('whisper'), 'python');
  writeFileSync(python, '#!/bin/sh\necho \'{"ok": true, "missing": [], "cached": false, "device": "mps"}\'\n');
  chmodSync(python, 0o755);
  const r = await run(['--port', '1'], { TTS_PROVIDER: 'local', TTS_ASR: 'local', OTTO_ASR_PYTHON: python });
  assert.match(r.out, /warn\s+listening check: openai\/whisper-large-v3 on this machine \(mps\): the model is not downloaded yet, so the first line waits for it, about 3 GB/);
  assert.match(r.out, /fix: ".*python" ".*whisper-listen\.py" "openai\/whisper-large-v3" "--download"/);
  const off = await run(['--port', '1'], { TTS_PROVIDER: 'local', TTS_ASR: '' });
  assert.match(off.out, /warn\s+listening check: off.*\n\s+fix: TTS_ASR=local turns it on with Whisper on this machine/);
});

test('the speech endpoint without a model is a problem with its fix, not a crash', async () => {
  // Set but empty, so a .env.local in the skill folder cannot fill it in.
  const r = await run(['--port', '1'], { TTS_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test-key-not-real', TTS_API: 'speech', TTS_MODEL: '' });
  assert.match(r.out, /FAIL\s+narration: TTS_API=speech needs TTS_MODEL: .*or set TTS_MODEL/);
  assert.doesNotMatch(r.out, /\n\s+at /);
  assert.match(r.out, /problem\(s\) to fix before recording/);
});

test('secrets stay out of the output, even when connecting fails', async () => {
  const app = await serve({ '/': (_q, res) => void res.writeHead(401, { 'www-authenticate': 'Basic realm="x"' }).end() });
  const r = await run(['--port', String(chrome.port), '--app', app.base], {
    TTS_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-should-not-appear', OPENAI_BASE_URL: 'http://127.0.0.1:1/v1',
    OTTO_HTTP_USER: 'someone', OTTO_HTTP_PASSWORD: 'password-should-not-appear',
  });
  assert.ok(!r.out.includes('sk-should-not-appear'), r.out);
  assert.ok(!r.out.includes('password-should-not-appear'), r.out);
  assert.match(r.out, /FAIL\s+narration/);
  app.close();
});
