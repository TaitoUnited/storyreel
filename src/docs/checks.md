# What storyreel checks

Plenty of tools turn a browser script into a polished product video. storyreel makes evidence for reviewers, QA and product owners who haven't seen the code, and it checks itself:

- **Tells the change in chapters.** One per change, numbered, with its title on screen and in the video's chapter list. The summary card lists them and ticks each one that had an on-screen check.
- **Checks that the change was shown.** The diff gives a list of changed UI, and review fails if an element on it is never annotated.
- **Checks what the voice said.** Every line is transcribed by a separate model and compared with the script. A voice model can misread a number, or use the wrong case in a language like Finnish. Bad takes are redone. It runs at OpenAI, or with Whisper on your own machine ([porting.md](../otto/references/porting.md), Listening check).
- **Stops instead of filming a broken state.** A failed `verify` fails the run, and a click on something covered by a spinner fails too.
- **Keeps notes on screen long enough to read,** and review fails the video if one leaves too soon.
- **Shows what screen capture can't see:** native select popups and `confirm` dialogs get look-alike stand-ins that use the real values.
- **Handles what older apps do:** full page reloads, native `<select>` popups and `confirm` dialogs, browser sign-in prompts, forms that load late.

## Other tools

- **Product marketing videos:** [Argo](https://github.com/shreyaskarnik/argo) has zooms, transitions, free local voices and more.
- **Building blocks for your own tool:** [Playwright's screencast API](https://playwright.dev/docs/api/class-screencast).
- **Terminal demos:** [VHS](https://github.com/charmbracelet/vhs).
