import test from 'node:test';
import assert from 'node:assert/strict';
import { deal, nameKey, playerKey, sortDuplicates } from './orgRosters.js';

test('names are compared without case, accents, punctuation or extra spaces', () => {
  assert.equal(nameKey("  Seán  O'Neil "), 'sean oneil');
  assert.equal(playerKey('Brooks, Aiden'), playerKey('aiden brooks'));
  assert.equal(nameKey(null), '');
});

test('a row is a duplicate when the name and a guardian email match', () => {
  const existing = [{ id: 1, name: 'Aiden Brooks', league_id: 5, parent_email: 'marcus@example.com', parent2_email: '' }];
  const r = sortDuplicates([{ name: 'aiden brooks', league_id: 9, parent_email: 'MARCUS@example.com' }], existing);
  assert.equal(r.fresh.length, 0);
  assert.equal(r.doubles[0].match.id, 1);
});

test('the same name with different guardians is two players', () => {
  const existing = [{ id: 1, name: 'Aiden Brooks', league_id: 5, parent_email: 'marcus@example.com' }];
  const r = sortDuplicates([{ name: 'Aiden Brooks', league_id: 5, parent_email: 'someone.else@example.com' }], existing);
  assert.equal(r.fresh.length, 1);
});

test('with no email to compare, the same name in the same division is a duplicate, and in another division is not', () => {
  const existing = [{ id: 1, name: 'Caleb Nguyen', league_id: 5, parent_email: '' }];
  assert.equal(sortDuplicates([{ name: 'Caleb Nguyen', league_id: 5, parent_email: 'linh@example.com' }], existing).doubles.length, 1);
  assert.equal(sortDuplicates([{ name: 'Caleb Nguyen', league_id: 6, parent_email: '' }], existing).doubles.length, 0);
  assert.equal(sortDuplicates([{ name: 'Caleb Nguyen', league_id: null, parent_email: '' }], existing).doubles.length, 1);
});

test('a second row for the same player inside the file is caught', () => {
  const rows = [
    { name: 'Eli Thompson', league_id: 5, parent_email: 'a@example.com' },
    { name: 'Thompson, Eli', league_id: 5, parent_email: 'a@example.com' },
  ];
  const r = sortDuplicates(rows, []);
  assert.deepEqual([r.fresh.length, r.doubles.length], [1, 1]);
  assert.equal(r.doubles[0].match, rows[0]);
});

test('dealing evens out the number of players first', () => {
  const pool = Array.from({ length: 5 }, (_, i) => ({ id: i + 1, rating: 3 }));
  const r = deal(pool, [{ id: 'a', size: 4, rating: 12 }, { id: 'b', size: 1, rating: 3 }], { ideal: 8 });
  assert.deepEqual(r.teams.map((t) => t.size), [5, 5]);
});

test('between teams of the same size, a player goes to the one with the lower total rating, strongest first', () => {
  const pool = [{ id: 1, rating: 1 }, { id: 2, rating: 5 }, { id: 3, rating: 4 }, { id: 4, rating: 2 }];
  const r = deal(pool, [{ id: 'a', size: 0, rating: 0 }, { id: 'b', size: 0, rating: 0 }], { ideal: 8 });
  // 5 to a, 4 to b, then 2 to b (the weaker side), then 1 to a: six each.
  assert.deepEqual(r.teams.map((t) => t.rating), [6, 6]);
  assert.deepEqual(r.moves.find((m) => m.id === 2).team_id, 'a');
});

test('a player with no rating counts as a 3', () => {
  const r = deal([{ id: 1, rating: null }], [{ id: 'a', size: 0, rating: 0 }], { ideal: 2 });
  assert.equal(r.teams[0].rating, 3);
});

test('once every team is at the ideal size, the rest are spread or wait', () => {
  const pool = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const teams = [{ id: 'a', size: 1, rating: 3 }, { id: 'b', size: 1, rating: 3 }];
  assert.deepEqual(deal(pool, teams, { ideal: 2, extras: 'wait' }).waiting, [3]);
  const spread = deal(pool, teams, { ideal: 2, extras: 'spread' });
  assert.equal(spread.waiting.length, 0);
  assert.deepEqual(spread.teams.map((t) => t.size).sort(), [2, 3]);
});
