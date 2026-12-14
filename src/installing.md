# Installing storyreel

storyreel is the folder `src/otto/`: the skill (`SKILL.md`), its scripts and references. Nothing in it needs an npm install.

## What goes where

- **The skill.** Copy `src/otto/` to where your agent finds skills, for example `.claude/skills/` or `.github/skills/`. The folder carries the three licence texts it is under, so a copy keeps them.
- **A UI skill for your app,** so the agent knows how to sign in and move around: [references/ui-skill.md](otto/references/ui-skill.md) explains it, with a template in `src/otto/templates/`.
- **Settings and keys** go in `.env.local` in the skill folder ([porting.md](otto/references/porting.md)). The skill's `.gitignore` keeps it out of git.
- **Spoken lines** are cached in the skill folder's `.cache/tts/`, so a new recording pays only for changed lines.
- **A local voice,** if you want one: `pipx install supertonic` adds the `supertonic` command. Whisper can check what it said, on the same machine ([porting.md](otto/references/porting.md), Listening check).
- **Each video** lands next to its storyboard: `video.mp4`, `poster.jpg`, captions and chapters, and the `review/` and `work/` folders.

Then ask your agent for a video of a story, such as "make a video of PROJ-101". [SKILL.md](otto/SKILL.md) tells it how.

## Removing it

Delete the skill folder, which takes its settings and cached lines with it, and the UI skill. `pipx uninstall supertonic` removes the local voice. A Chrome profile started as [try-it.md](docs/try-it.md) says is in `~/.cache/otto-chrome`.

More: [storyboard API](otto/references/storyboard-api.md), [writing narration](otto/references/writing.md), [porting and configuration](otto/references/porting.md), [troubleshooting](otto/references/troubleshooting.md).
