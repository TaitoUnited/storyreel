# Try the example

You need Node 26 LTS or newer, ffmpeg and Chrome. The example is a small task list with one story. Run these from the root of a clone:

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

The first command of step 1 turns off Chrome's check for breached passwords in the new profile. Its warning would open over the page after a sign-in with a password like the example's, and keep clicks from the page ([porting.md](../otto/references/porting.md), Starting Chrome).

The video lands in `src/examples/tasks-app/video.mp4`. For a voice on your own machine, install the local one with `pipx install supertonic`: Finnish and English, nothing sent anywhere. For OpenAI's voices put `OPENAI_API_KEY=...` in `src/otto/.env.local` ([porting.md](../otto/references/porting.md)). Without a voice the video is silent, with estimated timing.

The video in the README is the same story, narrated to say what storyreel does: [src/assets/demo/storyboard.ts](../assets/demo/storyboard.ts).

## A storyboard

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

The whole example is [src/examples/tasks-app/storyboard.ts](../examples/tasks-app/storyboard.ts), and every call is in the [storyboard API](../otto/references/storyboard-api.md).
