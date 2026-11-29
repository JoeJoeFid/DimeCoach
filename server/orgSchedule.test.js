import test from 'node:test';
import assert from 'node:assert/strict';
import { coachClashes, openings, overlaps, settle } from './orgSchedule.js';

const rep = (team_id, home, away, source = 'typed', at = '2027-01-09T10:00') => ({ team_id, home, away, source, at });

test('with nothing said there is no score', () => {
  assert.deepEqual(settle(null, []), { state: '', home: null, away: null });
});

test('one team reporting is enough for a score', () => {
  const r = settle(null, [rep(1, 28, 24)]);
  assert.deepEqual([r.state, r.home, r.away], ['reported', 28, 24]);
});

test('two teams that agree give that score, and two that differ give none', () => {
  assert.equal(settle(null, [rep(1, 28, 24), rep(2, 28, 24)]).state, 'reported');
  const d = settle(null, [rep(1, 28, 24), rep(2, 27, 24)]);
  assert.deepEqual([d.state, d.home, d.away], ['disputed', null, null]);
  assert.equal(d.said.length, 2);
});

test('the director\'s score stands whatever the teams said', () => {
  const r = settle({ home: 30, away: 20 }, [rep(1, 28, 24), rep(2, 27, 24)]);
  assert.deepEqual([r.state, r.home, r.away], ['official', 30, 20]);
});

test('a team\'s scoring-pad final replaces what it typed, and is not replaced by typing after', () => {
  const r = settle(null, [rep(1, 28, 24, 'typed', 't1'), rep(1, 29, 24, 'pad', 't2'), rep(1, 31, 24, 'typed', 't3')]);
  assert.deepEqual([r.state, r.home], ['reported', 29]);
  // And a later typed score from the same team replaces an earlier typed one.
  assert.equal(settle(null, [rep(1, 28, 24, 'typed', 't1'), rep(1, 30, 24, 'typed', 't2')]).home, 30);
});

test('a pad score that disagrees with the other team is still a dispute', () => {
  assert.equal(settle(null, [rep(1, 29, 24, 'pad'), rep(2, 28, 24)]).state, 'disputed');
});

const game = (id, start, home, away, date = '2027-01-16', duration_min = 60) => ({ id, date, start_time: start, duration_min, home_team_id: home, away_team_id: away });

test('games overlap when their times run into each other on one day', () => {
  assert.equal(overlaps(game(1, '10:00', 1, 2), game(2, '10:30', 3, 4)), true);
  assert.equal(overlaps(game(1, '10:00', 1, 2), game(2, '11:00', 3, 4)), false);
  assert.equal(overlaps(game(1, '10:00', 1, 2), game(2, '10:00', 3, 4, '2027-01-17')), false);
  assert.equal(overlaps(game(1, '', 1, 2), game(2, '10:00', 3, 4)), false);
});

test('a coach with two teams playing at once is flagged on both games, and nobody else is', () => {
  const coaches = new Map([[1, [{ user_id: 7, name: 'T. Okafor' }]], [3, [{ user_id: 7, name: 'T. Okafor' }]], [2, [{ user_id: 8, name: 'M. Jensen' }]]]);
  const clashes = coachClashes([game(1, '10:00', 1, 2), game(2, '10:00', 3, 4), game(3, '12:00', 1, 4)], coaches);
  assert.deepEqual(clashes.get(1), ['T. Okafor']);
  assert.deepEqual(clashes.get(2), ['T. Okafor']);
  assert.equal(clashes.has(3), false);
});

test('a coach\'s two teams playing each other is not a clash', () => {
  const coaches = new Map([[1, [{ user_id: 7, name: 'T. Okafor' }]], [3, [{ user_id: 7, name: 'T. Okafor' }]]]);
  assert.equal(coachClashes([game(1, '10:00', 1, 3)], coaches).size, 0);
});

test('a field\'s open hours are cut into back-to-back games, earliest first across fields', () => {
  const o = openings([{ venue_id: 2, start_time: '10:00', end_time: '12:00' }, { venue_id: 1, start_time: '09:00', end_time: '11:30' }], 60);
  assert.deepEqual(o, [{ venue_id: 1, start_time: '09:00' }, { venue_id: 1, start_time: '10:00' }, { venue_id: 2, start_time: '10:00' }, { venue_id: 2, start_time: '11:00' }]);
});

test('times another game already has are not offered again', () => {
  const o = openings([{ venue_id: 1, start_time: '09:00', end_time: '11:00' }], 60, [{ venue_id: 1, start_time: '09:00' }]);
  assert.deepEqual(o, [{ venue_id: 1, start_time: '10:00' }]);
});
