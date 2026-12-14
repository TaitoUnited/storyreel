// Whisper as the listening check's ear on this machine (TTS_ASR=local). One Python helper (scripts/whisper-listen.py)
// holds the model for the whole run and gets one clip per request (python-helper.ts).
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PythonHelper } from './python-helper.ts';

const HELPER = fileURLToPath(new URL('../whisper-listen.py', import.meta.url));
export const WHISPER_MODEL = 'openai/whisper-large-v3';
const SET_PYTHON = 'set OTTO_ASR_PYTHON to the python of an environment that has torch and transformers, such as /path/to/venv/bin/python. VoxCPM\'s environment has both (references/porting.md)';
/** Loading the model and hearing a line take seconds on a laptop's GPU, but the first line may wait for a 3 GB download. */
const ANSWER_TIMEOUT_MS = 10 * 60 * 1000;

/** The Python that runs Whisper: OTTO_ASR_PYTHON, else VoxCPM's, since the voxcpm package brings torch and transformers. */
function python() {
  const p = process.env.OTTO_ASR_PYTHON || process.env.OTTO_VOXCPM_PYTHON;
  if (!p) throw new Error(`the local listening check has no Python to run with: ${SET_PYTHON}`);
  return p;
}

export type WhisperCheck = { device: string; cached: boolean; download: string[] };

/** Does the Python run with the packages Whisper needs, and is the model on this machine? The model is not loaded. */
export function checkWhisper(model: string): WhisperCheck {
  const py = python();
  const named = process.env.OTTO_ASR_PYTHON ? 'OTTO_ASR_PYTHON' : 'OTTO_VOXCPM_PYTHON';
  const r = spawnSync(py, [HELPER, model, '--check'], { encoding: 'utf8', timeout: 60000 });
  if (r.error || r.status == null) throw new Error(`${named} names ${py}, which does not run: ${SET_PYTHON}`);
  let a: { missing?: string[]; cached?: boolean; device?: string } = {};
  try { a = JSON.parse(r.stdout.trim().split('\n').pop() ?? ''); } catch {}
  if (r.status !== 0 || !Array.isArray(a.missing)) throw new Error(`the listening check's helper failed in ${py} (${r.status}): ${String(r.stderr).trim().slice(-300)}`);
  if (a.missing.length) throw new Error(`${py} has no ${a.missing.join(', ')}: install ${a.missing.length > 1 ? 'them' : 'it'} into its environment, or ${SET_PYTHON}`);
  return { device: String(a.device), cached: !!a.cached, download: [py, HELPER, model, '--download'] };
}

export class WhisperHelper extends PythonHelper {
  constructor(model: string) {
    super({ name: 'Local listening check', script: HELPER, args: [model], python, fix: SET_PYTHON, timeoutMs: ANSWER_TIMEOUT_MS });
  }

  /** What Whisper hears in the clip. */
  async listen(req: { wav: string; lang: string; prompt?: string }) {
    return String((await this.ask(req)).text ?? '').trim();
  }
}
