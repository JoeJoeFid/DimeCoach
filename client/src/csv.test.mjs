// Run with "npm test".
import test from 'node:test';
import assert from 'node:assert/strict';
import { guessColumns, parseCsv, readRows } from './csv.ts';

test('cells in quotes may hold commas, quotes and line breaks', () => {
  const rows = parseCsv('Name,Notes\r\n"Brooks, Aiden","Says ""hi""\nto all"\r\n');
  assert.deepEqual(rows, [['Name', 'Notes'], ['Brooks, Aiden', 'Says "hi"\nto all']]);
});

test('rows pasted from a spreadsheet are split on tabs', () => {
  assert.deepEqual(parseCsv('Player\tGrade\nEli Thompson\t5th\n'), [['Player', 'Grade'], ['Eli Thompson', '5th']]);
});

test('semicolons are read where a file uses them, and empty rows are dropped', () => {
  assert.deepEqual(parseCsv('﻿a;b\n\n;\n1;2'), [['a', 'b'], ['1', '2']]);
});

test('a last line with no line break is kept', () => {
  assert.deepEqual(parseCsv('a,b\n1,'), [['a', 'b'], ['1', '']]);
});

test('columns are guessed from their headers', () => {
  const m = guessColumns(['Player Name', 'Grade', 'Division', 'Parent Name', 'Parent Email', 'Parent Phone', 'Parent 2 Email', 'Rating', 'Paid?', 'Teammate request', 'Notes']);
  assert.deepEqual([m.name, m.grade, m.division, m.parent_name, m.parent_email, m.parent_phone, m.parent2_email, m.rating, m.fee, m.requests, m.notes], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(m.first, -1);
});

test('first and last name columns are found, and a bare "Email" is the guardian\'s', () => {
  const m = guessColumns(['First Name', 'Last Name', 'Email', 'Phone', 'Guardian']);
  assert.deepEqual([m.first, m.last, m.name, m.parent_email, m.parent_phone, m.parent_name], [0, 1, -1, 2, 3, 4]);
});

test('rows are read through the map, joining first and last names', () => {
  const rows = parseCsv('First,Last,Email\nAiden,Brooks,marcus@example.com\n');
  const read = readRows(rows, guessColumns(rows[0]));
  assert.equal(read.length, 1);
  assert.deepEqual([read[0].name, read[0].parent_email, read[0].division], ['Aiden Brooks', 'marcus@example.com', '']);
});
