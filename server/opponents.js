// The teams a team plays against. Every opponent named on one of the team's games is here without
// anyone adding it: the list is read from the games themselves. What a coach adds about one (where
// they are from, notes, their roster) is kept here under its name. One can also be added before
// there is a game against it.
import { all, db, get, run, tx } from './db.js';

db.exec(`
CREATE TABLE IF NOT EXISTS opponents (
  id INTEGER PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  home TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  players_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS opponents_team_name ON opponents (team_id, name COLLATE NOCASE);
`);

const str = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const parse = (json, fallback) => {
  try {
    return JSON.parse(json) ?? fallback;
  } catch {
    return fallback;
  }
};
const key = (name) => name.trim().toLowerCase();
/** A roster as it is kept: a number and a name on each line, with empty lines left out. */
const cleanPlayers = (list) =>
  (Array.isArray(list) ? list : [])
    .map((p) => ({ number: str(p?.number, 6), name: str(p?.name, 80) }))
    .filter((p) => p.number || p.name)
    .slice(0, 60);

/** The team's games that name an opponent, oldest first. */
const gamesOf = (teamId) =>
  all("SELECT id, date, game_json FROM plans WHERE team_id=? AND COALESCE(is_template, 0)=0 AND COALESCE(game_json, '') NOT IN ('', '{}') ORDER BY date, id", teamId)
    .map((p) => ({ id: p.id, date: p.date || '', opponent: str(parse(p.game_json, {}).opponent, 120) }))
    .filter((g) => g.opponent);

/** Every opponent of a team: the ones written down, and the ones only named on a game. */
function listFor(teamId) {
  const out = new Map();
  for (const o of all('SELECT * FROM opponents WHERE team_id=?', teamId)) out.set(key(o.name), { id: o.id, name: o.name, home: o.home, notes: o.notes, players: cleanPlayers(parse(o.players_json, [])), games: 0, last: '' });
  for (const g of gamesOf(teamId)) {
    const k = key(g.opponent);
    if (!out.has(k)) out.set(k, { id: null, name: g.opponent, home: '', notes: '', players: [], games: 0, last: '' });
    const o = out.get(k);
    o.games++;
    if (g.date > o.last) o.last = g.date;
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
}

export function mountOpponents(app, { ownTeam, notFound }) {
  app.get('/api/teams/:id/opponents', (req, res) => {
    const team = ownTeam(req, req.params.id);
    if (!team) return notFound(res);
    res.json(listFor(team.id));
  });
  // Saves what is known about one opponent. `was` is the name it had, when it is one from the list:
  // a new name is then also written into the team's games, so they still belong to it.
  app.put('/api/teams/:id/opponents', (req, res) => {
    const team = ownTeam(req, req.params.id);
    if (!team) return notFound(res);
    const name = str(req.body.name, 120);
    const was = str(req.body.was, 120);
    if (!name) return res.status(400).json({ error: 'Name the opponent.' });
    const list = listFor(team.id);
    const renamed = was && key(was) !== key(name);
    if ((!was || renamed) && list.some((o) => key(o.name) === key(name))) return res.status(400).json({ error: `${name} is already in your opponents.` });
    const home = str(req.body.home, 120);
    const notes = String(req.body.notes ?? '').trim().slice(0, 4000);
    const players = JSON.stringify(cleanPlayers(req.body.players));
    tx(() => {
      const row = was ? get('SELECT id FROM opponents WHERE team_id=? AND name=? COLLATE NOCASE', team.id, was) : null;
      if (row) run('UPDATE opponents SET name=?, home=?, notes=?, players_json=? WHERE id=?', name, home, notes, players, row.id);
      else run('INSERT INTO opponents (team_id, name, home, notes, players_json) VALUES (?,?,?,?,?)', team.id, name, home, notes, players);
      if (was && was !== name)
        for (const g of gamesOf(team.id).filter((x) => key(x.opponent) === key(was))) {
          const plan = get('SELECT game_json FROM plans WHERE id=?', g.id);
          run('UPDATE plans SET game_json=? WHERE id=?', JSON.stringify({ ...parse(plan.game_json, {}), opponent: name }), g.id);
        }
    });
    res.json(listFor(team.id));
  });
  // Takes away what was written about an opponent. One that is still named on a game stays in the list, with nothing known about it.
  app.delete('/api/teams/:id/opponents/:oid', (req, res) => {
    const team = ownTeam(req, req.params.id);
    if (!team) return notFound(res);
    run('DELETE FROM opponents WHERE id=? AND team_id=?', Number(req.params.oid) || 0, team.id);
    res.json(listFor(team.id));
  });
}
