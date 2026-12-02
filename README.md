# storyreel

Your coding agent implemented a story. Now it shows you that it works: a narrated, human-paced video with one chapter per acceptance criterion, ready to attach to the ticket.

The agent writes a short storyboard, checks it with a fast dry run, and records in one go. The result is a 1080p mp4 of the real app with a visible cursor, marks on what changed, captions, and a voice in the story's language.

It's a **skill for coding agents** plus a small toolkit. Plain Node and ffmpeg, no npm install, and a local voice if you want one.

storyreel is based on [otto](https://github.com/wonna-fi/otto) by Wonna Oy. It keeps otto's folder, as `src/otto/`, and its `OTTO_` settings, so changes made there still merge. With `git config merge.directoryRenames true`, a file otto adds follows its folder here.

> [!WARNING]
> **Status: alpha.** So far it has been used on small demo apps, not yet on a production app. See [Limitations](#limitations).

## What makes it different

Plenty of tools turn a browser script into a polished product video. This one makes evidence for reviewers, QA and product owners who haven't seen the code, and it checks itself:

- **Follows the acceptance criteria.** One chapter each. Review reports a criterion with no chapter or no on-screen verification.
- **Checks that the change was shown.** The diff gives a list of changed UI, and review fails if an element on it is never annotated.
- **Checks what the voice said.** Every line is transcribed by a separate model and compared with the script. A voice model can misread a number, or use the wrong case in a language like Finnish. Bad takes are redone.
- **Stops instead of filming a broken state.** A failed `verify` fails the run, and a click on something covered by a spinner fails too.
- **Keeps notes on screen long enough to read,** and review fails the video if one leaves too soon.
- **Shows what screen capture can't see:** native select popups and `confirm` dialogs get look-alike stand-ins that use the real values.
- **Handles what older apps do:** full page reloads, native `<select>` popups and `confirm` dialogs, browser sign-in prompts, forms that load late.

Want something else?
- **Product marketing videos:** [Argo](https://github.com/shreyaskarnik/argo) has zooms, transitions, free local voices and more.
- **Building blocks for your own tool:** [Playwright's screencast API](https://playwright.dev/docs/api/class-screencast).
- **Terminal demos:** [VHS](https://github.com/charmbracelet/vhs).

## Try it

You need Node 26 LTS or newer, ffmpeg and Chrome. The example is a small task list with one story.

```bash
# 1. Start Chrome and the example app (on macOS, use Chrome's full path, see porting.md)
[ -e "$HOME/.cache/otto-chrome/Default/Preferences" ] || (mkdir -p "$HOME/.cache/otto-chrome/Default" && \
  echo '{"profile":{"password_manager_leak_detection":false}}' > "$HOME/.cache/otto-chrome/Default/Preferences")
google-chrome --headless=new --remote-debugging-port=9333 --user-data-dir="$HOME/.cache/otto-chrome" --window-size=1600,1000 about:blank &
node src/examples/tasks-app/server.ts &

# 2. Is everything ready?
node src/otto/scripts/preflight.ts --app http://localhost:3200

# 3. Check the storyboard, then record it
node src/otto/scripts/record.ts src/examples/tasks-app/storyboard.ts --dry
node src/otto/scripts/record.ts src/examples/tasks-app/storyboard.ts
```

The first command of step 1 turns off Chrome's check for breached passwords in the new profile. Its warning would open over the page after a sign-in with a password like the example's, and keep clicks from the page ([porting.md](src/otto/references/porting.md), Starting Chrome).

The video lands in `src/examples/tasks-app/video.mp4`. For a voice on your own machine, install the local one with `pipx install supertonic`: Finnish and English, nothing sent anywhere. For OpenAI's voices put `OPENAI_API_KEY=...` in `src/otto/.env.local`, or configure Azure ([porting.md](src/otto/references/porting.md)). Without a voice the video is silent, with estimated timing.

A storyboard looks like this:

```ts
export default storyboard({
  story: { key: 'TASK-7', title: 'Give tasks a priority', acceptance: [{ id: 'AC1', text: 'A new task can be given a priority.' }] /* … */ },
  setup: async (ui) => { await login(ui); await ui.goto('/'); },     // fast, off camera
  scenes: async (demo) => {
    await demo.titleCard({ say: 'Tasks now have a priority.' });
    await demo.chapter('AC1');
    demo.say('The form for a new task has a new field, Priority.');
    await demo.annotate('#priority', { title: 'Priority', text: 'Low, Normal or High.' });
    await demo.select('#priority', 'High');
    await demo.click('[data-testid=add-task]');
    await demo.verify('[data-testid=priority]', 'Saved with priority High', { contains: 'High' });
    await demo.outroCard({ say: 'All criteria are covered.' });
  },
});
```

## Using it on your app

1. Copy `src/otto/` to where your agent finds skills (for example `.claude/skills/` or `.github/skills/`).
2. Make a UI skill for your app, so the agent knows how to sign in and move around: [references/ui-skill.md](src/otto/references/ui-skill.md), with a template in `src/otto/templates/`.
3. Ask your agent for a video of the story. [SKILL.md](src/otto/SKILL.md) tells it how.

More: [storyboard API](src/otto/references/storyboard-api.md) · [writing narration](src/otto/references/writing.md) · [porting and configuration](src/otto/references/porting.md) · [troubleshooting](src/otto/references/troubleshooting.md).

## Limitations

- **Unproven on large apps.** So far it has run on small demo apps and one company website, on Linux and macOS with headless Chrome.
- **Chromium only, and no Playwright.** It speaks CDP directly, so it can't reuse Playwright tests, locators or saved logins.
- **No iframes or shadow DOM** in its selectors.
- **The best voices are paid.** The local voice (Supertonic 3) is free and private but plainer; OpenAI, or Azure OpenAI (supported, not yet tested against a live deployment), sound better and get the text of your narration. VoxCPM2, local too, can speak a language in Supertonic's place ([porting.md](src/otto/references/porting.md)). Every voice is AI-generated. The listening check needs OpenAI or Azure.
- **A person or a critic still has to watch.** An agent that writes its own demo can script around a defect. [critic.md](src/otto/references/critic.md) proposes an independent review of script and video, but that isn't built in yet.
- **Sign-in:** NTLM has been tested against a stand-in server that does the handshake, but not a real one. The Entra template has been tested for its logic only, against a stand-in page.
- **A known Chrome oddity:** very rarely, a new tab gets no mouse input. The cause is unknown. The toolkit detects it and opens another tab.
- **Input is real, but some browser UI isn't:** native date pickers don't show in recordings, and there is no file upload yet.

No support is promised, but issues and pull requests are welcome.

## Tests

```bash
node --test --test-concurrency=1 'src/otto/tests/*.test.ts' 'src/otto/scripts/lib/*.test.ts'
```

They start their own headless Chrome and need no API keys. On GitHub they also run every Monday, against the newest Chrome and ffmpeg, and the same run checks the types with TypeScript, which Node itself doesn't ([test.yml](.github/workflows/test.yml)).

## License

otto as Wonna Oy published it, and the changes offered back to it in [wonna-fi/otto pull request 2](https://github.com/wonna-fi/otto/pull/2), up to commit 14dc123, are under the MIT License: see [LICENSE-MIT](LICENSE-MIT), whose notice every copy keeps.

Changes made after that commit are under the GNU Affero General Public License, version 3 or later, for code ([LICENSE](LICENSE)), and under Creative Commons Attribution-ShareAlike 4.0 International for documentation ([LICENSE-PROSE](LICENSE-PROSE)). storyreel as a whole is therefore under AGPL-3.0-or-later.

The `src/otto/` folder is copied into projects on its own, so it carries the same three texts: [src/otto/LICENSE](src/otto/LICENSE), [src/otto/LICENSE-MIT](src/otto/LICENSE-MIT) and [src/otto/LICENSE-PROSE](src/otto/LICENSE-PROSE).

The bundled Archivo SemiCondensed font is under the SIL Open Font License ([OFL.txt](OFL.txt)).
