// Drills: building a reusable drill, then using drills to put a practice together.
let planId = 0;
export default {
  async before(t) {
    await t.open('/library');
    planId = await t.page.evaluate(async () => {
      const j = (m, u, b) => fetch(u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json());
      // A second take starts as the first did.
      for (const d of await j('GET', '/api/drills')) if (d.name === 'Closeout 2-on-2') await j('DELETE', `/api/drills/${d.id}`);
      const plans = await j('GET', '/api/plans?kind=practice').catch(() => []);
      for (const p of Array.isArray(plans) ? plans : []) if (p.title === 'Thursday practice') await j('DELETE', `/api/plans/${p.id}`);
      const day = new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10);
      const boot = await j('GET', '/api/bootstrap');
      return (await j('POST', '/api/plans', { team_id: boot.teams[0].id, kind: 'practice', title: 'Thursday practice', date: day, start_time: '17:30', location: 'Main gym' })).id;
    });
    await t.open('/library');
  },
  async run(t) {
    await t.card('Quick tour', 'Drills', 'Build a drill once. Use it in every practice.', 2800);
    await t.cardOff();
    await t.say('Your drill library: every drill you have built, in one place.', 2600);
    await t.say('Search, or pick a category, to find one fast.');
    await t.click('main button:has-text("Shooting") >> nth=0', 1500);
    await t.click('main button:has-text("All") >> nth=0', 500);

    await t.say('Make a new drill: give it a name and how long it runs.');
    await t.click('main .btn.primary:has-text("New drill")', 800);
    await t.type('.modal input.input >> nth=0', 'Closeout 2-on-2', 700);
    await t.say('Tag it with categories, so it is easy to find later.');
    await t.click('.modal .chip.toggle:has-text("Defense")', 900);
    await t.say('Add the notes and coaching points you want on the printed plan.');
    await t.type('.modal .rt-content', 'Sprint to close out, high hands. Play it live to a stop or a score.', 900);
    await t.say('Attach pictures, video, links, or a play from your playbook.');
    await t.ring('.modal button:has-text("Upload picture or video")', 1100);
    await t.ring('.modal select >> nth=0', 1300);
    await t.ring();
    await t.say('Save it, and it is in your library for good.');
    await t.click('.modal .btn.primary:has-text("Save drill")', 1800);
    await t.hidePointer();

    // The connective part: where drills go next.
    await t.card('Where drills go next', 'Build a practice in a minute', 'Drop your drills into a plan. Change anything that needs it.', 3000);
    await t.page.evaluate((id) => { history.pushState({}, '', `/plans/${id}`); dispatchEvent(new PopStateEvent('popstate')); }, planId);
    await t.wait(900);
    await t.page.evaluate(() => document.querySelector('.plan-palette')?.scrollIntoView({ block: 'start' }));
    await t.cardOff();
    await t.say('In a practice, your drills sit on the left. Click one to add it.');
    await t.click('.palette-tile.drill:has-text("Ball-handling warm-up")', 700);
    await t.click('.palette-tile.drill:has-text("Closeout 2-on-2")', 700);
    await t.click('.palette-tile.drill:has-text("Shell drill")', 700);
    await t.say('The clock fills itself in as you go.');
    await t.click('.palette-tile.drill:has-text("5-on-5 half court")', 1500);
    await t.say('Need a change? Edit the minutes or the notes right in the plan.');
    await t.click('main input[aria-label="Minutes"], main input[placeholder="Minutes"] >> nth=1', 300);
    await t.page.keyboard.press('Control+A');
    await t.page.keyboard.type('12', { delay: 120 });
    await t.page.keyboard.press('Tab');
    await t.wait(1900);
    await t.hidePointer();
    await t.say('');
    await t.card('Dime Coach', 'Build once. Plan fast.', 'Find this tour any time under the “i” beside Drills.', 2600);
  },
};
