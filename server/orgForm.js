// What a program's sign-up form asks, and reading what a family sent back against it.
// Kept apart from the database and the routes so it can be tested by itself.
//
// Some things are always asked: the player's name, the division, and one guardian's name and email
// address. The rest are questions the organization turns on or off, each 'off', 'optional' or
// 'required', and up to eight questions of its own.

/** The questions there are to turn on, with how each starts out and the states it can be in. */
export const QUESTIONS = [
  { key: 'grade', label: 'Age or grade', about: 'Helps place the player in the right division', start: 'optional' },
  { key: 'phone', label: 'Guardian phone', about: 'A number to reach the family on', start: 'optional' },
  { key: 'second_guardian', label: 'Second guardian', about: 'An optional contact for split households', start: 'optional', states: ['off', 'optional'] },
  { key: 'request', label: 'Teammate or coach request', about: 'Shown as a flag while forming teams', start: 'optional' },
  { key: 'volunteer', label: 'Willing to coach or help', about: 'Feeds your coach recruiting list', start: 'off', states: ['off', 'optional'] },
  { key: 'uniform_size', label: 'Uniform size', about: 'Youth S through adult L', start: 'off' },
  { key: 'school', label: 'School', about: 'Helpful for carpools and balancing', start: 'off' },
  { key: 'notes', label: 'Anything the coach should know', about: 'A free note from the family', start: 'optional', states: ['off', 'optional'] },
  { key: 'waiver', label: 'Waiver and code of conduct', about: 'The guardian ticks a box to agree to the words you write', start: 'off', states: ['off', 'required'] },
];
export const UNIFORM_SIZES = ['Youth S', 'Youth M', 'Youth L', 'Youth XL', 'Adult S', 'Adult M', 'Adult L', 'Adult XL'];
const STATES = ['off', 'optional', 'required'];
const KINDS = ['text', 'yesno', 'choice'];
const MAX_CUSTOM = 8;
const str = (v, max) => String(v ?? '').slice(0, max).trim();

/** The form a program has before anyone changes it. */
export const defaultForm = () => ({ questions: Object.fromEntries(QUESTIONS.map((q) => [q.key, q.start])), waiver_text: '', custom: [] });

/** A form as saved or as sent, put right: every question in a state it can be in, and the organization's own questions tidied. */
export function cleanForm(input) {
  const f = input && typeof input === 'object' ? input : {};
  const base = defaultForm();
  const questions = {};
  for (const q of QUESTIONS) {
    const asked = f.questions?.[q.key];
    questions[q.key] = (q.states ?? STATES).includes(asked) ? asked : base.questions[q.key];
  }
  const seen = new Set();
  const custom = (Array.isArray(f.custom) ? f.custom : [])
    .map((c, i) => {
      const kind = KINDS.includes(c?.kind) ? c.kind : 'text';
      const choices = kind === 'choice' ? [...new Set((Array.isArray(c?.choices) ? c.choices : []).map((x) => str(x, 60)).filter(Boolean))].slice(0, 12) : [];
      let id = str(c?.id, 20).replace(/[^a-z0-9]/gi, '') || `q${i + 1}`;
      while (seen.has(id)) id += 'x';
      seen.add(id);
      return { id, label: str(c?.label, 120), kind, choices, required: !!c?.required };
    })
    .filter((c) => c.label && (c.kind !== 'choice' || c.choices.length >= 2))
    .slice(0, MAX_CUSTOM);
  return { questions, waiver_text: str(f.waiver_text, 4000), custom };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/**
 * Reads what a family sent against the form. Returns `{ error }` with words for them when something
 * needed is missing or wrong, or `{ values }`: the fields of a sign-up, with `answers` holding what
 * has no column of its own. A question that is off is not read at all, whatever was sent for it.
 */
export function readSignup(formInput, body, now = new Date().toISOString()) {
  const form = cleanForm(formInput);
  const b = body && typeof body === 'object' ? body : {};
  const q = form.questions;
  const on = (key) => q[key] !== 'off';
  const need = (key, value, words) => (q[key] === 'required' && !value ? words : '');

  const name = str(b.name, 80);
  const parent = str(b.parent_name, 80);
  const email = str(b.parent_email, 200).toLowerCase();
  if (!name) return { error: 'Type the player’s name.' };
  if (!parent) return { error: 'Type the name of a parent or guardian.' };
  if (!EMAIL.test(email)) return { error: 'Type an email address we can reach you at.' };

  const grade = on('grade') ? str(b.grade, 40) : '';
  const phone = on('phone') ? str(b.parent_phone, 40) : '';
  const requests = on('request') ? str(b.requests, 200) : '';
  const notes = on('notes') ? str(b.notes, 1000) : '';
  const school = on('school') ? str(b.school, 80) : '';
  const size = on('uniform_size') && UNIFORM_SIZES.includes(b.uniform_size) ? b.uniform_size : '';
  const missing =
    need('grade', grade, 'Type the player’s age or grade.') ||
    need('phone', phone, 'Type a phone number we can reach you on.') ||
    need('request', requests, 'Say who the player would like to be with, or type "none".') ||
    need('school', school, 'Type the player’s school.') ||
    need('uniform_size', size, 'Choose a uniform size.');
  if (missing) return { error: missing };

  let second = { name: '', email: '', phone: '' };
  if (on('second_guardian')) {
    second = { name: str(b.parent2_name, 80), email: str(b.parent2_email, 200).toLowerCase(), phone: str(b.parent2_phone, 40) };
    if (second.email && !EMAIL.test(second.email)) return { error: 'The second email address does not look right.' };
  }

  const answers = {};
  if (school) answers.school = school;
  if (size) answers.uniform_size = size;
  if (on('volunteer') && b.volunteer === true) answers.volunteer = true;
  if (on('waiver')) {
    if (b.waiver !== true) return { error: 'Tick the box to agree before signing up.' };
    answers.waiver_at = now;
  }
  const custom = [];
  for (const c of form.custom) {
    const sent = b.custom && typeof b.custom === 'object' ? b.custom[c.id] : undefined;
    const answer = c.kind === 'yesno' ? (sent === true || sent === 'yes' ? 'Yes' : sent === false || sent === 'no' ? 'No' : '') : c.kind === 'choice' ? (c.choices.includes(sent) ? sent : '') : str(sent, 500);
    if (c.required && !answer) return { error: `Answer "${c.label}".` };
    // The question's words are kept with the answer, so it still reads right after the form changes.
    if (answer) custom.push({ id: c.id, label: c.label, answer });
  }
  if (custom.length) answers.custom = custom;

  return {
    values: { name, grade, parent_name: parent, parent_email: email, parent_phone: phone, parent2_name: second.name, parent2_email: second.email, parent2_phone: second.phone, notes, requests, answers },
  };
}
