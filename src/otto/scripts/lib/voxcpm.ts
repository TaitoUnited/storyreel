// VoxCPM2 as a local voice. One Python helper (scripts/voxcpm-speak.py) holds the model for the whole run and gets one
// request per line (python-helper.ts).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PythonHelper } from './python-helper.ts';

const HELPER = fileURLToPath(new URL('../voxcpm-speak.py', import.meta.url));
const SET_PYTHON = 'set OTTO_VOXCPM_PYTHON to the python of an environment that has the voxcpm package, such as /path/to/venv/bin/python (references/porting.md)';
/** Loading the model and speaking one line took under a minute on a laptop's GPU; a processor alone is far slower. */
const ANSWER_TIMEOUT_MS = 10 * 60 * 1000;

function python() {
  const p = process.env.OTTO_VOXCPM_PYTHON;
  if (!p) throw new Error(`the VoxCPM voice has no Python to run with: ${SET_PYTHON}`);
  return p;
}

let helperId: string | null = null;
/** The helper holds the model's revision and settings, so a clip made by another version of it is another clip. */
export function voxcpmHelperId() {
  return (helperId ??= createHash('sha256').update(readFileSync(HELPER)).digest('hex').slice(0, 12));
}

/** Does the Python run, and does it find the voxcpm package? The package is not imported, since that takes seconds. */
export function checkVoxcpm() {
  const py = python();
  const r = spawnSync(py, ['-c', 'import importlib.util, sys; sys.exit(0 if importlib.util.find_spec("voxcpm") else 3)'], { stdio: 'ignore' });
  if (r.error || r.status == null) throw new Error(`OTTO_VOXCPM_PYTHON names ${py}, which does not run: ${SET_PYTHON}`);
  if (r.status !== 0) throw new Error(`${py} has no voxcpm package: install VoxCPM into its environment (https://github.com/OpenBMB/VoxCPM), or ${SET_PYTHON}`);
}

export type VoxcpmRequest = { text: string; lang: string; out: string; ref?: string; seed?: number };

export class VoxcpmHelper extends PythonHelper {
  constructor() {
    super({ name: 'VoxCPM voice', script: HELPER, python, fix: SET_PYTHON, timeoutMs: ANSWER_TIMEOUT_MS });
  }

  /** The helper writes the line to `out` as a WAV file. */
  async speak(req: VoxcpmRequest) {
    await this.ask(req);
  }
}
