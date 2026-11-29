import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanForm, defaultForm, readSignup } from './orgForm.js';

const family = { name: 'Aiden Brooks', parent_name: 'Marcus Brooks', parent_email: 'Marcus@Example.com' };

test('a form with nothing saved is the starting form', () => {
  assert.deepEqual(cleanForm(null), defaultForm());
  assert.equal(defaultForm().questions.uniform_size, 'off');
});

test('a question cannot be put in a state it does not have', () => {
  const f = cleanForm({ questions: { waiver: 'optional', second_guardian: 'required', school: 'required', grade: 'nonsense' } });
  assert.deepEqual([f.questions.waiver, f.questions.second_guardian, f.questions.school, f.questions.grade], ['off', 'optional', 'required', 'optional']);
});

test('the organization\'s own questions are tidied: no blanks, no choice with fewer than two answers, eight at most', () => {
  const f = cleanForm({ custom: [{ label: ' Jersey number? ', kind: 'text' }, { label: '' }, { label: 'Pick one', kind: 'choice', choices: ['A'] }, { label: 'Pick', kind: 'choice', choices: ['A', 'B', 'A'], required: true }, ...Array.from({ length: 10 }, (_, i) => ({ label: `Q${i}` }))] });
  assert.equal(f.custom.length, 8);
  assert.deepEqual(f.custom[0], { id: 'q1', label: 'Jersey number?', kind: 'text', choices: [], required: false });
  assert.deepEqual(f.custom[1].choices, ['A', 'B']);
  assert.equal(new Set(f.custom.map((c) => c.id)).size, 8);
});

test('the three things always asked are needed', () => {
  assert.match(readSignup(null, { ...family, name: '' }).error, /player/);
  assert.match(readSignup(null, { ...family, parent_name: '' }).error, /parent or guardian/);
  assert.match(readSignup(null, { ...family, parent_email: 'nope' }).error, /email/);
  assert.equal(readSignup(null, family).values.parent_email, 'marcus@example.com');
});

test('a question that is off is not read, and one that is required is needed', () => {
  const form = { questions: { grade: 'off', school: 'required', uniform_size: 'required' } };
  assert.match(readSignup(form, { ...family, grade: '5th' }).error, /school/);
  assert.match(readSignup(form, { ...family, school: 'Lincoln', uniform_size: 'Huge' }).error, /uniform/);
  const r = readSignup(form, { ...family, grade: '5th', school: 'Lincoln', uniform_size: 'Youth M' });
  assert.equal(r.values.grade, '');
  assert.deepEqual(r.values.answers, { school: 'Lincoln', uniform_size: 'Youth M' });
});

test('with a waiver on, the box must be ticked, and when it was is kept', () => {
  const form = { questions: { waiver: 'required' }, waiver_text: 'Play fair.' };
  assert.match(readSignup(form, family).error, /agree/);
  assert.equal(readSignup(form, { ...family, waiver: true }, '2027-01-02T03:04:05.000Z').values.answers.waiver_at, '2027-01-02T03:04:05.000Z');
});

test('answers to the organization\'s own questions are kept with the question\'s words', () => {
  const form = { custom: [{ id: 'a', label: 'Played before?', kind: 'yesno', required: true }, { id: 'b', label: 'Position', kind: 'choice', choices: ['Guard', 'Forward'] }, { id: 'c', label: 'Allergies', kind: 'text' }] };
  assert.match(readSignup(form, family).error, /Played before/);
  const r = readSignup(form, { ...family, custom: { a: false, b: 'Center', c: ' Peanuts ' } });
  assert.deepEqual(r.values.answers.custom, [{ id: 'a', label: 'Played before?', answer: 'No' }, { id: 'c', label: 'Allergies', answer: 'Peanuts' }]);
});

test('a second guardian is read only when the form asks for one', () => {
  const sent = { ...family, parent2_name: 'Dana Brooks', parent2_email: 'dana@example.com' };
  assert.equal(readSignup(null, sent).values.parent2_name, 'Dana Brooks');
  assert.equal(readSignup({ questions: { second_guardian: 'off' } }, sent).values.parent2_name, '');
  assert.match(readSignup(null, { ...sent, parent2_email: 'bad' }).error, /second email/);
});
