// Narration TTS with a disk cache.
//
// Default: the Realtime API with gpt-realtime-2.1-mini. Each line gets
// a one-off session that is told to speak the text word for word; the model's own audio transcript is
// compared with the text and the line is retried when they differ, because a conversational model can
// rephrase or add filler. TTS_API=speech switches to the classic /audio/speech endpoint instead, with the model
// TTS_MODEL names: OpenAI ends its own models for that endpoint on 6 January 2027, so it has no default.
//
//   TTS_PROVIDER=openai  wss://api.openai.com/v1/realtime?model=<TTS_MODEL>        header Authorization: Bearer OPENAI_API_KEY
//   TTS_PROVIDER=local   Supertonic 3 on this machine, through its `supertonic` command (OTTO_LOCAL_TTS for another path).
//                        TTS_LOCAL_ENGINE_FI / TTS_LOCAL_ENGINE_EN / TTS_LOCAL_ENGINE=voxcpm: VoxCPM2 speaks that language instead (voxcpm.ts)
//   TTS_PROVIDER=none    no audio; durations estimated from word count (dry runs, no key)
// Default provider: openai when OPENAI_API_KEY is set, else local when the supertonic command runs or a language is
// set to VoxCPM, else none.
// Clips are stored as 48 kHz mono 16-bit WAV under <cache>/tts/<sha>.wav with a JSON sidecar.
//
// Listening check (TTS_ASR): an independent transcriber hears each clip. openai: OpenAI's transcription endpoint, the
// default with an OpenAI voice. local: Whisper on this machine (whisper.ts). With the local voice it is off by default.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { checkHeard } from './heard.ts';
import { capPauses } from './pauses.ts';
import { checkVoxcpm, VoxcpmHelper, voxcpmHelperId } from './voxcpm.ts';
import { checkWhisper, WHISPER_MODEL, WhisperHelper } from './whisper.ts';

export type Lang = 'fi' | 'en';
const LANGS: Lang[] = ['fi', 'en'];
/**
 * heard*: the independent listening check (a transcription model listens to the clip and compares it with the text).
 * heardBar: the share of words a take had to be heard right in, which the review holds it to as well.
 */
export type Clip = {
  wav: string | null; durationMs: number; cached: boolean; transcript?: string; match?: number;
  heard?: string; heardMatch?: number; heardOk?: boolean; heardProblems?: string[]; heardBar?: number;
};

const DEFAULT_VOICE: Record<Lang, { voice: string; instructions: string }> = {
  en: {
    voice: 'marin',
    instructions:
      'You are a text-to-speech voice, not an assistant. Speak the text in the user message aloud exactly as written, word for word, in English, and nothing else: ' +
      'no greeting, no answer, no comment, no added or skipped words. Voice: a friendly, calm colleague narrating a short screen recording of a software feature, clear and unhurried.',
  },
  fi: {
    voice: 'ash', // picked by listening to all ten voices reading Finnish
    instructions:
      'Olet puhesyntetisaattori, et avustaja. Lue käyttäjän viestin teksti ääneen täsmälleen sellaisenaan, sana sanalta, suomeksi, äläkä sano mitään muuta: ' +
      'ei tervehdystä, ei vastausta, ei kommentteja, ei lisättyjä tai pois jätettyjä sanoja. Ääni: ystävällinen ja rauhallinen kollega, joka kertoo lyhyen ohjelmistoesittelyn näyttötallenteen. ' +
      'Puhu selkeää, luontevaa suomea syntyperäisen suomenpuhujan ääntämyksellä ja painotuksella. ' +
      'Tekstissä voi olla käyttöliittymän englanninkielisiä nimiä (esimerkiksi Next, Send order): lausu ne englanniksi sellaisinaan.',
  },
};

/** Supertonic 3's preset voices are F1-F5 and M1-M5; these were picked to match the cloud defaults' female English and male Finnish voice. */
const LOCAL_VOICE: Record<Lang, string> = { en: 'F1', fi: 'M1' };
/** Supertonic reads at 1.05 by default; Finnish a little slower. */
const LOCAL_SPEED: Record<Lang, number> = { en: 1.05, fi: 1.0 };
const localCommand = () => process.env.OTTO_LOCAL_TTS ?? 'supertonic';
/** Does the local voice's command run here? */
export const localVoiceInstalled = () => spawnSync(localCommand(), ['version'], { stdio: 'ignore' }).status === 0;
const LOCAL_INSTALL = 'pipx install supertonic (or uv tool install supertonic), then run otto again: the model downloads on first use';

export type LocalEngine = 'supertonic' | 'voxcpm';
/** The local model that speaks a language: TTS_LOCAL_ENGINE_EN / TTS_LOCAL_ENGINE_FI, else TTS_LOCAL_ENGINE, else Supertonic. */
function localEngine(lang: Lang): LocalEngine {
  const own = `TTS_LOCAL_ENGINE_${lang.toUpperCase()}`;
  const set = process.env[own] ?? process.env.TTS_LOCAL_ENGINE ?? 'supertonic';
  if (set !== 'supertonic' && set !== 'voxcpm') throw new Error(`${process.env[own] != null ? own : 'TTS_LOCAL_ENGINE'} must be supertonic or voxcpm, not "${set}"`);
  return set;
}
/** VoxCPM's model, and what its voice is called when no reference clip sets it. */
const VOXCPM_MODEL = 'voxcpm2';
const VOXCPM_OWN_VOICE = 'the model\'s own';
/** The first take's seed, so the same line comes out the same again. Each further take gets the next one, or it would repeat the take before it. */
const VOXCPM_SEED = 42;

const norm = (s: string) => s.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/).filter(Boolean);

/** Word-level similarity 0..1 (1 - edit distance / longer length). */
export function similarity(a: string, b: string) {
  const x = norm(a), y = norm(b);
  if (!x.length && !y.length) return 1;
  const d: number[] = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= y.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (x[i - 1] === y[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return 1 - d[y.length] / Math.max(x.length, y.length);
}

/**
 * What the listening check tells the transcriber. A prompt must not name words from the line: a named word gets
 * spelled as named whatever the voice said (a Finnicized English label came back spelled in English).
 *  - guided: an example sentence with inflected number words. gpt-transcribe then writes numbers as words more often
 *    than an instruction gets it to, so their case can be checked.
 *  - short: an instruction only. gpt-4o-transcribe treats a guided prompt as something said: on short clips it repeated
 *    the sentence or translated the line, and once accepted a wrong number.
 *  - none: the default for Whisper on this machine, which wrote numbers as digits whatever it was told.
 */
const ASR_PROMPTS = {
  guided: {
    fi: 'Kahdentoista tuhannen ruuvin lähetys lähtee tänään, ja tavarat pakataan kolmeensataanviiteenkymmeneen laatikkoon. Luvut kirjoitetaan sanoina.',
    en: 'A shipment of twelve thousand screws leaves today, packed in three hundred and fifty boxes. Numbers are written as words.',
  },
  short: { fi: 'Luvut kirjoitetaan sanoina.', en: 'Numbers are written as words.' },
};
export type AsrPrompt = keyof typeof ASR_PROMPTS | 'none';

function asrPromptFor(model: string | null, asr: Tts['asr']): AsrPrompt {
  const set = process.env.TTS_ASR_PROMPT;
  if (set === 'guided' || set === 'short' || set === 'none') return set;
  if (set) throw new Error(`TTS_ASR_PROMPT must be guided, short or none, not "${set}"`);
  if (asr === 'local') return 'none';
  return /4o|whisper/i.test(model ?? '') ? 'short' : 'guided';
}

const wordsOf = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ');
/** Did the transcriber hand back part of its prompt? Four words in a row that the line itself doesn't have. */
function echoesPrompt(heard: string, prompt: string, text: string) {
  const line = ` ${wordsOf(text).join(' ')} `;
  const said = ` ${wordsOf(heard).join(' ')} `;
  const p = wordsOf(prompt);
  for (let i = 0; i + 4 <= p.length; i++) {
    const run = ` ${p.slice(i, i + 4).join(' ')} `;
    if (said.includes(run) && !line.includes(run)) return true;
  }
  return false;
}

const SPEECH_NEEDS_MODEL = 'TTS_API=speech needs TTS_MODEL: OpenAI ends tts-1, tts-1-hd and gpt-4o-mini-tts, its models for /audio/speech, on 6 January 2027, '
  + 'so that path has no default model. Remove TTS_API to speak with gpt-realtime-2.1-mini over the Realtime API, or set TTS_MODEL to the model your endpoint serves.';

/** Speaking rate per language. Finnish reads clearer a little below the model's normal rate; English at it. */
const DEFAULT_SPEED: Record<Lang, number> = { en: 1.0, fi: 0.92 };
/** Pauses inside a line longer than this are shortened (see pauses.ts). */
export const PAUSE_CAP_MS = 400;
/**
 * A take this slow (letters per second at speed 1.0, scaled by the speed in use) is tried again, like one with wrong
 * words. About three quarters of these voices' normal rate: English runs near 11, Finnish near 13. Lines of fewer than
 * six words are not judged, because a short heading such as "Tasks have a priority." is always read slowly.
 */
const PACE_FLOOR: Record<Lang, number> = { en: 8.5, fi: 9.5 };

export class Tts {
  readonly provider: 'openai' | 'local' | 'none';
  readonly api: 'realtime' | 'speech';
  readonly model: string;
  /** Who listens: OpenAI's transcription endpoint, Whisper on this machine, or nobody. */
  readonly asr: 'openai' | 'local' | null;
  /** Transcription model for the listening check, or null when it is off / not configured. */
  readonly asrModel: string | null;
  /** Share of a line's words a take must be heard right in to be kept without another try. */
  readonly heardBar: number;
  /** What the transcriber is told. Can change during a run, if a guided prompt turns out wrong for the model. */
  asrPrompt: AsrPrompt;
  /** Things about the listening check worth telling the user. */
  readonly asrNotes: string[] = [];
  private dir: string;
  /** VoxCPM's helper process, once a line has needed it. */
  voxcpmHelper: VoxcpmHelper | null = null;
  /** Whisper's helper process for TTS_ASR=local, once a clip has been listened to. */
  whisperHelper: WhisperHelper | null = null;
  private referenceIds = new Map<string, string>();
  calls = 0;
  asrCalls = 0;
  /** Lines whose spoken transcript still differed from the text after retries. */
  mismatches: Array<{ text: string; transcript: string; match: number }> = [];
  /** Lines where every take came out slower than PACE_FLOOR, so the best slow one was kept. */
  slowLines: string[] = [];

  constructor(cacheDir: string) {
    const p = process.env.TTS_PROVIDER;
    if (p != null && p !== 'openai' && p !== 'local' && p !== 'none') throw new Error(`TTS_PROVIDER must be openai, local or none, not "${p}"`);
    this.provider = p ?? (process.env.OPENAI_API_KEY ? 'openai'
      : LANGS.some((l) => localEngine(l) === 'voxcpm') || localVoiceInstalled() ? 'local' : 'none');
    this.api = process.env.TTS_API === 'speech' ? 'speech' : 'realtime';
    if (this.api === 'speech' && !process.env.TTS_MODEL && this.provider === 'openai') throw new Error(SPEECH_NEEDS_MODEL);
    this.model = process.env.TTS_MODEL ?? (this.provider === 'local' ? 'supertonic-3' : 'gpt-realtime-2.1-mini');
    // Listening check: on by default with OpenAI. With the local voice it is off unless TTS_ASR names a transcriber:
    // local keeps the audio on this machine, openai sends it there.
    const asr = process.env.TTS_ASR;
    if (asr && asr !== 'openai' && asr !== 'local' && asr !== 'off') throw new Error(`TTS_ASR must be openai, local or off, not "${asr}"`);
    this.asr = this.provider === 'none' || asr === 'off' ? null
      : asr === 'local' ? 'local' : this.provider === 'openai' || asr === 'openai' ? 'openai' : null;
    this.asrModel = this.asr ? process.env.TTS_ASR_MODEL ?? (this.asr === 'local' ? WHISPER_MODEL : 'gpt-transcribe') : null;
    this.asrPrompt = asrPromptFor(this.asrModel, this.asr);
    // OpenAI's transcribers mishear an ordinary word now and then. Whisper here heard good clips word for word, so a
    // single wrong case ending in a long line counts (references/porting.md).
    this.heardBar = this.asr === 'local' ? 1 : 0.9;
    this.dir = join(cacheDir, 'tts');
    mkdirSync(this.dir, { recursive: true });
  }

  static MAX_TAKES = 3;
  /** A take is kept without trying again when the transcriber heard it right (numbers exact, at least heardBar of the words) and it isn't too slow. */
  goodTake(c: Clip, text: string, lang: Lang, engine?: LocalEngine) { return !!c.heardOk && (c.heardMatch ?? 0) >= this.heardBar && !this.slow(text, c.durationMs, lang, engine); }

  /** Does VoxCPM speak this language? A line's own engine wins over the language's setting. */
  private voxcpm(lang: Lang, engine?: LocalEngine) { return this.provider === 'local' && (engine ?? localEngine(lang)) === 'voxcpm'; }

  /** The model that speaks this language. */
  modelFor(lang: Lang, engine?: LocalEngine) { return this.voxcpm(lang, engine) ? VOXCPM_MODEL : this.model; }

  /** Speaking rate: TTS_SPEED_EN / TTS_SPEED_FI, else TTS_SPEED, else the language default. VoxCPM has no speed setting, so its rate is always 1. */
  speedFor(lang: Lang, engine?: LocalEngine) {
    if (this.voxcpm(lang, engine)) return 1;
    return Number(process.env[`TTS_SPEED_${lang.toUpperCase()}`] ?? process.env.TTS_SPEED ?? (this.provider === 'local' ? LOCAL_SPEED : DEFAULT_SPEED)[lang]);
  }

  /** Is this take clearly slower than the voice's normal pace? */
  slow(text: string, durationMs: number, lang: Lang, engine?: LocalEngine) {
    if (text.trim().split(/\s+/).length < 6 || !durationMs) return false;
    const letters = (text.match(/\p{L}|\d/gu) ?? []).length;
    return letters / (durationMs / 1000) < PACE_FLOOR[lang] * this.speedFor(lang, engine);
  }

  voiceFor(lang: Lang, engine?: LocalEngine, ref?: string) {
    const d = DEFAULT_VOICE[lang];
    const set = process.env[`TTS_VOICE_${lang.toUpperCase()}`] ?? process.env.TTS_VOICE;
    // A wav file is VoxCPM's reference voice, so a line Supertonic speaks in that language gets its preset voice.
    const named = set && !/\.wav$/i.test(set) ? set : undefined;
    return {
      voice: this.voxcpm(lang, engine) ? this.reference(lang, ref) ?? VOXCPM_OWN_VOICE : named ?? (this.provider === 'local' ? LOCAL_VOICE[lang] : d.voice),
      instructions: process.env[`TTS_INSTRUCTIONS_${lang.toUpperCase()}`] ?? d.instructions,
    };
  }

  /** VoxCPM's reference voice: a line's own clip, else the voice setting when it names a wav file. Any other value is another engine's voice name. */
  private reference(lang: Lang, own?: string) {
    if (own) return resolve(own);
    const set = process.env[`TTS_VOICE_${lang.toUpperCase()}`] ?? process.env.TTS_VOICE;
    return set && /\.wav$/i.test(set) ? resolve(set) : null;
  }

  /** The reference voice by its contents, so another clip under the same name is another voice. */
  private referenceId(lang: Lang, own?: string) {
    const ref = this.reference(lang, own);
    if (!ref) return '';
    let id = this.referenceIds.get(ref);
    if (!id) {
      if (!existsSync(ref)) throw new Error(`VoxCPM's reference voice ${ref} does not exist.${own ? '' : ' A value in .env.local is taken as written, so ~ is not the home directory there.'}`);
      id = createHash('sha256').update(readFileSync(ref)).digest('hex').slice(0, 16);
      this.referenceIds.set(ref, id);
    }
    return id;
  }

  /** What the review should say about the voice, since no check here can hear it. */
  voiceNotes(lang: Lang) {
    if (!this.voxcpm(lang)) return [];
    const L = lang.toUpperCase();
    const notes: string[] = [];
    if (!this.reference(lang)) notes.push(`VoxCPM spoke without a reference voice, so its voice can change from one line to the next: listen to the whole video, or set TTS_VOICE_${L} to a wav file of the voice to keep`);
    const speed = [`TTS_SPEED_${L}`, 'TTS_SPEED'].find((k) => process.env[k] != null);
    if (speed) notes.push(`${speed} is set, but VoxCPM has no speed setting: it spoke at its own pace`);
    return notes;
  }

  /** Rough speaking time, used when there is no audio (provider none, dry runs). */
  static estimateMs(text: string, lang: Lang) {
    const words = text.trim().split(/\s+/).length;
    return Math.round(600 + words * (lang === 'fi' ? 430 : 360));
  }

  key(text: string, lang: Lang, engine?: LocalEngine, ref?: string) {
    if (this.voxcpm(lang, engine)) {
      return createHash('sha256').update([this.provider, 'voxcpm', voxcpmHelperId(), this.referenceId(lang, ref), text].join('\u0000')).digest('hex').slice(0, 24);
    }
    const v = this.voiceFor(lang, engine);
    return createHash('sha256').update([this.provider, this.api, this.model, v.voice, v.instructions, String(this.speedFor(lang, engine)), text].join('\u0000')).digest('hex').slice(0, 24);
  }

  cached(text: string, lang: Lang, engine?: LocalEngine, ref?: string): Clip | null {
    if (this.provider === 'none') return { wav: null, durationMs: Tts.estimateMs(text, lang), cached: true };
    if (engine && this.provider !== 'local') throw new Error(`A line asks for the local voice ${engine}, but the narration uses OpenAI's voices: set TTS_PROVIDER=local`);
    if (ref && !this.voxcpm(lang, engine)) throw new Error(`A line brings the reference voice ${ref}, which only VoxCPM copies: give the line engine: 'voxcpm'`);
    const base = join(this.dir, this.key(text, lang, engine, ref));
    if (existsSync(`${base}.wav`) && existsSync(`${base}.json`)) {
      const m = this.capStoredPauses(base);
      if (this.asrModel && m.heardChecked !== this.asrModel) return null; // not checked yet: synthesize() checks it
      // Re-run the check on the stored transcript, so changes to the check apply without new API calls.
      const h = this.asrModel && m.heard != null ? checkHeard(text, m.heard, lang) : null;
      const c: Clip = { wav: `${base}.wav`, durationMs: m.durationMs, cached: true, transcript: m.transcript, match: m.match, heard: m.heard,
        heardMatch: h?.score ?? m.heardMatch, heardOk: h?.ok ?? m.heardOk, heardProblems: h?.problems ?? m.heardProblems, heardBar: this.asrModel ? this.heardBar : undefined };
      if (this.asrModel && !this.goodTake(c, text, lang, engine) && (m.takes ?? 1) < Tts.MAX_TAKES) return null; // synthesize() tries again
      return c;
    }
    return null;
  }

  private auth(): { url: string; headers: Record<string, string> } {
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw new Error('TTS_PROVIDER=openai needs OPENAI_API_KEY (put it in otto/.env.local)');
    const base = process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1';
    const url = this.api === 'realtime' ? `${base.replace(/^http/, 'ws')}/realtime?model=${encodeURIComponent(this.model)}` : `${base}/audio/speech`;
    return { url, headers: { authorization: `Bearer ${key}` } };
  }

  /** Can the voice service be reached with these credentials? Opens a session and closes it; nothing is synthesized. */
  checkConnection(timeoutMs = 15000): Promise<void> {
    if (this.provider === 'local') {
      try {
        for (const l of LANGS) if (this.voxcpm(l)) { checkVoxcpm(); this.referenceId(l); }
      } catch (e) {
        return Promise.reject(e);
      }
      return LANGS.every((l) => this.voxcpm(l)) || localVoiceInstalled() ? Promise.resolve() : Promise.reject(new Error(`${localCommand()} does not run: ${LOCAL_INSTALL}`));
    }
    if (this.provider === 'none' || this.api !== 'realtime') return Promise.resolve();
    const { url, headers } = this.auth();
    const ws = new WebSocket(url, { headers } as any);
    return new Promise<void>((resolve, reject) => {
      const done = (err?: Error) => { clearTimeout(timer); try { ws.close(); } catch {} if (err) reject(err); else resolve(); };
      const timer = setTimeout(() => done(new Error(`no answer from ${new URL(url).host} in ${timeoutMs / 1000} s`)), timeoutMs);
      ws.addEventListener('error', (e: any) => {
        const cause = e?.error?.cause ?? e?.error;
        done(new Error(cause?.code ?? cause?.message ?? e?.message ?? `could not connect to ${new URL(url).host}`));
      });
      ws.addEventListener('message', (ev) => {
        const m = JSON.parse(String(ev.data));
        if (m.type === 'session.created') done();
        else if (m.type === 'error') done(new Error(m.error?.message ?? 'the service refused the session'));
      });
    });
  }

  /** What a separate transcription model hears in the clip (numbers asked as words, to expose their case). */
  async transcribe(wavPath: string, lang: Lang, text = ''): Promise<string> {
    if (!this.asrModel) throw new Error('listening check is off');
    const prompt = this.asrPrompt === 'none' ? null : ASR_PROMPTS[this.asrPrompt][lang];
    const heard = this.asr === 'local' ? await this.listenHere(wavPath, lang, prompt) : await this.postTranscription(wavPath, lang, prompt);
    // A model's name doesn't always tell which model it is, so the prompt can be wrong for it. Then the transcript
    // is the prompt and says nothing about the voice: listen again the safe way, instead of paying for a new take.
    if (this.asrPrompt === 'guided' && echoesPrompt(heard, ASR_PROMPTS.guided[lang], text)) {
      this.asrPrompt = 'short';
      this.asrNotes.push(`${this.asrModel} repeated the listening check's example sentence instead of transcribing, so the check switched to a short instruction. Set TTS_ASR_PROMPT=short to skip this.`);
      return this.transcribe(wavPath, lang, text);
    }
    return heard;
  }

  /** Is Whisper ready here? Its Python and packages must be; the model is downloaded on first use if it is not. */
  checkLocalListening() {
    if (this.asr !== 'local') throw new Error('the listening check does not run on this machine');
    return checkWhisper(this.asrModel!);
  }

  /** Whisper's helper hears the clip. It starts with the first clip and stays until close(). */
  private async listenHere(wavPath: string, lang: Lang, prompt: string | null) {
    this.whisperHelper ??= new WhisperHelper(this.asrModel!);
    const heard = await this.whisperHelper.listen({ wav: wavPath, lang, ...(prompt ? { prompt } : {}) });
    this.asrCalls++;
    return heard;
  }

  /** Does the transcription model answer? Half a second of silence finds a wrong model name or key. */
  async checkTranscription(): Promise<void> {
    if (!this.asrModel) return;
    if (this.asr === 'local') { this.checkLocalListening(); return; }
    const samples = 8000;
    const wav = Buffer.alloc(44 + samples * 2);
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + samples * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28);
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40);
    const path = join(this.dir, 'preflight-silence.wav');
    writeFileSync(path, wav);
    try { await this.postTranscription(path, 'en', null); } finally { rmSync(path, { force: true }); }
  }

  private async postTranscription(wavPath: string, lang: Lang, prompt: string | null): Promise<string> {
    const form = new FormData();
    form.append('file', new Blob([readFileSync(wavPath)], { type: 'audio/wav' }), 'clip.wav');
    form.append('model', this.asrModel!);
    form.append('language', lang);
    if (prompt) form.append('prompt', prompt);
    const url = `${process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1'}/audio/transcriptions`;
    const headers = { authorization: `Bearer ${process.env.OPENAI_API_KEY}` };
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(url, { method: 'POST', headers, body: form });
      if (res.ok) { this.asrCalls++; return String((await res.json()).text ?? '').trim(); }
      if (attempt >= 3 || (res.status < 500 && res.status !== 429)) throw new Error(`transcription ${res.status}: ${(await res.text()).slice(0, 200)}`);
      await new Promise((r) => setTimeout(r, 800 * attempt));
    }
  }

  /** Raw 24 kHz mono s16le (.pcm) or any audio file -> 48 kHz WAV; trim leading/trailing silence, short fades so clips never click, long pauses shortened. */
  private toWav(srcPath: string, wavPath: string) {
    const input = srcPath.endsWith('.pcm') ? ['-f', 's16le', '-ar', '24000', '-ac', '1', '-i', srcPath] : ['-i', srcPath];
    const ff = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...input,
      '-af', 'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.05,areverse,silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.08,afade=t=in:d=0.03,areverse,afade=t=in:d=0.02',
      '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', wavPath]);
    if (ff.status !== 0) throw new Error(`ffmpeg TTS conversion failed: ${ff.stderr}`);
    return capPauses(wavPath, PAUSE_CAP_MS).durationMs;
  }

  /** One realtime session: send the text, collect PCM16 audio and the model's transcript of what it said. */
  private realtimeOnce(text: string, lang: Lang, strict: boolean): Promise<{ pcm: Buffer; transcript: string }> {
    const { url, headers } = this.auth();
    const { voice, instructions } = this.voiceFor(lang);
    // Node's WebSocket (undici) accepts headers as a non-standard init option.
    const ws = new WebSocket(url, { headers } as any);
    const chunks: Buffer[] = [];
    let transcript = '';
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { ws.close(); reject(new Error('realtime TTS timed out after 60 s')); }, 60000);
      const fail = (msg: string) => { clearTimeout(timer); try { ws.close(); } catch {} reject(new Error(`realtime TTS: ${msg}`)); };
      const send = (o: unknown) => ws.send(JSON.stringify(o));
      ws.addEventListener('error', (e: any) => fail(e?.message ?? 'connection error'));
      ws.addEventListener('message', (ev) => {
        const m = JSON.parse(String(ev.data));
        switch (m.type) {
          case 'session.created':
            send({
              type: 'session.update',
              session: {
                type: 'realtime',
                output_modalities: ['audio'],
                instructions: strict ? `${instructions}\nIMPORTANT: your previous attempt changed the wording. Say only the exact text, nothing more.` : instructions,
                audio: { output: { format: { type: 'audio/pcm', rate: 24000 }, voice, speed: this.speedFor(lang) } },
              },
            });
            send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
            send({ type: 'response.create', response: { output_modalities: ['audio'] } });
            break;
          case 'response.output_audio.delta':
          case 'response.audio.delta':
            chunks.push(Buffer.from(m.delta, 'base64'));
            break;
          case 'response.output_audio_transcript.done':
          case 'response.audio_transcript.done':
            transcript = m.transcript ?? transcript;
            break;
          case 'response.done': {
            clearTimeout(timer);
            ws.close();
            const status = m.response?.status;
            if (status && status !== 'completed') return reject(new Error(`realtime TTS response ${status}: ${JSON.stringify(m.response?.status_details ?? {}).slice(0, 200)}`));
            resolve({ pcm: Buffer.concat(chunks), transcript });
            break;
          }
          case 'error':
            fail(`${m.error?.code ?? ''} ${m.error?.message ?? JSON.stringify(m).slice(0, 200)}`);
            break;
        }
      });
    });
  }

  private async speechOnce(text: string, lang: Lang): Promise<{ pcm: Buffer; transcript: string }> {
    const { url, headers } = this.auth();
    const { voice, instructions } = this.voiceFor(lang);
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ model: this.model, voice, input: text, instructions, response_format: 'pcm', speed: this.speedFor(lang) }),
    });
    if (!res.ok) throw new Error(`TTS ${this.provider} ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return { pcm: Buffer.from(await res.arrayBuffer()), transcript: text };
  }

  /** The local voice writes the line to `out` as a WAV file. Text goes after `--`, so a line starting with "-" isn't an option. */
  private localOnce(text: string, lang: Lang, out: string, engine?: LocalEngine): Promise<void> {
    const args = ['tts', '-o', out, '--model', this.model, '--lang', lang, '--voice', this.voiceFor(lang, engine).voice, '--speed', String(this.speedFor(lang, engine))];
    if (process.env.TTS_LOCAL_STEPS) args.push('--steps', process.env.TTS_LOCAL_STEPS);
    args.push('--', text);
    return new Promise((resolve, reject) => {
      const p = spawn(localCommand(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
      let said = '';
      p.stdout!.on('data', (d) => (said += String(d)));
      p.stderr!.on('data', (d) => (said += String(d)));
      p.once('error', (e) => reject(new Error(`local voice: ${e.message}. ${LOCAL_INSTALL}`)));
      p.once('close', (code) => (code === 0 && existsSync(out) ? resolve() : reject(new Error(`local voice failed (${code}): ${said.trim().slice(-300)}`))));
    });
  }

  /** VoxCPM's helper writes the line to `out` as a WAV file. It starts with the first line and stays until close(). */
  private async voxcpmOnce(text: string, lang: Lang, out: string, take: number, ref?: string) {
    this.referenceId(lang, ref);
    this.voxcpmHelper ??= new VoxcpmHelper();
    await this.voxcpmHelper.speak({ text, lang, out, ref: this.reference(lang, ref) ?? undefined, seed: VOXCPM_SEED + take - 1 });
    if (!existsSync(out)) throw new Error('VoxCPM voice: the helper wrote no file');
  }

  /** Stop the helpers the voice and the listening check keep running: they hold their models in memory until then. */
  async close() {
    await Promise.all([this.voxcpmHelper?.close(), this.whisperHelper?.close()]);
  }

  /** A clip stored before pauses were shortened gets the same treatment now; its words don't change, so no new check. */
  private capStoredPauses(base: string) {
    const m = JSON.parse(readFileSync(`${base}.json`, 'utf8'));
    if (m.pausesCappedMs !== PAUSE_CAP_MS) {
      m.durationMs = capPauses(`${base}.wav`, PAUSE_CAP_MS).durationMs;
      m.pausesCappedMs = PAUSE_CAP_MS;
      writeFileSync(`${base}.json`, JSON.stringify(m, null, 2));
    }
    return m;
  }

  async synthesize(text: string, lang: Lang, engine?: LocalEngine, ref?: string): Promise<Clip> {
    const hit = this.cached(text, lang, engine, ref);
    if (hit) return hit;
    const base = join(this.dir, this.key(text, lang, engine, ref));
    const { voice } = this.voiceFor(lang, engine, ref);
    const save = (c: Clip, extra: Record<string, unknown> = {}) => {
      writeFileSync(`${base}.json`, JSON.stringify({
        durationMs: c.durationMs, text, transcript: c.transcript, match: c.match != null ? Number(c.match.toFixed(3)) : undefined,
        heard: c.heard, heardMatch: c.heardMatch != null ? Number(c.heardMatch.toFixed(3)) : undefined, heardOk: c.heardOk, heardProblems: c.heardProblems,
        heardChecked: this.asrModel ?? undefined, lang, provider: this.provider, api: this.api, model: this.modelFor(lang, engine), voice,
        speed: this.voxcpm(lang, engine) ? undefined : this.speedFor(lang, engine), pausesCappedMs: PAUSE_CAP_MS, slow: this.slow(text, c.durationMs, lang, engine) || undefined, ...extra,
      }, null, 2));
      return c;
    };
    const listen = async (wav: string) => {
      if (!this.asrModel) return {};
      const heard = await this.transcribe(wav, lang, text);
      const r = checkHeard(text, heard, lang);
      return { heard, heardMatch: r.score, heardOk: r.ok, heardProblems: r.problems, heardBar: this.heardBar };
    };

    // Right words first, then not too slow, then how close the words are.
    const rank = (c: Clip) => (c.heardOk ? 2 : 0) + (c.heardMatch ?? c.match ?? 0) - (this.slow(text, c.durationMs, lang, engine) ? 1 : 0);
    let best: Clip | null = null;
    let takes = 0;
    // An existing clip (made before the check, or a take that wasn't good enough): it competes with the new takes.
    if (this.asrModel && existsSync(`${base}.wav`) && existsSync(`${base}.json`)) {
      const m = this.capStoredPauses(base);
      takes = m.takes ?? 1;
      const h = m.heardChecked === this.asrModel && m.heard != null
        ? (({ ok, score, problems }) => ({ heard: m.heard, heardMatch: score, heardOk: ok, heardProblems: problems, heardBar: this.heardBar }))(checkHeard(text, m.heard, lang))
        : await listen(`${base}.wav`);
      copyFileSync(`${base}.wav`, `${base}.try0.wav`);
      best = { wav: `${base}.try0.wav`, durationMs: m.durationMs, cached: true, transcript: m.transcript, match: m.match, ...h };
      if (this.goodTake(best, text, lang, engine)) { renameSync(best.wav!, `${base}.wav`); return save({ ...best, wav: `${base}.wav` }, { takes }); }
    }

    let lastErr: Error | null = null;
    for (let attempt = 1; attempt <= Tts.MAX_TAKES; attempt++) {
      try {
        const tryBase = `${base}.try${attempt}`;
        let src: string;
        let r: { transcript: string };
        if (this.provider === 'local') {
          src = `${tryBase}.src.wav`;
          await (this.voxcpm(lang, engine) ? this.voxcpmOnce(text, lang, src, takes + 1, ref) : this.localOnce(text, lang, src, engine));
          r = { transcript: text };
        } else {
          const got = this.api === 'realtime' ? await this.realtimeOnce(text, lang, attempt > 1) : await this.speechOnce(text, lang);
          if (!got.pcm.length) throw new Error('no audio returned');
          src = `${tryBase}.pcm`;
          writeFileSync(src, got.pcm);
          r = got;
        }
        this.calls++;
        const durationMs = this.toWav(src, `${tryBase}.wav`);
        const match = r.transcript ? similarity(text, r.transcript) : 0.5;
        const clip: Clip = { wav: `${tryBase}.wav`, durationMs, cached: false, transcript: r.transcript, match, ...(await listen(`${tryBase}.wav`)) };
        takes++;
        if (!best || rank(clip) > rank(best)) best = clip;
        if (this.asrModel ? this.goodTake(clip, text, lang, engine) : match >= 0.92 && !this.slow(text, durationMs, lang, engine)) break;
      } catch (e) {
        lastErr = e as Error;
        await new Promise((res) => setTimeout(res, 700 * attempt));
      }
    }
    if (!best) throw lastErr ?? new Error('TTS failed');
    if (best.heardOk === false || (!this.asrModel && (best.match ?? 0) < 0.92)) {
      this.mismatches.push({ text, transcript: best.heard ?? best.transcript ?? '', match: best.heardMatch ?? best.match ?? 0 });
    }
    if (this.slow(text, best.durationMs, lang, engine)) this.slowLines.push(text);
    // Keep the chosen attempt as the clip; drop the others.
    renameSync(best.wav!, `${base}.wav`);
    for (let n = 0; n <= Tts.MAX_TAKES; n++) for (const ext of ['pcm', 'src.wav', 'wav']) rmSync(`${base}.try${n}.${ext}`, { force: true });
    return save({ ...best, wav: `${base}.wav` }, { takes });
  }

  /** Synthesize many lines with limited parallelism (prefetch before recording). */
  async prefetch(lines: Array<{ text: string; lang: Lang; engine?: LocalEngine; reference?: string }>, parallel = this.provider === 'local' ? 2 : 4) {
    const seen = new Set<string>();
    const todo = lines.filter((l) => {
      if (this.cached(l.text, l.lang, l.engine, l.reference)) return false;
      const k = this.key(l.text, l.lang, l.engine, l.reference);
      return !seen.has(k) && seen.add(k);
    });
    let i = 0;
    const worker = async () => {
      while (i < todo.length) {
        const l = todo[i++];
        await this.synthesize(l.text, l.lang, l.engine, l.reference);
      }
    };
    await Promise.all(Array.from({ length: Math.min(parallel, todo.length) }, worker));
    return todo.length;
  }
}
