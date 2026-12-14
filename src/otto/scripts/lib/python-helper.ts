// A Python helper that holds a model for a whole run: VoxCPM2's voice (voxcpm.ts) and Whisper's ear (whisper.ts). A
// model takes seconds to load and gigabytes to hold, so its helper is started on the first request and gets one
// request per line after that. It must not outlive the run: it is killed when this process exits, and ends by itself
// when its stdin closes or this process is gone.
import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';

export type Answer = { ok?: boolean; error?: string; seconds?: number; load_seconds?: number; device?: string; [k: string]: unknown };

export type HelperSpec = {
  /** What the errors call it, such as "VoxCPM voice". */
  name: string;
  script: string;
  args?: string[];
  /** The Python to run it with; throws, saying what to set, when there is none. */
  python: () => string;
  /** How to give it a working Python, for the error when it does not start. */
  fix: string;
  timeoutMs: number;
};

export class PythonHelper {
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
  private spec: HelperSpec;

  constructor(spec: HelperSpec) {
    this.spec = spec;
  }

  /** One request at a time: the others wait their turn. */
  protected ask(req: object): Promise<Answer> {
    const run = this.queue.then(() => this.request(req));
    this.queue = run.catch(() => {});
    return run;
  }

  private start() {
    const { name, script, args = [], fix } = this.spec;
    const py = this.spec.python();
    const child = spawn(py, [script, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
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
    child.once('error', (e) => fail(new Error(`${name}: could not start ${py} (${e.message}): ${fix}`)));
    child.once('close', (code, signal) => fail(new Error(`${name}: the helper stopped (${code ?? signal}): ${this.said.trim().slice(-400)}`)));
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

  private async request(req: object) {
    if (this.broken) throw this.broken;
    if (!this.child) this.start();
    const child = this.child!;
    const { name, timeoutMs } = this.spec;
    this.hold(true);
    let timer: NodeJS.Timeout | undefined;
    try {
      const a = await new Promise<Answer>((resolve, reject) => {
        this.pending = { resolve, reject };
        timer = setTimeout(() => {
          this.child = null;
          process.off('exit', this.killOnExit);
          child.kill('SIGKILL');
          reject(new Error(`${name}: no answer in ${timeoutMs / 60000} minutes, so the helper was stopped`));
        }, timeoutMs);
        // Plain ASCII on the wire, so the helper's locale cannot misread a letter.
        child.stdin!.write(`${JSON.stringify(req).replace(/[\u0080-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`);
      });
      if (!a.ok) throw new Error(`${name}: ${a.error ?? 'the helper gave no reason'}`);
      this.lines++;
      this.seconds += Number(a.seconds) || 0;
      this.loadSeconds = Number(a.load_seconds) || this.loadSeconds;
      this.device = String(a.device ?? this.device);
      return a;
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
    this.pending?.reject(new Error(`${this.spec.name}: the helper was closed`));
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
