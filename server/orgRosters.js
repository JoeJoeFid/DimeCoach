// The parts of putting players on an organization's list and on its teams that are plain
// arithmetic, kept apart from the database so they can be tested by themselves:
// telling when two rows are the same player, and dealing players out to teams evenly.

/** A name as it is compared: lower case, no accents or punctuation, single spaces. "O'Neil,  Sam" and "oneil sam" are the same. */
export function nameKey(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
/** The same, and "Brooks, Aiden" reads as "Aiden Brooks". */
export function playerKey(name) {
  const s = String(name ?? '');
  const parts = s.split(',');
  return nameKey(parts.length === 2 ? `${parts[1]} ${parts[0]}` : s);
}
const emailKey = (e) => String(e ?? '').trim().toLowerCase();

/**
 * Sorts rows coming in from a spreadsheet into the ones to add and the ones that look like a
 * player already there. A row matches a player of the same name when they share a guardian's email
 * address, or when either has none to compare and they are not in two different divisions. A
 * second row for the same player inside the file itself is caught the same way.
 *
 * `rows` and `existing` are `{ name, league_id, parent_email, parent2_email }`; existing ones also
 * have an `id`. Returns `{ fresh: [row], doubles: [{ row, match }] }`, rows in the order they came.
 */
export function sortDuplicates(rows, existing) {
  const byName = new Map();
  const note = (p) => {
    const k = playerKey(p.name);
    if (k) byName.set(k, [...(byName.get(k) ?? []), p]);
  };
  existing.forEach(note);
  const fresh = [];
  const doubles = [];
  for (const row of rows) {
    const emails = [emailKey(row.parent_email), emailKey(row.parent2_email)].filter(Boolean);
    const match = (byName.get(playerKey(row.name)) ?? []).find((p) => {
      const theirs = [emailKey(p.parent_email), emailKey(p.parent2_email)].filter(Boolean);
      if (emails.length && theirs.length) return emails.some((e) => theirs.includes(e));
      return !row.league_id || !p.league_id || Number(row.league_id) === Number(p.league_id);
    });
    if (match) doubles.push({ row, match });
    else {
      fresh.push(row);
      note(row);
    }
  }
  return { fresh, doubles };
}

/**
 * Deals a pool of players out to teams. Each goes to the team with the fewest players that is
 * still under the ideal size; between teams of the same size, to the one whose players' ratings
 * add up to the least. The strongest are dealt first, so the top players are spread before the
 * rest fill in. A player with no rating counts as the middle one, 3.
 *
 * `pool` is `[{ id, rating }]` in the order to break ties (shuffle it first for a random deal).
 * `teams` is `[{ id, size, rating }]`: how many each has now and what their ratings add up to.
 * With every team at the ideal size, `extras: 'spread'` keeps dealing and 'wait' stops.
 * Returns `{ moves: [{ id, team_id }], waiting: [id], teams }` with the teams as they end up.
 */
export function deal(pool, teams, { ideal, extras = 'spread' }) {
  const worth = (r) => (Number(r) >= 1 && Number(r) <= 5 ? Number(r) : 3);
  const ts = teams.map((t) => ({ id: t.id, size: t.size, rating: t.rating || 0 }));
  const moves = [];
  const waiting = [];
  const order = pool.map((p, i) => ({ p, i })).sort((a, b) => worth(b.p.rating) - worth(a.p.rating) || a.i - b.i);
  for (const { p } of order) {
    const open = ts.filter((t) => t.size < ideal);
    const choices = open.length ? open : extras === 'spread' ? ts : [];
    if (!choices.length) {
      waiting.push(p.id);
      continue;
    }
    const team = choices.reduce((best, t) => (t.size < best.size || (t.size === best.size && t.rating < best.rating) ? t : best));
    team.size++;
    team.rating += worth(p.rating);
    moves.push({ id: p.id, team_id: team.id });
  }
  return { moves, waiting, teams: ts };
}
