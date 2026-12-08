# storyreel

- Tests, from the repository root with Node 26: `node --test --test-concurrency=1 'src/otto/tests/*.test.ts' 'src/otto/scripts/lib/*.test.ts'`. They start their own headless Chrome and need no API keys. On GitHub they also run on every push and every Monday, against the newest Chrome and ffmpeg, and the same run checks the types with TypeScript, which Node itself doesn't (`.github/workflows/test.yml`).
- `src/otto/` keeps otto's folder name and its `OTTO_` settings, so changes from [wonna-fi/otto](https://github.com/wonna-fi/otto) still merge. With `git config merge.directoryRenames true`, a file otto adds follows its folder here.
- `src/assets/make-images.ts` draws the README banner and the link card GitHub shows for the repository, set in its settings under Social preview. It renders with the Chrome that `CHROME_BIN` names.
- The README's video is `src/assets/demo/storyboard.ts`, recorded with the example app running as `src/docs/try-it.md` says. A new take goes up through GitHub's README editor, whose upload gives the `user-attachments` address the README embeds. Record it again when what it shows changes.
