import test from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATES, fillMerge, households, listed } from './orgMerge.js';

test('names are listed the way they are said', () => {
  assert.equal(listed(['Eli']), 'Eli');
  assert.equal(listed(['Eli', 'Finn']), 'Eli and Finn');
  assert.equal(listed(['Eli', 'Finn', 'Maya', 'Eli', '']), 'Eli, Finn and Maya');
  assert.equal(listed([]), '');
});

test('each field in brackets is replaced, however it is spelled', () => {
  const out = fillMerge('[Player name] is on [team  NAME] with Coach [ Coach name ].', { player: 'Eli', team: 'Red', coach: 'M. Jensen' });
  assert.equal(out, 'Eli is on Red with Coach M. Jensen.');
});

test('a reader with nothing for a field gets words that still read right', () => {
  assert.equal(fillMerge('The first game is [First game]. Hi [Guardian name],', {}), 'The first game is still to be set. Hi there,');
  assert.equal(fillMerge('[Not a field] stays.', {}), '[Not a field] stays.');
});

test('a value with a dollar sign in it is put in as it is', () => {
  assert.equal(fillMerge('[Team name]', { team: 'Cash $& Carry' }), 'Cash $& Carry');
});

test('a household with two players gets one message naming both', () => {
  const rows = [
    { email: 'Sara@Example.com', name: 'Sara Thompson', player: 'Eli', team: 'Red', coach: 'M. Jensen', first_game: 'Sat 9:00', user_id: 7 },
    { email: 'sara@example.com', name: 'Sara Thompson', player: 'Finn', team: 'Blue', coach: 'T. Okafor', first_game: 'Sat 10:00', user_id: 7 },
    { email: 'tom@example.com', name: 'Tom Thompson', player: 'Eli', team: 'Red', coach: 'M. Jensen', first_game: 'Sat 9:00' },
    { email: '', name: 'No Address', player: 'Zed' },
  ];
  const h = households(rows);
  assert.equal(h.length, 2);
  const sara = h.find((x) => x.email === 'sara@example.com');
  assert.deepEqual(sara.values, { guardian: 'Sara Thompson', player: 'Eli and Finn', team: 'Red and Blue', coach: 'M. Jensen and T. Okafor', first_game: '' });
  assert.equal(sara.user_id, 7);
  assert.equal(h.find((x) => x.email === 'tom@example.com').values.first_game, 'Sat 9:00');
});

test('every template uses only fields there are', () => {
  for (const t of TEMPLATES) assert.equal(/\[[^\]]+\]/.test(fillMerge(`${t.subject} ${t.body}`, {})), false, t.key);
});
