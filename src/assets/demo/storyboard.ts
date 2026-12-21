// The README's video: the example story, narrated to say what storyreel does.
// node src/otto/scripts/record.ts src/assets/demo/storyboard.ts
import { storyboard } from '../../otto/scripts/lib/storyboard.ts';
import example from '../../examples/tasks-app/storyboard.ts';
import { rowOf, uniqueTitle } from '../../examples/tasks-app/ui-skill/scripts/tasks.ts';

const urgent = uniqueTitle('Call the landlord');
const spare = uniqueTitle('Tidy the storeroom');

export default storyboard({
  ...example,

  scenes: async (demo) => {
    await demo.titleCard({ say: 'storyreel made this video. A coding agent built story {TASK-7|task 7} in a small example app, and now it shows that the story works.' });

    await demo.chapter('AC1');
    demo.say('Each acceptance criterion gets a chapter of its own, and the banner at the top keeps it in view.');
    demo.say('storyreel marks what the change added, here a new field.');
    await demo.annotate('#priority', { title: 'Priority', text: 'Low, Normal or High. Normal unless you choose otherwise.', spotlight: true });
    demo.say('It uses the app the way a person would, with a cursor you can follow.');
    await demo.fill('#title', urgent);
    await demo.select('#priority', 'High');
    await demo.click('[data-testid=add-task]');
    demo.say('Then it checks the result on screen. A failed check stops the recording instead of filming a broken app.');
    await demo.verify(`${rowOf(urgent)} [data-testid=priority]`, 'Saved with priority High', { contains: 'High' });

    await demo.chapter('AC2');
    demo.say('A check can also read the page. Here it makes sure the new task is among the urgent ones at the top.');
    const order = await demo.eval((t: string) => {
      const rows = [...document.querySelectorAll('[data-testid=tasks] tbody tr')] as HTMLElement[];
      const priorities = rows.map((r) => r.querySelector('[data-testid=priority]')!.textContent);
      return { first: priorities[0], lastHigh: priorities.lastIndexOf('High'), mine: rows.findIndex((r) => r.dataset.title === t) };
    }, urgent);
    if (order.first !== 'High') throw new Error(`The first row should have priority High, it has ${order.first}`);
    if (order.mine > order.lastHigh) throw new Error('The new task should be among the High priority tasks');
    await demo.verify(rowOf(urgent), 'Urgent tasks come first');

    await demo.chapter('AC3');
    await demo.offCamera(async (ui) => {
      await ui.fill('#title', spare);
      await ui.click('[data-testid=add-task]');
      await ui.waitFor(rowOf(spare));
    });
    demo.say('A screen capture misses the browser\'s own dialogs, so storyreel draws a look-alike with the real text.');
    await demo.annotate(`${rowOf(spare)} [data-testid=delete]`, { badge: 'CHANGED', title: 'Delete', text: 'Asks for confirmation.', previously: 'Deleted right away.' });
    await demo.click(`${rowOf(spare)} [data-testid=delete]`);
    await demo.waitFor(rowOf(spare), { hidden: true });
    await demo.verify('[data-testid=tasks]', 'Gone after confirming');

    // One line in each voice. The clones' reference clips are this machine's TTS_VOICE_EN and TTS_VOICE_FI.
    await demo.say('It narrates in English or Finnish, with voices that run on your machine, and even in your own voice.', { wait: true });
    const line = {
      en: 'Every acceptance criterion gets its own chapter and a check you can see on screen.',
      fi: 'Jokainen hyväksymiskriteeri saa oman lukunsa ja ruudulla näkyvän tarkistuksen.',
    };
    const voices = [
      ['Supertonic, English voice F1', { lang: 'en', engine: 'supertonic' }],
      ['Supertonic, Finnish voice M1', { lang: 'fi', engine: 'supertonic' }],
      ['VoxCPM2, English, cloned from the maintainer\'s voice', { lang: 'en', engine: 'voxcpm' }],
      ['VoxCPM2, Finnish, cloned from the maintainer\'s voice', { lang: 'fi', engine: 'voxcpm' }],
    ] as const;
    for (const [i, [name, voice]] of voices.entries()) {
      await demo.chapter(`Voice ${i + 1}`, name, { announce: false });
      await demo.say(line, { voice, wait: true });
    }

    await demo.outroCard({ say: 'The summary ticks each criterion that had a check. Ask your coding agent for a video of your own story.' });
  },
});
