import test from 'node:test';
import assert from 'node:assert/strict';
import { parseIcs, sharedOpening, withoutOpening } from './calendar.js';
import { findRepeats, readScheduleFile } from './scheduleFile.js';

/** The titles as the schedule shows them. */
const shown = (titles) => titles.map((t) => withoutOpening(t, sharedOpening(titles)));
const rotations = ['A', 'B', 'C', 'A'].map((x) => `10U Hitting Lessons (Rotation ${x})`);
const file = (titles) =>
  `BEGIN:VCALENDAR\r\n${titles
    .map((t, i) => `BEGIN:VEVENT\r\nUID:hitting10u-2026120${i + 1}@rotation\r\nDTSTART;TZID=America/Chicago:2026120${i + 1}T170000\r\nDTEND;TZID=America/Chicago:2026120${i + 1}T190000\r\nSUMMARY:${t}\r\nDESCRIPTION:Rotation\\n\\n5:30-6:00 PM - Hann\r\n ah & Parker\r\nEND:VEVENT`)
    .join('\r\n')}\r\nEND:VCALENDAR\r\n`;

test("a team's name in front of every event is left off", () => {
  assert.deepEqual(shown(['RAMS Basketball 12U Practice', 'RAMS Basketball 12U @ Waukee', 'RAMS Basketball 12U vs Ames', 'RAMS Basketball 12U Team photos']), ['Practice', '@ Waukee', 'vs Ames', 'Team photos']);
  assert.deepEqual(shown(['RAMS Basketball - 6th Grade 12U Practice', 'RAMS Basketball - 6th Grade 12U Practice', 'RAMS Basketball - 6th Grade 12U @ Waukee Flyers']), ['Practice', 'Practice', '@ Waukee Flyers']);
  assert.deepEqual(shown(['Iowa Rise (12U) Practice', 'Iowa Rise (12U) vs Ames', 'Iowa Rise (12U) @ Waukee']), ['Practice', 'vs Ames', '@ Waukee']);
});

test('events that share a name keep it', () => {
  assert.deepEqual(shown(rotations), rotations);
  const coaches = ['Hitting Lessons Coach Amy', 'Hitting Lessons Coach Bob', 'Hitting Lessons Coach Cal'];
  assert.deepEqual(shown(coaches), coaches);
  const mixed = [...rotations, 'Practice', 'Game vs Waukee'];
  assert.deepEqual(shown(mixed), mixed);
  // Never cut inside brackets, whatever is left.
  const inside = ['Open Field (Group practice)', 'Open Field (Group game)', 'Open Field (Group scrimmage)'];
  assert.ok(shown(inside).every((t) => !t.includes(')') || t.includes('(')));
});

test("a team's name is still found when some of its events share a longer opening", () => {
  const team = 'RAMS Softball 10U';
  const titles = [...['A', 'B', 'C', 'D', 'E'].map((x) => `Hitting Lessons (Rotation ${x})`), 'Practice', 'Practice', 'vs Ames', '@ Waukee', 'vs Ankeny'];
  assert.deepEqual(shown(titles.map((t) => `${team} ${t}`)), titles);
});

test('a calendar of hitting lessons, linked or uploaded, keeps its titles', () => {
  const linked = parseIcs(file(rotations));
  assert.deepEqual(shown(linked.map((e) => e.title)), rotations);
  assert.equal(linked[0].notes, 'Rotation\n\n5:30-6:00 PM - Hannah & Parker');
  assert.deepEqual(readScheduleFile(file(rotations)).map((e) => e.title), rotations);
});

test('uploading the file again finds the events whose titles were cut short before', () => {
  const again = readScheduleFile(file(rotations));
  const kept = again.map((e, i) => ({ ...e, title: ['A)', 'B)', 'C)', 'A)'][i] }));
  const repeats = findRepeats(again, kept);
  again.forEach((e, i) => assert.equal(repeats.get(e), kept[i]));
});
