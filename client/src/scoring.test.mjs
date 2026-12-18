// Run with "npm test". Node reads the TypeScript file directly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runningCounts, linesOf, playWords, toBreakdown, turnoverFor, typeTurnover, undoLast, without } from './scoring.ts';

const ev = (id, side, player, type, extra = {}) => ({ id, side, player, type, period: 2, clock: null, at: 5, ...extra });
const shape = (list) => list.map((e) => [e.id, e.side, e.type, e.to_type ?? null, e.of ?? null]);

test('a stolen pass or dribble credits a team steal to the other side, right after the turnover and tied to it', () => {
  for (const how of ['pass', 'dribble']) {
    const out = typeTurnover([ev('a', 'us', 4, 'to'), ev('z', 'us', 4, 'm2')], 'a', how, 's1');
    assert.deepEqual(shape(out.events), [['a', 'us', 'to', how, null], ['s1', 'them', 'stl', null, 'a'], ['z', 'us', 'm2', null, null]]);
    assert.equal(out.steal, 's1');
    assert.deepEqual([out.events[1].player, out.events[1].period], [null, 2]);
    assert.deepEqual([linesOf(out.events, 'us').total.to, linesOf(out.events, 'them').total.stl], [1, 1]);
  }
});

test('a violation or "other" is a turnover only, with no steal', () => {
  for (const how of ['violation', 'other']) {
    const out = typeTurnover([ev('a', 'them', null, 'to')], 'a', how, 's1');
    assert.deepEqual(shape(out.events), [['a', 'them', 'to', how, null]]);
    assert.equal(out.steal, null);
  }
});

test('changing a stolen turnover to a violation takes its steal back; changing between the two stolen kinds keeps the one steal', () => {
  const stolen = typeTurnover([ev('a', 'us', 4, 'to')], 'a', 'pass', 's1').events;
  const given = stolen.map((e) => (e.id === 's1' ? { ...e, player: 9 } : e));
  const again = typeTurnover(given, 'a', 'dribble', 's2');
  assert.deepEqual(shape(again.events), [['a', 'us', 'to', 'dribble', null], ['s1', 'them', 'stl', null, 'a']]);
  assert.equal(again.steal, null, 'the steal already has its player: nothing more to ask');
  assert.deepEqual(shape(typeTurnover(given, 'a', 'violation', 's2').events), [['a', 'us', 'to', 'violation', null]]);
});

test('undoing or removing a turnover removes the steal it created, and undo takes back both from either end', () => {
  const list = [ev('m', 'us', 4, 'm2'), ...typeTurnover([ev('a', 'us', 4, 'to')], 'a', 'pass', 's1').events];
  assert.deepEqual(shape(undoLast(list)), [['m', 'us', 'm2', null, null]]);
  assert.deepEqual(shape(without(list, ['a'])), [['m', 'us', 'm2', null, null]]);
  // The steal by itself can be taken out: the turnover stays.
  assert.deepEqual(without(list, ['s1']).map((e) => e.id), ['m', 'a']);
  assert.deepEqual(undoLast([]), []);
  assert.deepEqual(undoLast([ev('m', 'us', 4, 'm2'), ev('n', 'us', 4, 'stl')]).map((e) => e.id), ['m']);
});

test('a steal by the team charges the other team a turnover for the team as a whole, and it goes when the steal does', () => {
  const steal = ev('s', 'us', 7, 'stl');
  const lost = turnoverFor([ev('m', 'us', 4, 'm2')], 1, steal, 't1');
  assert.deepEqual([lost.side, lost.player, lost.type, lost.of, lost.to_type], ['them', null, 'to', 's', undefined]);
  const list = [ev('m', 'us', 4, 'm2'), lost, steal];
  assert.deepEqual([linesOf(list, 'them').total.to, linesOf(list, 'us').players.get(7).stl], [1, 1]);
  assert.deepEqual(undoLast(list).map((e) => e.id), ['m']);
  assert.deepEqual(without(list, ['s']).map((e) => e.id), ['m']);
});

test('a steal is not charged twice: their turnover put in just before it is the same play, unless it could not have been a steal', () => {
  const steal = ev('s', 'us', 7, 'stl');
  assert.equal(turnoverFor([ev('a', 'them', null, 'to')], 1, steal, 't1'), null);
  assert.equal(turnoverFor([ev('a', 'them', null, 'to', { to_type: 'pass' })], 1, steal, 't1'), null);
  assert.ok(turnoverFor([ev('a', 'them', null, 'to', { to_type: 'violation' })], 1, steal, 't1'));
  assert.ok(turnoverFor([ev('a', 'us', 4, 'to')], 1, steal, 't1'), 'the team\'s own turnover is not theirs');
  // Their turnover that already has its steal is spoken for.
  const done = typeTurnover([ev('a', 'them', null, 'to')], 'a', 'pass', 's0').events;
  assert.ok(turnoverFor(done, 2, steal, 't1'));
  // And the other way: a steal put in by hand next to the turnover is not made again.
  const hand = typeTurnover([ev('s', 'us', 7, 'stl'), ev('a', 'them', null, 'to')], 'a', 'pass', 's9');
  assert.deepEqual(hand.events.map((e) => e.id), ['s', 'a']);
  // A turnover a steal charged, then said to be a stolen pass, keeps that one steal.
  const lost = turnoverFor([], 0, steal, 't1');
  assert.deepEqual(typeTurnover([lost, steal], 't1', 'pass', 's9').events.map((e) => e.id), ['t1', 's']);
});

test('turnovers are counted by type, and old ones, forced or not, are of no known type', () => {
  const list = [ev('a', 'us', 4, 'to', { to_type: 'pass' }), ev('b', 'us', 4, 'to', { to_type: 'violation' }), ev('c', 'us', 5, 'to', { forced: true, by: 1 }), ev('d', 'us', null, 'to', { forced: false }), ev('e', 'us', 4, 'to', { to_type: 'other' }), ev('f', 'us', 4, 'to', { to_type: 'dribble' })];
  const { total, players } = linesOf(list, 'us');
  assert.deepEqual([total.to, total.to_pass, total.to_drib, total.to_viol, total.to_other, total.to_unk], [6, 1, 1, 1, 1, 2]);
  assert.deepEqual([players.get(5).to, players.get(5).to_unk], [1, 1]);
  assert.equal(linesOf(list, 'them').total.fto, 1, 'an old forced turnover still counts as forced');
  assert.equal(toBreakdown(total), '1 pass stolen, 1 dribble stolen, 1 violation, 1 other, 2 type unknown');
  assert.equal(toBreakdown(linesOf([list[2], list[3]], 'us').total), '');
  const said = playWords(list);
  assert.deepEqual(['a', 'b', 'c', 'd', 'e'].map((id) => said.get(id).words), ['turnover, pass stolen', 'turnover, violation', 'forced turnover', 'turnover', 'turnover']);
});

test('each play carries the count it brought its player to, as it stood then; a play for no player carries its side\'s', () => {
  const list = [ev('a', 'us', 11, 'pf'), ev('b', 'us', 11, 'm2'), ev('c', 'us', 4, 'm3'), ev('d', 'us', 11, 'pf'), ev('e', 'us', 11, 'x3'), ev('f', 'us', 11, 'm1'), ev('g', 'us', 11, 'blk'), ev('h', 'us', null, 'reb'), ev('i', 'them', null, 'pf'), ev('j', 'us', 4, 'reb'), ev('k', 'us', null, 'reb'), ev('l', 'us', 11, 'x1'), ev('m', 'them', 3, 'to')];
  const said = runningCounts(list);
  assert.deepEqual(list.map((e) => said.get(e.id)), ['1 PF', '2 pts', '3 pts', '2 PF', '1/2 FG, 0/1 3PT', '3 pts, 1/1 FT', '1 block', '1 rebound', '1 PF', '1 rebound', '3 rebounds', '1/2 FT', '1 turnover']);
});
