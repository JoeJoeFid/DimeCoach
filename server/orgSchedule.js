// The parts of an organization's schedule and scores that are plain reasoning, kept apart from the
// database so they can be tested by themselves: what a game's score is from what was reported,
// which games clash for a coach, and which field and time each game of a day gets.

/**
 * What a game's score is, from what has been said about it.
 *
 * `official` is what someone who runs the division entered, or null. It always stands.
 * `reports` are what the two teams' coaches sent: `{ team_id, home, away, source, at }`, where
 * source is 'typed' (keyed in) or 'pad' (the final of a game scored on the scoring pad). A team's
 * pad score replaces what the same team typed. Of two reports from one team by the same route, the
 * later stands.
 *
 * Returns `{ state, home, away }`:
 *   'official'  the director's score
 *   'reported'  one team reported, or both did and agree
 *   'disputed'  the two teams reported different scores: there is no score until someone settles it
 *   ''          nothing has been said
 */
export function settle(official, reports) {
  if (official && official.home !== null && official.away !== null) return { state: 'official', home: official.home, away: official.away };
  const byTeam = new Map();
  for (const r of [...reports].sort((a, b) => String(a.at).localeCompare(String(b.at)))) {
    const had = byTeam.get(r.team_id);
    // The pad's final is the fuller record, so a typed score never replaces it.
    if (had && had.source === 'pad' && r.source !== 'pad') continue;
    byTeam.set(r.team_id, r);
  }
  const said = [...byTeam.values()];
  if (!said.length) return { state: '', home: null, away: null };
  const [a, b] = said;
  if (b && (a.home !== b.home || a.away !== b.away)) return { state: 'disputed', home: null, away: null, said };
  return { state: 'reported', home: a.home, away: a.away, said };
}

const minutes = (t) => {
  const [h, m] = String(t || '').split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
};
const clock = (n) => `${String(Math.floor(n / 60) % 24).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
/** Whether two games on the same day run into each other. A game with no time set clashes with nothing. */
export function overlaps(a, b) {
  const s1 = minutes(a.start_time);
  const s2 = minutes(b.start_time);
  if (a.date !== b.date || s1 === null || s2 === null) return false;
  return s1 < s2 + (b.duration_min || 60) && s2 < s1 + (a.duration_min || 60);
}

/**
 * Coaches with two games at once. `games` are `{ id, date, start_time, duration_min, home_team_id,
 * away_team_id }`; `coaches` maps a team's id to `[{ user_id, name }]`. Two teams of one coach
 * playing each other is one game, not a clash. Returns a map from a game's id to the names of the
 * coaches who are double-booked by it.
 */
export function coachClashes(games, coaches) {
  const out = new Map();
  const of = (g) => [...(coaches.get(g.home_team_id) ?? []), ...(coaches.get(g.away_team_id) ?? [])];
  for (let i = 0; i < games.length; i++)
    for (let j = i + 1; j < games.length; j++) {
      const a = games[i];
      const b = games[j];
      if (!overlaps(a, b)) continue;
      const theirs = new Map(of(b).map((x) => [x.user_id, x.name]));
      for (const x of of(a)) {
        if (!theirs.has(x.user_id)) continue;
        for (const g of [a, b]) out.set(g.id, [...new Set([...(out.get(g.id) ?? []), x.name])]);
      }
    }
  return out;
}

/**
 * The start times a day's fields offer, earliest first. `slots` are a venue's open hours on that
 * day of the week: `{ venue_id, start_time, end_time }`. Each is cut into games of `duration`
 * minutes, back to back; a last piece too short for a game is left out. Times already `taken`
 * (`{ venue_id, start_time }`, by other divisions' games that day) are not offered again.
 */
export function openings(slots, duration, taken = []) {
  const used = new Set(taken.map((t) => `${t.venue_id}@${t.start_time}`));
  const out = [];
  for (const s of slots) {
    const from = minutes(s.start_time);
    const to = minutes(s.end_time);
    if (from === null || to === null) continue;
    for (let t = from; t + duration <= to; t += duration) if (!used.has(`${s.venue_id}@${clock(t)}`)) out.push({ venue_id: s.venue_id, start_time: clock(t) });
  }
  return out.sort((a, b) => a.start_time.localeCompare(b.start_time) || a.venue_id - b.venue_id);
}
