// Writing one message to many families and coaches: the words that stand in for each reader's
// own details, bringing a household's children together into one message, and the messages an
// organization can start from. Nothing here touches the database, so it can be tested by itself.

/** What can be dropped into a message, written in it as "[Player name]", and what is said when a reader has none. */
export const MERGE_FIELDS = [
  { key: 'player', label: 'Player name', none: 'your player' },
  { key: 'team', label: 'Team name', none: 'their team' },
  { key: 'coach', label: 'Coach name', none: 'your coach' },
  { key: 'first_game', label: 'First game', none: 'still to be set' },
  { key: 'guardian', label: 'Guardian name', none: 'there' },
];

/** Several names as they are said: "A", "A and B", "A, B and C". The same name twice is said once. */
export function listed(names) {
  const list = [...new Set(names.map((n) => String(n ?? '').trim()).filter(Boolean))];
  if (list.length <= 1) return list[0] ?? '';
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/** A message with each "[Field name]" in it replaced by this reader's own. The brackets are read loosely: any capitals, any spacing. */
export function fillMerge(text, values = {}) {
  let out = String(text ?? '');
  for (const f of MERGE_FIELDS) {
    const pattern = new RegExp(`\\[\\s*${f.label.replace(/\s+/g, '\\s+')}\\s*\\]`, 'gi');
    out = out.replace(pattern, () => String(values[f.key] ?? '').trim() || f.none);
  }
  return out;
}

/**
 * One message a household, however many of its children are in what was chosen. `rows` are one for
 * each guardian of each player: `{ email, name, player, team, coach, first_game, user_id }`. Rows
 * with the same email address become one reader, whose message names all their players, and their
 * teams and coaches where those differ.
 */
export function households(rows) {
  const by = new Map();
  for (const r of rows) {
    const key = String(r.email ?? '').trim().toLowerCase();
    if (!key) continue;
    const h = by.get(key) ?? { email: key, name: '', user_id: null, players: [], teams: [], coaches: [], games: [] };
    h.name ||= String(r.name ?? '').trim();
    h.user_id ??= r.user_id ?? null;
    h.players.push(r.player);
    h.teams.push(r.team);
    h.coaches.push(r.coach);
    if (r.first_game) h.games.push(r.first_game);
    by.set(key, h);
  }
  return [...by.values()].map((h) => ({
    email: h.email, name: h.name, user_id: h.user_id,
    values: { guardian: h.name, player: listed(h.players), team: listed(h.teams), coach: listed(h.coaches), first_game: [...new Set(h.games)].length === 1 ? h.games[0] : '' },
  }));
}

/** Messages to start from. `[Brackets]` are filled in for each reader. */
export const TEMPLATES = [
  {
    key: 'welcome', label: 'Season welcome', subject: 'Welcome to the season',
    body: 'Hi [Guardian name],\n\nWelcome to the season. [Player name] is on [Team name] with Coach [Coach name]. The first game is [First game].\n\nYour coach will send practice times soon. Reply to this message with any questions.\n\nSee you there,',
  },
  {
    key: 'cancelled', label: 'Game cancelled', subject: 'Game cancelled',
    body: 'Hi [Guardian name],\n\nThe game for [Team name] has been cancelled. We will let you know as soon as it is rescheduled.\n\nSorry for the short notice,',
  },
  {
    key: 'change', label: 'Schedule change', subject: 'A change to the schedule',
    body: 'Hi [Guardian name],\n\nThere is a change to the schedule for [Team name]. Please check the new time and place below.\n\nThank you,',
  },
  {
    key: 'fee', label: 'Fee reminder', subject: 'A reminder about the registration fee',
    body: 'Hi [Guardian name],\n\nOur records show the registration fee for [Player name] has not been paid yet. If you have already paid, thank you, and please ignore this.\n\nReply to this message if you have any questions or need help with the fee.\n\nThank you,',
  },
];
