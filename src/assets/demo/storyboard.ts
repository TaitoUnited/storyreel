// The README's video: the example story, told in four voices.
// node src/otto/scripts/record.ts src/assets/demo/storyboard.ts
import { storyboard } from '../../otto/scripts/lib/storyboard.ts';
import example from '../../examples/tasks-app/storyboard.ts';
import { addTask, rowOf, uniqueTitle } from '../../examples/tasks-app/ui-skill/scripts/tasks.ts';

const urgent = uniqueTitle('Call the landlord');
const spare = uniqueTitle('Tidy the storeroom');

// The clones' reference clips are this machine's TTS_VOICE_FI and TTS_VOICE_EN. The Finnish voice is one VoxCPM2
// made in its own voice: without a clip to copy, VoxCPM2 would pick another voice on every take.
const english = { lang: 'en', engine: 'supertonic' } as const;
const finnish = { lang: 'fi', engine: 'voxcpm', reference: 'finnish-voice.wav' } as const;
const ownFinnish = { lang: 'fi', engine: 'voxcpm' } as const;
const ownEnglish = { lang: 'en', engine: 'voxcpm' } as const;

export default storyboard({
  ...example,

  // The task to delete and the new task's title are in place before the camera runs.
  setup: async (ui) => {
    await example.setup?.(ui);
    await addTask(ui, { title: spare });
    await ui.fill('#title', urgent);
  },

  scenes: async (demo) => {
    await demo.titleCard({ say: 'storyreel made this video of a small change, in four voices.', voice: english });

    await demo.chapter('English voice', { announce: false });
    demo.say('This is the English voice. New tasks get a priority, a new field in the form.', { voice: english });
    await demo.annotate('#priority', { title: 'Priority', text: 'Low, Normal or High.', spotlight: true });
    await demo.select('#priority', 'High');
    await demo.click('[data-testid=add-task]');
    await demo.verify(`${rowOf(urgent)} [data-testid=priority]`, 'Saved with priority High', { contains: 'High' });

    await demo.chapter('Finnish voice', { announce: false });
    demo.say('Tämä on suomenkielinen ääni. Kiireellinen tehtävä nousi listan kärkeen.', { voice: finnish });
    const order = await demo.eval((t: string) => {
      const rows = [...document.querySelectorAll('[data-testid=tasks] tbody tr')] as HTMLElement[];
      const priorities = rows.map((r) => r.querySelector('[data-testid=priority]')!.textContent);
      return { first: priorities[0], lastHigh: priorities.lastIndexOf('High'), mine: rows.findIndex((r) => r.dataset.title === t) };
    }, urgent);
    if (order.first !== 'High') throw new Error(`The first row should have priority High, it has ${order.first}`);
    if (order.mine > order.lastHigh) throw new Error('The new task should be among the High priority tasks');
    await demo.verify(rowOf(urgent), 'Urgent tasks come first');

    await demo.chapter('Your own voice, in Finnish', { announce: false });
    demo.say('Tämä taas on oma ääneni, kloonattu äänitteestä. Poisto kysyy nyt ensin vahvistusta. Jos perun, tehtävä säilyy.', { voice: ownFinnish });
    await demo.annotate(`${rowOf(spare)} [data-testid=delete]`, { badge: 'CHANGED', title: 'Delete', text: 'Asks for confirmation.', previously: 'Deleted right away.', hold: 3200 });
    await demo.click(`${rowOf(spare)} [data-testid=delete]`, { dialog: { accept: false } });
    await demo.verify(rowOf(spare), 'Still here after Cancel');

    await demo.chapter('Your own voice, in English', { announce: false });
    demo.say('And this is the same voice in English. After confirming, the task is gone.', { voice: ownEnglish });
    await demo.click(`${rowOf(spare)} [data-testid=delete]`);
    await demo.waitFor(rowOf(spare), { hidden: true });
    await demo.verify('[data-testid=tasks]', 'Gone after confirming');

    await demo.outroCard({ say: 'Ask your coding agent for a video of your own change.', voice: ownEnglish });
  },
});
