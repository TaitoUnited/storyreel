// Loads .env.local from the skill's directory, then the current directory. Values already set in the environment win.
// Voice service keys come only from the skill's own file or the environment: a project's .env.local often holds the
// app's own OpenAI or Azure key, and narration must not be billed to it.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

export const toolkitDir = resolve(fileURLToPath(new URL('../..', import.meta.url)));

const VOICE_KEYS = /^(OPENAI_|AZURE_TTS_|AZURE_ASR_)/;
/** Keys the current directory's .env.local set that were left out, for preflight to name. */
export const skippedKeys: string[] = [];

export function loadEnv() {
  const own = join(toolkitDir, '.env.local');
  if (existsSync(own)) process.loadEnvFile(own);
  const here = resolve('.env.local');
  if (here === own || !existsSync(here)) return;
  for (const [k, v] of Object.entries(parseEnv(readFileSync(here, 'utf8')))) {
    if (VOICE_KEYS.test(k)) skippedKeys.push(k);
    else if (process.env[k] === undefined) process.env[k] = v;
  }
}
