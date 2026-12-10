// Reading a schedule file a coach uploads (an .ics calendar file, or a spreadsheet saved as CSV), and
// finding which of its events look like something the team's schedule already has.
// Nothing here touches the database, so it can be tested by itself.
import { CalendarError, classify, parseIcs, sharedOpening, withoutOpening } from './calendar.js';

const pad = (n) => String(n).padStart(2, '0');

/** Rows of cells from CSV text. Commas, tabs or semicolons separate cells, whichever the first line has most of. */
function csvRows(text) {
  const src = text.replace(/^\uFEFF/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const count = (ch) => first.split(ch).length - 1;
  const sep = count('\t') > count(',') && count('\t') >= count(';') ? '\t' : count(';') > count(',') ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** A date as people write it in a spreadsheet: 2026-12-12, 12/12/2026, 12/12/26, 12/12, "Dec 12, 2026", "Sat, Dec 12". '' when it is not one. */
export function readDate(raw, thisYear = new Date().getFullYear()) {
  const s = String(raw || '').trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  const ok = (y, mo, d) => (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(mo)}-${pad(d)}` : '');
  if (m) return ok(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/.exec(s);
  if (m) return ok(m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : thisYear, +m[1], +m[2]);
  m = /([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?/i.exec(s);
  if (m && MONTHS.includes(m[1].toLowerCase())) return ok(m[3] ? +m[3] : thisYear, MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]);
  return '';
}
/** A time as people write it: 17:30, 5:30 PM, 5pm, 5:30p. '' when it is not one. */
export function readTime(raw) {
  const m = /^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*([ap])?\.?m?\.?$/i.exec(String(raw || '').trim());
  if (!m) return '';
  let h = +m[1];
  const mi = +(m[2] || 0);
  const half = (m[3] || '').toLowerCase();
  if (half === 'p' && h < 12) h += 12;
  if (half === 'a' && h === 12) h = 0;
  return h <= 23 && mi <= 59 ? `${pad(h)}:${pad(mi)}` : '';
}

const COLUMNS = {
  date: /^(start ?date|date|day|game ?date)$/,
  time: /^(start ?time|time|start|game ?time)$/,
  end: /^(end ?time|end|finish)$/,
  title: /^(subject|title|event|name|summary|event ?name)$/,
  opponent: /^(opponent|vs\.?|versus|against)$/,
  type: /^(type|kind|event ?type)$/,
  location: /^(location|place|where|venue|field|gym|site|facility)$/,
  notes: /^(notes?|description|details|comments?)$/,
};
/** Events from a spreadsheet saved as CSV, one to a row, under a first row that names the columns. */
export function parseScheduleCsv(text) {
  const rows = csvRows(text);
  const head = (rows[0] || []).map((h) => h.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim());
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([k, re]) => [k, head.findIndex((h) => re.test(h))]));
  if (at.date < 0) throw new CalendarError('That file has no column named Date. A spreadsheet needs a first row that names its columns: Date, Time, Title, Location.');
  const events = [];
  for (const r of rows.slice(1)) {
    const cell = (k) => (at[k] >= 0 ? r[at[k]] || '' : '');
    const date = readDate(cell('date'));
    if (!date) continue;
    // "5:30 PM - 7:00 PM" in one cell is a start and an end.
    const [from, to] = cell('time').split(/\s+(?:-|–|to)\s+|(?<=m)\s*[-–]\s*(?=\d)/i);
    const type = cell('type');
    const title = cell('title') || (cell('opponent') ? `vs ${cell('opponent')}` : '') || type || 'Event';
    const said = classify(type);
    events.push({
      uid: `${date}T${readTime(from)}-${title}`.toLowerCase(),
      title,
      kind: said !== 'other' ? said : cell('opponent') ? 'game' : classify(title),
      date,
      start_time: readTime(from),
      end_time: readTime(cell('end')) || readTime(to),
      location: cell('location'),
      notes: cell('notes'),
    });
  }
  return events;
}

/**
 * The events in an uploaded schedule file, each with a name of its own (`uid`) that is the same every time
 * the same file is read. The team's name that an app writes in front of every title is left off.
 */
export function readScheduleFile(text, zone = '') {
  const src = String(text || '');
  if (!src.trim()) throw new CalendarError('That file is empty.');
  let events;
  if (/BEGIN:VCALENDAR/i.test(src)) events = parseIcs(src, zone, { repeats: true });
  else if (/^\s*[{<[]/.test(src) || src.includes('\u0000')) throw new CalendarError('That is not a schedule file this can read. Upload a calendar file (.ics) or a spreadsheet saved as CSV.');
  else events = parseScheduleCsv(src);
  if (!events.length) throw new CalendarError('No events were found in that file.');
  if (events.length > 1000) throw new CalendarError('That file has more than 1,000 events. Upload a smaller one.');
  const opening = sharedOpening(events.map((e) => e.title));
  const seen = new Map();
  return events
    .map((e) => {
      const n = (seen.get(e.uid) || 0) + 1;
      seen.set(e.uid, n);
      return { ...e, uid: `file-${String(e.uid).slice(0, 180)}${n > 1 ? `~${n}` : ''}`, title: withoutOpening(e.title, opening) || 'Event' };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time));
}

// Words that join a title together and say nothing about which event it is.
const JOINS = new Set(['vs', 'v', 'versus', 'at', 'the', 'and', 'a', 'of']);
const words = (title) => String(title || '').toLowerCase().replace(/@/g, ' ').split(/[^a-z0-9]+/).filter((w) => w && !JOINS.has(w));
const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** How alike two titles are, 0 to 1: the share of the shorter one's words that the other has too. */
export function titleLikeness(a, b) {
  const x = new Set(words(a));
  const y = new Set(words(b));
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / Math.min(x.size, y.size);
}
const minutes = (t) => (/^\d{2}:\d{2}$/.test(t || '') ? +t.slice(0, 2) * 60 + +t.slice(3) : null);

/**
 * How sure it is that an event in the file and one on the schedule are the same thing: 0 for not at all.
 * They have to be on the same day. Then the same time is enough, or the same name, or two practices close together.
 */
export function likeness(inc, ex) {
  if (inc.uid && inc.uid === ex.uid) return 10;
  if (inc.date !== ex.date) return 0;
  const sim = titleLikeness(inc.title, ex.title);
  const clash = inc.kind !== 'other' && ex.kind !== 'other' && inc.kind !== ex.kind;
  if (clash && sim < 0.6) return 0;
  const a = minutes(inc.start_time);
  const b = minutes(ex.start_time);
  const practices = inc.kind === 'practice' && ex.kind === 'practice';
  if (a === null || b === null) return sim >= 0.6 || practices ? 1 + sim : 0;
  const apart = Math.abs(a - b);
  if (apart <= 15) return 3 + sim;
  if (apart <= 120 && (sim >= 0.6 || practices)) return 2 + sim;
  return sim >= 0.8 ? 1 + sim : 0;
}
/** Whether the two say the same thing: nothing would change by replacing one with the other. */
export const sameDetails = (inc, ex) =>
  plain(inc.title) === plain(ex.title) && (inc.start_time || '') === (ex.start_time || '') && (!plain(inc.location) || plain(inc.location) === plain(ex.location));

/**
 * Pairs each event in the file with the one thing on the schedule it most looks like, if any.
 * Nothing on the schedule is paired with two events of the file. Returns a Map from the file's event to what it matched.
 */
export function findRepeats(incoming, existing) {
  const pairs = [];
  incoming.forEach((inc, i) => existing.forEach((ex, j) => {
    const score = likeness(inc, ex);
    if (score > 0) pairs.push({ i, j, score });
  }));
  pairs.sort((x, y) => y.score - x.score);
  const out = new Map();
  const taken = new Set();
  for (const p of pairs) {
    if (out.has(incoming[p.i]) || taken.has(p.j)) continue;
    out.set(incoming[p.i], existing[p.j]);
    taken.add(p.j);
  }
  return out;
}
