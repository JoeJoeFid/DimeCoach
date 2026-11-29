// Reading a spreadsheet saved as CSV, or rows pasted straight out of one, into players.
// Nothing here touches the page or the server, so it can be tested by itself.

/**
 * Splits text into rows of cells. Commas, tabs or semicolons separate cells, whichever the first
 * line has most of. A cell in double quotes may hold the separator, line breaks, and "" for a quote.
 * Rows that are entirely empty are left out.
 */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const count = (ch: string) => first.split(ch).length - 1;
  const sep = count('\t') > count(',') && count('\t') >= count(';') ? '\t' : count(';') > count(',') ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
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
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
}

/** What a column of the file can be read as. */
export const IMPORT_FIELDS = [
  ['name', "Player's full name"],
  ['first', "Player's first name"],
  ['last', "Player's last name"],
  ['grade', 'Age or grade'],
  ['division', 'Division'],
  ['parent_name', 'Guardian name'],
  ['parent_email', 'Guardian email'],
  ['parent_phone', 'Guardian phone'],
  ['parent2_name', 'Second guardian name'],
  ['parent2_email', 'Second guardian email'],
  ['parent2_phone', 'Second guardian phone'],
  ['rating', 'Rating (1 to 5)'],
  ['fee', 'Fee (paid, unpaid, waived)'],
  ['requests', 'Request (teammate, coach)'],
  ['notes', 'Notes'],
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number][0];
/** For each field, the column it is read from, or -1 for none. */
export type ImportMap = Record<ImportField, number>;

const tidy = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const second = (h: string) => /\b(2|second|2nd|other|secondary)\b/.test(h) || /(parent|guardian|mother|father|mom|dad)\s*2\b/.test(h);
const adult = (h: string) => /\b(parent|guardian|mother|father|mom|dad|contact|emergency)\b/.test(h);
/** How well a header suits a field: 0 for not at all. The best header for each field wins. */
function fit(field: ImportField, h: string): number {
  const two = second(h);
  switch (field) {
    case 'first':
      return !adult(h) && /\bfirst\b/.test(h) ? 3 : 0;
    case 'last':
      return !adult(h) && /\b(last|surname|family name)\b/.test(h) ? 3 : 0;
    case 'name':
      if (adult(h) || /\b(first|last|team|coach|school|division|league)\b/.test(h)) return 0;
      return /\b(player|child|athlete|participant|student|camper)\b/.test(h) ? 3 : /\bname\b/.test(h) ? 2 : 0;
    case 'grade':
      return /\b(grade|age|dob|birth|birthday)\b/.test(h) ? 2 : 0;
    case 'division':
      return /\b(division|league|program|group)\b/.test(h) ? 2 : 0;
    case 'parent_email':
      return !two && /\be ?mail\b/.test(h) ? (adult(h) ? 3 : 2) : 0;
    case 'parent_phone':
      return !two && /\b(phone|cell|mobile|tel)\b/.test(h) ? (adult(h) ? 3 : 2) : 0;
    case 'parent_name':
      return !two && adult(h) && !/\b(e ?mail|phone|cell|mobile|tel)\b/.test(h) ? 2 : 0;
    case 'parent2_email':
      return two && /\be ?mail\b/.test(h) ? 3 : 0;
    case 'parent2_phone':
      return two && /\b(phone|cell|mobile|tel)\b/.test(h) ? 3 : 0;
    case 'parent2_name':
      return two && adult(h) && !/\b(e ?mail|phone|cell|mobile|tel)\b/.test(h) ? 3 : 0;
    case 'rating':
      return /\b(rating|rank|skill|level|eval|evaluation|score)\b/.test(h) ? 2 : 0;
    case 'fee':
      return /\b(fee|fees|paid|payment|balance)\b/.test(h) ? 2 : 0;
    case 'requests':
      return /\b(request|requests|requested|teammate|friend|buddy|carpool)\b/.test(h) ? 2 : 0;
    case 'notes':
      return /\b(note|notes|comment|comments|medical|allergy|allergies)\b/.test(h) ? 2 : 0;
  }
}

/** A first guess at which column is which, from the words in the header row. No column is used twice. */
export function guessColumns(headers: string[]): ImportMap {
  const map = Object.fromEntries(IMPORT_FIELDS.map(([f]) => [f, -1])) as ImportMap;
  const taken = new Set<number>();
  const heads = headers.map(tidy);
  // The surest matches are settled first, so "Parent email" is not taken as the player's name.
  const pairs = IMPORT_FIELDS.flatMap(([f]) => heads.map((h, i) => ({ f, i, n: fit(f, h) }))).filter((p) => p.n > 0).sort((a, b) => b.n - a.n);
  for (const p of pairs) {
    if (map[p.f] !== -1 || taken.has(p.i)) continue;
    map[p.f] = p.i;
    taken.add(p.i);
  }
  return map;
}

/** One player as sent to be added. */
export type ImportRow = Record<Exclude<ImportField, 'first' | 'last'>, string>;
/** The rows under the header, each read through the map. A full name wins over a first and last name. */
export function readRows(rows: string[][], map: ImportMap): ImportRow[] {
  const at = (r: string[], f: ImportField) => (map[f] >= 0 ? (r[map[f]] ?? '').trim() : '');
  return rows.slice(1).map((r) => ({
    name: at(r, 'name') || `${at(r, 'first')} ${at(r, 'last')}`.trim(),
    grade: at(r, 'grade'), division: at(r, 'division'),
    parent_name: at(r, 'parent_name'), parent_email: at(r, 'parent_email'), parent_phone: at(r, 'parent_phone'),
    parent2_name: at(r, 'parent2_name'), parent2_email: at(r, 'parent2_email'), parent2_phone: at(r, 'parent2_phone'),
    rating: at(r, 'rating'), fee: at(r, 'fee'), requests: at(r, 'requests'), notes: at(r, 'notes'),
  }));
}
