// Run with "npm test". Node reads the TypeScript file directly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
// The schedule reads other files of the app by name alone, as the app's own build allows: here the ending is filled in.
registerHooks({
  resolve(spec, ctx, next) {
    try {
      return next(spec, ctx);
    } catch (e) {
      if (spec.startsWith('.') && !/\.\w+$/.test(spec)) return next(`${spec}.ts`, ctx);
      throw e;
    }
  },
});
const { buildSchedule, clashWords, overlapsOf } = await import('./schedule.ts');

let n = 0;
const plan = (over = {}) => ({ id: ++n, title: 'Practice', date: '2026-12-19', start_time: '10:00', location: '', is_game: false, game: {}, items: [], event_uid: '', ...over });
const event = (over = {}) => ({ id: ++n, uid: `u${n}`, kind: 'practice', title: 'Practice', full_title: 'Practice', date: '2026-12-19', start_time: '10:00', end_time: '', location: '', ...over });
const shown = (plans, events) => buildSchedule(plans, events).map((e) => e.title).sort();

test('two things that start together are both on the schedule', () => {
  assert.deepEqual(shown([plan({ is_game: true, title: 'vs. Lakeside' }), plan({ is_game: true, title: 'vs. Riverside' })], []), ['vs. Lakeside', 'vs. Riverside'], 'two games with no plan yet');
  assert.deepEqual(shown([plan({ title: 'Group A' }), plan({ title: 'Group B' })], []), ['Group A', 'Group B'], 'two empty practices with names of their own');
  assert.deepEqual(shown([], [event({ title: 'Team photos', kind: 'other' }), event({ title: 'Practice' })]), ['Practice', 'Team photos'], 'two calendar events');
  assert.deepEqual(shown([plan({ title: 'Shooting clinic', items: [{ kind: 'item' }] })], [event({ title: 'Team photos', kind: 'other' })]), ['Shooting clinic', 'Team photos'], 'a plan and a calendar event of another kind');
  assert.deepEqual(shown([plan({ title: 'Shooting clinic' })], [event({ title: 'U12 Practice', full_title: 'U12 Practice' })]), ['Shooting clinic', 'U12 Practice'], 'a named plan and a calendar practice');
});

test('a practice moved to another day leaves the calendar its own', () => {
  const ev = event({ title: 'U12 Practice', full_title: 'U12 Practice' });
  const p = plan({ event_uid: ev.uid, title: 'Tuesday work' });
  const days = (plans, events) => buildSchedule(plans, events).map((e) => `${e.date.slice(8)} ${e.title}`);
  assert.deepEqual(days([{ ...p, date: '2026-12-18' }], [ev]), ['18 Tuesday work', '19 U12 Practice'], 'moved here');
  assert.deepEqual(days([p], [ev]), ['19 Tuesday work'], 'and moved back');
  const moved = { ...ev, calendar_now: { title: 'U12 Practice', date: '2026-12-20', start_time: '10:00', location: '' } };
  assert.deepEqual(days([p], [moved]), ['19 Tuesday work'], 'moved on the calendar, and not here yet');
  assert.deepEqual(days([{ ...p, date: '2026-12-20' }], [moved]), ['20 Tuesday work'], 'moved on the calendar, then here');
  const game = event({ kind: 'game', title: 'vs. Lakeside' });
  assert.deepEqual(days([plan({ is_game: true, title: 'vs. Lakeside', event_uid: game.uid, date: '2026-12-18' })], [game]), ['18 vs. Lakeside', '19 vs. Lakeside'], 'a game moved here');
  assert.deepEqual(days([{ ...p, is_game: true, title: 'Game', date: '2027-01-09', start_time: '' }], [ev]), ['19 U12 Practice', '09 Game'], 'turned into a game and moved');
  const league = event({ uid: 'league-4' });
  assert.deepEqual(days([plan({ event_uid: 'league-4', date: '2026-12-18' })], [league]), ['18 Practice'], 'one set by the organization keeps its plan');
});

test('only a plan made for a calendar event is shown as one with it', () => {
  const ev = event({ title: 'U12 Practice', full_title: 'U12 Practice' });
  assert.deepEqual(shown([plan({ event_uid: ev.uid, title: 'Tuesday work' })], [ev]), ['Tuesday work'], 'the plan made for it');
  assert.deepEqual(shown([plan()], [ev]), ['Practice', 'U12 Practice'], 'an unnamed plan of the same day and time');
  assert.deepEqual(shown([plan({ title: 'U12 Practice' })], [ev]), ['U12 Practice', 'U12 Practice'], 'one of the same name');
  assert.deepEqual(shown([plan(), plan()], []), ['Practice', 'Practice'], 'two empty ones alike');
});

test('things at the same time are pointed out', () => {
  const at = (start_time, mins, over = {}) => plan({ start_time, items: mins ? [{ kind: 'item', duration_min: mins }] : [], ...over });
  const clash = (plans, events = []) => {
    const list = buildSchedule(plans, events);
    return [...overlapsOf(list)].map(([k, os]) => [list.find((e) => e.key === k).time, os.map((o) => o.time).join()].join('/')).sort();
  };
  assert.deepEqual(clash([at('10:00', 60), at('10:30', 30)]), ['10:00/10:30', '10:30/10:00'], 'one starts during the other');
  assert.deepEqual(clash([at('10:00', 60), at('11:00', 60)]), [], 'one straight after the other');
  assert.deepEqual(clash([at('10:00'), at('10:00')]), ['10:00/10:00', '10:00/10:00'], 'the same start, with no end known');
  assert.deepEqual(clash([at('10:00', 60), at('10:00', 60, { date: '2026-12-20' })]), [], 'on different days');
  assert.deepEqual(clash([at('10:00', 60), at('', 60)]), [], 'one that is all day');
  assert.deepEqual(clash([at('11:00')], [event({ end_time: '11:30' })]), ['10:00/11:00', '11:00/10:00'], 'a calendar event says when it ends');
  const ev = event({ end_time: '11:30' });
  assert.deepEqual(clash([at('10:00', 60, { event_uid: ev.uid })], [ev]), [], 'never a plan and its own event');
  assert.deepEqual(clash([at('10:00', 60)], [event({ gone: true })]), [], 'nor one the calendar dropped');
  // As GameChanger has them: every game is put down as an hour long.
  const game = (start_time, end_time) => event({ kind: 'game', title: 'vs. ' + start_time, start_time, end_time });
  assert.deepEqual(clash([], [game('15:40', '16:40'), game('16:30', '17:30')]), [], 'two games one after the other');
  assert.deepEqual(clash([], [game('18:10', '19:10'), game('18:10', '19:10')]), ['18:10/18:10', '18:10/18:10'], 'two games at one time');
  const list = buildSchedule([at('17:30', 90), at('17:30', 60, { title: 'Shooting' })], [game('18:00', '19:00')]);
  const found = overlapsOf(list);
  const words = (title) => clashWords(list.find((e) => e.title === title), found.get(list.find((e) => e.title === title).key));
  assert.equal(words('Practice'), 'Same time as Shooting (5:30). Overlaps vs. 18:00 (6:00)');
  assert.equal(words('vs. 18:00'), 'Overlaps Practice (5:30 - 7:00), Shooting (5:30 - 6:30)');
});
