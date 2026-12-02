// VoxCPM2 as a local voice. The model takes many seconds to load and many gigabytes to hold, so one Python helper
// (scripts/voxcpm-speak.py) is started on the first line that needs it and gets one request per line after that.
// It must not outlive the run: it is killed when this process exits, and ends by itself when its stdin closes or
// this process is gone.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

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
type Answer = { ok?: boolean; error?: string; seconds?: number; load_seconds?: number; device?: string };

export class VoxcpmHelper {
  /** What the helper said about itself and its work, for the log. */
  device = '';
  loadSeconds = 0;
  lines = 0;
  seconds = 0;
  private child: ChildProcess | null = null;
  private pending: { resolve: (a: Answer) => void; reject: (e: Error) => void } | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private said = '';
  /** A helper that never answered will not answer the next line either. */
  private broken: Error | null = null;
  private killOnExit = () => { this.child?.kill('SIGKILL'); };

  /** The helper writes the line to `out` as a WAV file. One line at a time: the others wait their turn. */
  speak(req: VoxcpmRequest): Promise<void> {
    const run = this.queue.then(() => this.request(req));
    this.queue = run.catch(() => {});
    return run;
  }

  private start() {
    const py = python();
    const child = spawn(py, [HELPER], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    this.said = '';
    process.on('exit', this.killOnExit);
    const fail = (e: Error) => {
      if (this.child !== child) return;
      this.child = null;
      process.off('exit', this.killOnExit);
      if (!this.lines) this.broken = e;
      this.pending?.reject(e);
    };
    child.once('error', (e) => fail(new Error(`VoxCPM voice: could not start ${py} (${e.message}): ${SET_PYTHON}`)));
    child.once('close', (code, signal) => fail(new Error(`VoxCPM voice: the helper stopped (${code ?? signal}): ${this.said.trim().slice(-400)}`)));
    child.stdin!.on('error', () => {}); // a helper that died is reported by its close event
    child.stderr!.on('data', (d) => { this.said = (this.said + String(d)).slice(-4000); });
    createInterface({ input: child.stdout! }).on('line', (line) => {
      let a: Answer;
      try { a = JSON.parse(line); } catch { return; }
      if (typeof a?.ok === 'boolean') this.pending?.resolve(a);
    });
  }

  /** An idle helper must not keep a finished script from ending: the exit handler then stops it. */
  private hold(on: boolean) {
    const c = this.child;
    if (!c) return;
    for (const h of [c, c.stdin, c.stdout, c.stderr] as unknown as Array<{ ref?: () => void; unref?: () => void } | null>) {
      if (on) h?.ref?.(); else h?.unref?.();
    }
  }

  private async request(req: VoxcpmRequest) {
    if (this.broken) throw this.broken;
    if (!this.child) this.start();
    const child = this.child!;
    this.hold(true);
    let timer: NodeJS.Timeout | undefined;
    try {
      const a = await new Promise<Answer>((resolve, reject) => {
        this.pending = { resolve, reject };
        timer = setTimeout(() => {
          this.child = null;
          process.off('exit', this.killOnExit);
          child.kill('SIGKILL');
          reject(new Error(`VoxCPM voice: no answer in ${ANSWER_TIMEOUT_MS / 60000} minutes, so the helper was stopped`));
        }, ANSWER_TIMEOUT_MS);
        // Plain ASCII on the wire, so the helper's locale cannot misread a letter.
        child.stdin!.write(`${JSON.stringify(req).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`);
      });
      if (!a.ok) throw new Error(`VoxCPM voice: ${a.error ?? 'the helper gave no reason'}`);
      this.lines++;
      this.seconds += Number(a.seconds) || 0;
      this.loadSeconds = Number(a.load_seconds) || this.loadSeconds;
      this.device = String(a.device ?? this.device);
    } finally {
      clearTimeout(timer);
      this.pending = null;
      if (this.child === child) this.hold(false);
    }
  }

  /** End the helper: it stops when its stdin closes, and is killed if it has not after three seconds. */
  async close() {
    const child = this.child;
    if (!child) return;
    this.hold(true);
    this.child = null;
    process.off('exit', this.killOnExit);
    this.pending?.reject(new Error('VoxCPM voice: the helper was closed'));
    const gone = new Promise<void>((r) => child.once('close', () => r()));
    child.stdin!.end();
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([gone, new Promise<void>((r) => { timer = setTimeout(r, 3000); })]);
    clearTimeout(timer);
    if (child.exitCode == null && child.signalCode == null) {
      child.kill('SIGKILL');
      await gone;
    }
  }
}
