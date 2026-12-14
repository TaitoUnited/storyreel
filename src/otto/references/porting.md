# Porting to another app or environment

## What the toolkit needs

- Node 26 LTS or newer (built-in WebSocket and TypeScript type stripping) and `ffmpeg` on PATH. Tested on Node 26 with ffmpeg 8 (Ubuntu) and 9 (Homebrew).
- A Chrome with remote debugging the toolkit can reach (`--port`, default 9333).
- For narration: the local voice, or a realtime TTS endpoint (below).
- A UI skill for the app (`references/ui-skill.md`).

Run `node $OTTO/scripts/preflight.ts --app <url>` first. It checks all of this and gives the fix for each problem.

## CDP layer

`scripts/lib/cdp.ts` is the only transport. Everything else calls `send(method, params, sessionId)` and `on(event, handler)`. To reuse an existing helper such as your own CDP wrapper, either:
- point `connectBrowser()` at the same port (simplest; both clients can talk to one Chrome), or
- implement the `Cdp` interface on top of that helper and pass it to `PageSession.open()`.

The recorder always opens its own tab (`Target.createTarget`) with a fixed viewport, so the user's tabs are untouched.

## Starting Chrome

Run Chrome on the same machine as the toolkit, headless (inside WSL too, if that is where the toolkit runs).

```bash
google-chrome --headless=new --remote-debugging-port=9333 --user-data-dir="$HOME/.cache/otto-chrome" \
  --window-size=1600,1000 --no-first-run --no-default-browser-check \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling \
  --force-color-profile=srgb --disable-dev-shm-usage about:blank &
```

On macOS, start the same Chrome with its full path in place of `google-chrome`:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new \
  --remote-debugging-port=9333 --user-data-dir="$HOME/.cache/otto-chrome" \
  --window-size=1600,1000 about:blank &
```

The other flags that Playwright uses for its Chrome (`--allow-pre-commit-input`, PaintHolding off, `--disable-field-trial-config`) made no difference to click delivery in 1,200 timed clicks, so they aren't needed.

Things that can differ from a normal desktop browser:
- **Sign-in:** headless Chrome has no desktop sign-in to fall back on, so NTLM needs `OTTO_HTTP_USER` and `OTTO_HTTP_PASSWORD` (`references/ui-skill.md`).
- **Company firewalls that inspect TLS:** Chrome and Node each need the company root certificate. Chrome: `certutil -d sql:$HOME/.pki/nssdb -A -t "C,," -n company-root -i company-root.crt` (package `libnss3-tools`), then restart it. Node: `export NODE_EXTRA_CA_CERTS=/path/to/company-root.pem` before running it; setting it in `.env.local` is too late.
- **WSL networking:** in WSL's default NAT mode some hosts may not be reachable; `networkingMode=mirrored` in `.wslconfig` can help.
- **Fonts:** if the app asks for a font this machine lacks (Segoe UI on Linux, for instance), it looks different in the video than for its users. Install it or a close match. The overlay's own fonts are bundled.
- **User agent:** headless Chrome calls itself `HeadlessChrome`. If a sign-in page or gateway refuses that, add `--user-agent="…"` with a normal browser's value.
- **Password warning:** after a sign-in with a password that Google's breach check knows, as test passwords such as `demo123` are, Chrome opens a warning over the page. It is not part of the page, so no step can close it, and while it is open clicks don't reach the page and Chrome cancels the page's `confirm` (`references/troubleshooting.md`). It comes only when Google's check answers, so the same run can pass one time and fail the next. `--enable-automation` doesn't keep it away. Turn the check off in the profile before Chrome's first start with it:

  ```bash
  mkdir -p "$HOME/.cache/otto-chrome/Default" && \
    echo '{"profile":{"password_manager_leak_detection":false}}' \
    > "$HOME/.cache/otto-chrome/Default/Preferences"
  ```

  In a profile Chrome has already used, stop Chrome and set the same key in the file it wrote:

  ```bash
  jq '.profile.password_manager_leak_detection = false' \
    "$HOME/.cache/otto-chrome/Default/Preferences" > /tmp/otto-preferences && \
    mv /tmp/otto-preferences "$HOME/.cache/otto-chrome/Default/Preferences"
  ```

A headed Chrome, or one on another machine, can work through the port too, as long as its window stays on screen: the screencast only gets frames while the tab paints.

| Setting | |
|---|---|
| `CDP_PORT` | Chrome's remote debugging port for `record.ts`, `preflight.ts` and the other scripts (default `9333`; `--port` overrides it). |
| `APP_URL` | The app's address when a storyboard sets no `baseUrl` (default `http://localhost:3000`). |
| `OTTO_CACHE_DIR` | Where narration clips are cached (default `.cache/` in the skill folder). |
| `CHROME_BIN` | The Chrome binary the tests start, and the one preflight's fix names (default `google-chrome`). |

`.env.local` is read from the skill folder, then from the current directory. Voice service keys (`OPENAI_*`) count only from the skill folder's file or the environment, so a project's own key for its app is never used for narration; preflight names any it left out.

## Flow scripts

Storyboards reuse the UI skill's flows by passing `demo` as the driver. `references/ui-skill.md` explains how to write them, how to reuse scripts you already have, and how to sign in.

## Browser sign-in prompts

| Env | Meaning |
|---|---|
| `OTTO_HTTP_USER`, `OTTO_HTTP_PASSWORD` | Answers for HTTP sign-in prompts (NTLM, Basic). For NTLM usually `DOMAIN\user`. Without them the prompts aren't answered. |
| `OTTO_HTTP_ORIGINS` | Other addresses that may get the credentials, comma-separated. The app's own address always may; nothing else does, and proxies never do. |

## TTS (realtime)

Default model `gpt-realtime-2.1-mini` over the Realtime API (WebSocket). Each line is a one-off session told to speak the text verbatim; the model's audio transcript is compared with the text and retried on mismatch.

> [!WARNING]
> OpenAI shuts down `tts-1`, `tts-1-hd` and `gpt-4o-mini-tts`, the models of its `/audio/speech` endpoint, on 6 January 2027 ([OpenAI's deprecations page](https://developers.openai.com/api/docs/deprecations)). From that day `TTS_API=speech` with one of them fails at OpenAI. The replacement OpenAI names, `gpt-realtime-2.1-mini`, runs over the Realtime API only, which is the default here.

| Env | Meaning |
|---|---|
| `TTS_PROVIDER` | `openai`, `local` or `none` (auto: openai if `OPENAI_API_KEY`, else local if the `supertonic` command runs or a language is set to VoxCPM2). |
| `OPENAI_API_KEY`, `OPENAI_BASE_URL` | OpenAI. |
| `TTS_MODEL` | Model (default `gpt-realtime-2.1-mini`). `gpt-realtime-2.1` also works and needs no other change. Measured on four stories of a practice app, one take per line, at OpenAI's prices: about $0.12 per video against $0.03 for the mini. It speaks Finnish more slowly (about a quarter longer in one story), and it sometimes answers a line instead of reading it (2 of 49 lines in one run; 0 of 49 for the mini), which the checks are there to catch and costs a retake. |
| `TTS_SPEED`, `TTS_SPEED_EN`, `TTS_SPEED_FI` | Speaking rate. Defaults: English `1.0`, Finnish `0.92`; with the local voice English `1.05`, Finnish `1.0`. `TTS_SPEED` sets both; a per-language one wins. VoxCPM2 has no speed setting, so for its language these do nothing. |
| `TTS_VOICE`, `TTS_VOICE_FI`, `TTS_VOICE_EN` | Voice (defaults: Finnish `ash`, English `marin`; with the local voice Finnish `M1`, English `F1`, of `F1` to `F5` and `M1` to `M5`; with VoxCPM2 a wav file of the voice to speak in). The realtime voices are alloy, ash, ballad, cedar, coral, echo, marin, sage, shimmer and verse. Listen to them in Finnish before choosing: with some voices (cedar, alloy, ballad, shimmer) the transcriber writes numbers as digits, so the listening check cannot verify the case of Finnish numbers. |
| `TTS_INSTRUCTIONS_FI`, `TTS_INSTRUCTIONS_EN` | Override the narrator instructions. |
| `TTS_API=speech` | Use the `/audio/speech` endpoint instead (non-realtime TTS models). It has no default model, so `TTS_MODEL` must name the one the endpoint serves. |

### Local voice

With no cloud key set, storyreel narrates with [Supertonic 3](https://huggingface.co/Supertone/supertonic-3) on the machine itself, if its `supertonic` command is installed:

```bash
pipx install supertonic
```

The model, about 400 MB, downloads from Hugging Face on first use. It speaks 31 languages, Finnish and English among them, with ten preset voices, and makes a line in a few seconds on a laptop's processor, so nothing leaves the machine and nothing is billed. Its code is under the MIT License and its model under the BigScience Open RAIL-M License, which asks that machine-made speech is not passed off as a person's; storyreel's videos say that the voice is AI-generated.

| Env | Meaning |
|---|---|
| `OTTO_LOCAL_TTS` | Path of the `supertonic` command, when it isn't on PATH. |
| `TTS_MODEL` | `supertonic-3` (default). |
| `TTS_LOCAL_STEPS` | Quality steps per line (Supertonic's default `8`; more is slower). |

The listening check is off with the local voice unless `TTS_ASR` turns it on: `local` hears each clip with Whisper on this machine, `openai` sends it to OpenAI to be transcribed (Listening check, below).

#### VoxCPM2 for a language

[VoxCPM2](https://github.com/OpenBMB/VoxCPM) can speak a language in Supertonic's place: `TTS_LOCAL_ENGINE_FI=voxcpm` gives it Finnish and leaves English as it was. In a comparison by ear of Finnish samples it was picked over Supertonic's `M1`, whose pauses sounded artificial.

| Env | Meaning |
|---|---|
| `TTS_LOCAL_ENGINE`, `TTS_LOCAL_ENGINE_FI`, `TTS_LOCAL_ENGINE_EN` | `supertonic` (default) or `voxcpm`. `TTS_LOCAL_ENGINE` sets both languages; a per-language one wins. |
| `OTTO_VOXCPM_PYTHON` | The Python of an environment that has the `voxcpm` package, such as `/path/to/venv/bin/python`. Nothing is guessed: without it a run stops and says what to set. |
| `TTS_VOICE_FI`, `TTS_VOICE_EN`, `TTS_VOICE` | A wav file of the reference voice: every line is spoken in the voice of that clip. Any other value, such as Supertonic's `M1`, is no reference. |

`.env.local` takes a value as written: `~` and `$HOME` are not expanded there, so give full paths.

Install VoxCPM as its README says, into a Python environment of its own. storyreel starts one helper, `scripts/voxcpm-speak.py`, with that Python on the first line that needs the model, sends it one line at a time, and ends it when the run ends. The helper loads revision `7936080b` of `openbmb/VoxCPM2` from the Hugging Face cache, about 5 GB, and asks `huggingface_hub` to download it when it is not all there. Here the weights were in the cache already, so that download has not been run from storyreel.

**Set a reference voice.** Without one the model picks a voice for each line. Three Finnish lines made here with no reference and the same seed had median pitches of 94, 133 and 227 Hz. With a reference clip, the six lines of one video had 176 to 193 Hz, against 209 Hz for the clip itself. A video made without a reference gets a review warning that says so. The setup tested here uses a 16-second clip that the model made in its own voice. A clip of a person clones that person's voice, so use only a voice you may use.

What differs from Supertonic:

- **No speed setting.** VoxCPM2 reads at its own pace, and the review warns when `TTS_SPEED` is set for its language. With the reference clip its Finnish ran at 11 to 14 letters a second, about the pace of the cloud voices, so the same limit for a slow take applies. A slow take is made again with the next seed.
- **Time and memory.** Measured with voxcpm 2.0.3 on Python 3.15 and torch 2.15 (`mps`), on an Apple M5 with 24 GB of memory: the model loaded in 16 s and the six lines of a video, 33 s of speech, took 72 s to make, while the helper held 12 GB of memory, 14 GB at its peak. On the same machine while it was busy and swapping, loading took 31 s and ten lines, 41 s of speech, took 234 s. Make the lines before the recording, which the dry run's narration list does (SKILL.md, step 5): a line made during the recording is cut out of the video, but the wait is as long. The local listening check's Whisper holds another 5.7 GB beside it (Listening check, below).
- **Its own settings.** `TTS_MODEL` and `TTS_LOCAL_STEPS` are Supertonic's. The helper holds VoxCPM2's: 10 steps, guidance 2.0, no text normalisation, no denoiser.
- **Parentheses.** VoxCPM's own command line passes a voice description as text in parentheses before the line, so a narration line that starts with a parenthesis may be taken as one.

The `voxcpm` package's metadata names the Apache License 2.0. Read the model's own terms in its README and model card before using it.

### Listening check

A voice model's own transcript only echoes its input text, so it cannot tell when the audio said something else (a number in the wrong case, fifteen read as fifty). Each clip is therefore transcribed by a separate speech-to-text model and compared with the intended words: numbers exactly (words in the same case, or digits with the same value), other words with some tolerance. A mismatch is resynthesized (up to 3 attempts); one that persists fails the review. Pace is checked too: pauses inside a line are shortened to 0.4 s, and a take of six or more words that still runs clearly slower than the voice normally speaks is resynthesized the same way. The recording log names a line whose every take came out slow.

| Env | Meaning |
|---|---|
| `TTS_ASR` | Who listens: `openai`, `local` (Whisper on this machine, below) or `off`. Default: `openai` with OpenAI's voice, off with the local voice. |
| `TTS_ASR_MODEL` | Transcription model (default `gpt-transcribe`, with `local` `openai/whisper-large-v3`). |
| `TTS_ASR_PROMPT` | What the transcriber is told: `guided` (an example sentence), `short` (an instruction) or `none`. Default: `none` with `local`, else `short` for models with `4o` or `whisper` in the name, otherwise `guided`. If a guided prompt comes back as the transcript, the check switches to `short` by itself and says so. |

**Choosing the transcriber.** Of OpenAI's transcribers, use `gpt-transcribe` if you can. Measured on the same clips, five listens each:

| | `gpt-transcribe` | `gpt-4o-transcribe`, short prompt |
|---|---|---|
| Good clips that pass a listen | 100% (the clips were first approved by this model, which flatters it) | English 98%, Finnish with the ash voice 87% |
| A number in the wrong case gets through (Finnish) | 0 of 15 listens | 11 of 15 |
| A wrong amount, different words or a Finnicized label get through | 0 of 20 | 0 of 20 |

`gpt-4o-transcribe` works, with two costs. It often writes Finnish numbers as digits, and digits carry no case, so review warns about those lines and someone should listen to them. And it fails good lines now and then, which costs retakes. Don't use `TTS_ASR_PROMPT=guided` with it: on short clips it repeats the prompt or translates the line.

#### Whisper on this machine

`TTS_ASR=local` hears each clip with [Whisper large-v3](https://huggingface.co/openai/whisper-large-v3) on this machine, so no audio leaves it and no key is needed. It works with any voice. storyreel starts one helper, `scripts/whisper-listen.py`, with the first clip to hear, sends it one clip at a time, and ends it when the run ends, as it does VoxCPM2's.

| Env | Meaning |
|---|---|
| `OTTO_ASR_PYTHON` | The Python of an environment that has `torch` and `transformers`. Without it the one in `OTTO_VOXCPM_PYTHON` is used, since the `voxcpm` package brings both. |
| `TTS_ASR_MODEL` | A Whisper model on Hugging Face. Default `openai/whisper-large-v3`, at revision `06f233fe` and with only the files it loads. |

The helper loads the model from the Hugging Face cache and downloads it there when it is missing, 3.1 GB for the default, so the first line waits for that. Preflight says when the model is missing and gives the command that downloads it. Whisper runs on Apple's GPU (`mps`) or on CUDA where there is one, and on the processor otherwise, which preflight points out.

What differs from OpenAI's check, measured on 31 Finnish VoxCPM2 clips with a reference voice:

- **Every word counts.** A take is made again unless Whisper heard every word of the line, where OpenAI's transcribers may differ in a tenth of them. Whisper heard 23 of the clips word for word, so none of those would have been made again. In 6 it heard another word or ending, each of which fails the take: "sivulla" for "sivulle" twice, "sisältö" for "sisältöä", "laajemminkin" for "Laitteet-sivulle", "laitettiin" for "latasi sen" and "sivunkortit" for "sivun kortit". "sisältö" came in a line of 13 words, so a tenth's slack would have let it through. A line still heard differently after three takes gets a review warning to listen to it. A hyphen is not heard, so "Laitteet sivulle" counts as "Laitteet-sivulle".
- **Numbers come as digits.** Whisper wrote every number as digits, inflected ones too ("35 laatikkoon" for "kolmeenkymmeneenviiteen laatikkoon"), so their value is checked but not their case: the 2 clips said with a number in the wrong case passed. The review lists such lines to listen to, as it does for `gpt-4o-transcribe`. Neither the `short` nor the `guided` prompt got it to write "yksi" as a word, so Whisper is told nothing by default.
- **Time and memory.** On an Apple M5 with 24 GB, with transformers 5.25 and torch 2.15, while other work kept the machine busy (load average 8 to 37): the model loaded in 2.5 s and heard a clip in a median of 7.6 s (4.5 to 24 s), and the helper held 5.7 GB. Beside VoxCPM2 and that other work the machine ran out of memory and swapped: 11 lines took 31 minutes, a clip 39 s to hear and a take 92 s to make on average. `TTS_ASR_MODEL=openai/whisper-large-v3-turbo` heard the same 31 clips in a median of 1.7 s and held 2.6 GB, but it heard "latasi" as "latas" in 2 good clips, each a needless take.

Clips are cached in the skill folder's `.cache/tts/` by provider, model, voice, instructions and text, so re-recording only pays for changed lines. VoxCPM2's clips are cached by the helper script and the contents of the reference clip instead, so a clip of one local engine or voice is never used for another.

## Your own look

The overlay's colors and type are tokens. Set `OTTO_THEME` to a JSON file, or to the JSON itself, with any of these: `pen`, `penText` (small text in the pen color; keep 4.5:1 contrast on white), `penLarge`, `ink`, `ink2`, `ink3`, `hair`, `rule`, `ground` (behind the title and outro cards), `paper` and `paperEdge` (the notes' paper and the outline that keeps it apart from a white page), and `font` (a font installed on this machine).

```bash
OTTO_THEME='{"pen":"#6b3fa0","penText":"#5a338a","penLarge":"#633a95"}'
```

## Publishing

The toolkit never posts anything. Upload and comment with your tracker's CLI (see SKILL.md, step 8).
