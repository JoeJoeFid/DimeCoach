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
const { buildSchedule, withoutDuplicateBlanks } = await import('./schedule.ts');

let n = 0;
const plan = (over = {}) => ({ id: ++n, title: 'Practice', date: '2026-12-19', start_time: '10:00', location: '', is_game: false, game: {}, items: [], event_uid: '', ...over });
const event = (over = {}) => ({ id: ++n, uid: `u${n}`, kind: 'practice', title: 'Practice', full_title: 'Practice', date: '2026-12-19', start_time: '10:00', end_time: '', location: '', ...over });
const shown = (plans, events) => withoutDuplicateBlanks(buildSchedule(plans, events)).map((e) => e.title).sort();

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
  assert.deepEqual(days([plan({ is_game: true, title: 'vs. Lakeside', event_uid: game.uid, date: '2026-12-18' })], [game]), ['18 vs. Lakeside'], 'a game is the same game on another day');
  const league = event({ uid: 'league-4' });
  assert.deepEqual(days([plan({ event_uid: 'league-4', date: '2026-12-18' })], [league]), ['18 Practice'], 'one set by the organization keeps its plan');
});

test('one practice still shows once', () => {
  assert.deepEqual(shown([plan(), plan()], []), ['Practice'], 'two empty copies of the same thing');
  const ev = event({ title: 'U12 Practice', full_title: 'U12 Practice' });
  assert.deepEqual(shown([plan({ event_uid: ev.uid, title: 'Tuesday work' })], [ev]), ['Tuesday work'], 'a calendar event and the plan made for it');
  assert.deepEqual(shown([plan()], [event({ title: 'U12 Practice', full_title: 'U12 Practice' })]), ['Practice'], 'a calendar practice and an unnamed plan of that day');
});
