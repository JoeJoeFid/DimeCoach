import test from 'node:test';
import assert from 'node:assert/strict';
import { repeatDays } from './calendar.js';
import { findRepeats, likeness, parseScheduleCsv, readDate, readScheduleFile, readTime, sameDetails, titleLikeness } from './scheduleFile.js';

const ics = (body) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body}\r\nEND:VCALENDAR\r\n`;
const vevent = (lines) => `BEGIN:VEVENT\r\n${lines.join('\r\n')}\r\nEND:VEVENT`;

test('dates and times as people write them', () => {
  assert.equal(readDate('2026-12-12'), '2026-12-12');
  assert.equal(readDate('12/5/2026'), '2026-12-05');
  assert.equal(readDate('12/5/26'), '2026-12-05');
  assert.equal(readDate('3/4', 2027), '2027-03-04');
  assert.equal(readDate('Sat, Dec 12, 2026'), '2026-12-12');
  assert.equal(readDate('December 3rd', 2026), '2026-12-03');
  assert.equal(readDate('soon'), '');
  assert.equal(readTime('5:30 PM'), '17:30');
  assert.equal(readTime('5pm'), '17:00');
  assert.equal(readTime('12:15 am'), '00:15');
  assert.equal(readTime('17:30'), '17:30');
  assert.equal(readTime('9:05a'), '09:05');
  assert.equal(readTime('TBD'), '');
});

test('a spreadsheet of games and practices', () => {
  const ev = parseScheduleCsv('Date,Time,Opponent,Location,Type\n12/12/2026,10:00 AM,Riverside,Riverside Middle School,Game\n12/15/2026,5:30 PM - 7:00 PM,,Eastside Rec Center,Practice\nnot a date,,,,\n');
  assert.equal(ev.length, 2);
  assert.deepEqual({ ...ev[0], uid: undefined }, { uid: undefined, title: 'vs Riverside', kind: 'game', date: '2026-12-12', start_time: '10:00', end_time: '', location: 'Riverside Middle School', notes: '' });
  assert.equal(ev[1].kind, 'practice');
  assert.equal(ev[1].start_time, '17:30');
  assert.equal(ev[1].end_time, '19:00');
  assert.throws(() => parseScheduleCsv('Name,Number\nEli,4\n'), /Date/);
});

test('a Google Calendar export', () => {
  const ev = parseScheduleCsv('Subject,Start Date,Start Time,End Date,End Time,Description,Location\nTeam photos,12/20/2026,4:00 PM,12/20/2026,5:00 PM,Wear white,Gym\n');
  assert.deepEqual([ev[0].title, ev[0].date, ev[0].start_time, ev[0].end_time, ev[0].location, ev[0].notes, ev[0].kind], ['Team photos', '2026-12-20', '16:00', '17:00', 'Gym', 'Wear white', 'other']);
});

test('repeating events are given once for each day', () => {
  assert.deepEqual(repeatDays('2026-12-01', 'FREQ=WEEKLY;COUNT=3'), ['2026-12-01', '2026-12-08', '2026-12-15']);
  assert.deepEqual(repeatDays('2026-12-01', 'FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20261211T000000Z'), ['2026-12-01', '2026-12-03', '2026-12-08', '2026-12-10']);
  assert.deepEqual(repeatDays('2026-12-01', 'FREQ=WEEKLY;INTERVAL=2;COUNT=3'), ['2026-12-01', '2026-12-15', '2026-12-29']);
  assert.deepEqual(repeatDays('2026-12-01', 'FREQ=DAILY;INTERVAL=2;COUNT=3'), ['2026-12-01', '2026-12-03', '2026-12-05']);
  assert.deepEqual(repeatDays('2026-12-01', 'FREQ=MONTHLY;COUNT=3'), ['2026-12-01']);
  assert.ok(repeatDays('2026-12-01', 'FREQ=DAILY').length <= 200);
});

test('an uploaded calendar file', () => {
  const list = readScheduleFile(ics([
    vevent(['UID:a1', 'SUMMARY:Practice', 'DTSTART;TZID=America/Chicago:20261201T173000', 'DTEND;TZID=America/Chicago:20261201T190000', 'RRULE:FREQ=WEEKLY;COUNT=3', 'EXDATE;TZID=America/Chicago:20261208T173000']),
    vevent(['UID:a1', 'RECURRENCE-ID;TZID=America/Chicago:20261215T173000', 'SUMMARY:Practice', 'DTSTART;TZID=America/Chicago:20261216T180000']),
    vevent(['UID:g1', 'SUMMARY:Game vs Riverside', 'DTSTART:20261212T160000Z', 'LOCATION:Riverside Middle School']),
  ].join('\r\n')), 'America/Chicago');
  assert.deepEqual(list.map((e) => [e.uid, e.date, e.start_time, e.kind]), [
    ['file-a1-2026-12-01', '2026-12-01', '17:30', 'practice'],
    ['file-g1', '2026-12-12', '10:00', 'game'],
    ['file-a1-2026-12-15', '2026-12-16', '18:00', 'practice'],
  ]);
  // The same file read again names every event the same way.
  assert.throws(() => readScheduleFile('{"a":1}'), /schedule file/);
  assert.throws(() => readScheduleFile('  '), /empty/);
});

test('telling the same event from a different one', () => {
  assert.equal(titleLikeness('vs Riverside', 'Hawks @ Riverside Tigers'), 1);
  assert.equal(titleLikeness('vs Riverside', 'vs Lakeside'), 0);
  const e = (title, date, start_time, kind = 'other', location = '') => ({ uid: '', title, date, start_time, kind, location });
  // The same time on the same day.
  assert.ok(likeness(e('Game vs Riverside', '2026-12-12', '10:00', 'game'), e('@ Riverside', '2026-12-12', '10:00', 'game')) > 0);
  // The same game, moved by an hour.
  assert.ok(likeness(e('vs Riverside', '2026-12-12', '11:00', 'game'), e('vs Riverside', '2026-12-12', '10:00', 'game')) > 0);
  // The second game of the day is another game.
  assert.equal(likeness(e('vs Lakeside', '2026-12-12', '13:00', 'game'), e('vs Riverside', '2026-12-12', '10:00', 'game')), 0);
  // Two practices an hour apart are one practice. A practice and a game on the same day are not.
  assert.ok(likeness(e('Practice', '2026-12-10', '18:00', 'practice'), e('Team practice', '2026-12-10', '17:30', 'practice')) > 0);
  assert.equal(likeness(e('Practice', '2026-12-12', '08:00', 'practice'), e('vs Riverside', '2026-12-12', '10:00', 'game')), 0);
  assert.equal(likeness(e('vs Riverside', '2026-12-13', '10:00', 'game'), e('vs Riverside', '2026-12-12', '10:00', 'game')), 0);
  assert.ok(sameDetails(e('vs. Riverside', '2026-12-12', '10:00'), e('vs Riverside', '2026-12-12', '10:00', 'game', 'Gym')));
  assert.ok(!sameDetails(e('vs Riverside', '2026-12-12', '10:30'), e('vs Riverside', '2026-12-12', '10:00')));

  // Each thing on the schedule is matched by one event of the file at most: the closest.
  const inc = [e('vs Riverside', '2026-12-12', '10:00', 'game'), e('vs Lakeside', '2026-12-12', '13:00', 'game'), e('Team dinner', '2026-12-14', '18:00')];
  const ex = [e('Lakeside', '2026-12-12', '13:00', 'game'), e('Riverside', '2026-12-12', '10:15', 'game')];
  const m = findRepeats(inc, ex);
  assert.equal(m.get(inc[0]), ex[1]);
  assert.equal(m.get(inc[1]), ex[0]);
  assert.equal(m.has(inc[2]), false);
});
