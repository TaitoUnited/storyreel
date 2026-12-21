<p align="center">
  <img src="src/assets/readme-banner.png" alt="storyreel: narrated demo videos of stories, one chapter per change, each ticked" width="100%">
</p>

Your coding agent built a story. With storyreel it shows you what changed: a narrated video of the
real app, one chapter per change, ready to attach to the ticket. This one is of the example app, in
four voices that run on your machine: English, Finnish, then a voice cloned from a recording in
both languages:

https://github.com/user-attachments/assets/95b58bc8-2abb-4b23-980b-69870e2cfc4f

The agent writes a short storyboard, tries it in a quick dry run and records in one go. storyreel
then checks its own video: a mark on every part the change touched, and every line the voice said
against the script. A failed on-screen check stops the recording, so it never films a broken app.

It's a skill for coding agents such as Claude Code. It needs Node 26, ffmpeg and Chrome, nothing to
npm install, and speaks English or Finnish with a local voice, OpenAI's, or your own voice through
VoxCPM2.

**Docs:** [try the example](src/docs/try-it.md), [install it](src/installing.md), [what it
checks](src/docs/checks.md), [limitations](src/docs/limitations.md), [storyboard
API](src/otto/references/storyboard-api.md).

Based on [otto](https://github.com/wonna-fi/otto) by Wonna Oy. otto and the changes offered back in
[wonna-fi/otto pull request 2](https://github.com/wonna-fi/otto/pull/2), up to commit 14dc123, are
MIT ([LICENSE-MIT](LICENSE-MIT)). Later changes are AGPL-3.0-or-later for code ([LICENSE](LICENSE))
and CC BY-SA 4.0 for docs ([LICENSE-PROSE](LICENSE-PROSE)), so storyreel as a whole is
AGPL-3.0-or-later. The bundled font is under the OFL ([OFL.txt](OFL.txt)).
