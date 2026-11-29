// The score of a game between two of an organization's teams, and who said so.
//
// Three kinds of people can say what the score was:
//   - whoever runs the division enters it on the organization's schedule. That is official, and stands.
//   - a coach of either team keys it in from their own schedule, where the division lets coaches
//     submit scores.
//   - a coach who kept score on the scoring pad: the pad's final is their team's report, and
//     replaces anything that team typed.
// One team's report is taken as the score. When the two teams report different scores there is no
// score: the game is marked as disputed, the people who run the organization are told, and one of
// them settles it. The reasoning is in orgSchedule.js (`settle`); this file keeps the reports and
// writes the outcome onto the game.
import { all, db, get, run } from './db.js';
import { notify } from './notices.js';
import { settle } from './orgSchedule.js';

function addColumn(table, column, ddl) {
  const has = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
  if (!has) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}
/** Makes what this file keeps. Called once the organization's own tables are there (server/orgs.js). */
export function initScores() {
  // Where a game's score came from: '' none, 'reported' by a coach, 'disputed', or 'official'.
  addColumn('org_games', 'score_state', "TEXT NOT NULL DEFAULT ''");
  // Whether the coaches of a division's teams may submit scores.
  addColumn('org_leagues', 'coach_scores', 'INTEGER NOT NULL DEFAULT 1');
  db.exec(`
  CREATE TABLE IF NOT EXISTS org_game_scores (
    game_id INTEGER NOT NULL REFERENCES org_games(id) ON DELETE CASCADE,
    team_id INTEGER NOT NULL,
    source TEXT NOT NULL,               -- 'typed' | 'pad'
    user_id INTEGER, home INTEGER NOT NULL, away INTEGER NOT NULL, at TEXT NOT NULL,
    PRIMARY KEY (game_id, team_id, source)
  );
  `);
  // Scores entered before any of this were entered by whoever ran the division.
  run("UPDATE org_games SET score_state='official' WHERE score_state='' AND status='final' AND home_score IS NOT NULL AND away_score IS NOT NULL");
}

const nowIso = () => new Date().toISOString();
const pad = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const GAME = 'SELECT g.*, h.name AS home, a.name AS away FROM org_games g LEFT JOIN teams h ON h.id=g.home_team_id LEFT JOIN teams a ON a.id=g.away_team_id';
const score = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.min(999, Math.round(Number(v)))));

/** What each team has said about a game, as its managers see it: each team's standing report, pad over typed. */
export function reportsOf(gameId) {
  const rows = all('SELECT r.*, t.name AS team, u.name AS by FROM org_game_scores r LEFT JOIN teams t ON t.id=r.team_id LEFT JOIN users u ON u.id=r.user_id WHERE r.game_id=? ORDER BY r.at', gameId);
  const said = settle(null, rows).said ?? [];
  return said.map((r) => ({ team_id: r.team_id, team: r.team ?? 'Removed team', home: r.home, away: r.away, source: r.source, by: r.by ?? '', at: r.at }));
}
/** Forgets what the teams said about a game: for one put back on the schedule, or settled by its division. */
export const clearReports = (gameId) => run('DELETE FROM org_game_scores WHERE game_id=?', gameId);

const admins = (communityId) => all("SELECT user_id FROM community_members WHERE community_id=? AND status='active' AND role IN ('creator','admin')", communityId).map((m) => m.user_id);
const staffOf = (teamId) => all('SELECT user_id FROM team_staff WHERE team_id=?', teamId).map((s) => s.user_id);

/**
 * Takes a coach's report of a game's score and works out where that leaves the game. Returns
 * `{ error }`, or `{ state }` as it now stands. The other team's coaches are told the first time a
 * score is reported, and the organization's admins are told when the two teams disagree.
 */
export function reportScore({ gameId, teamId, userId, home, away, source = 'typed' }) {
  const g = get(`${GAME} WHERE g.id=?`, Number(gameId));
  if (!g) return { error: 'That game was not found.' };
  if (teamId !== g.home_team_id && teamId !== g.away_team_id) return { error: 'That team is not playing in this game.' };
  const league = get('SELECT name, coach_scores FROM org_leagues WHERE id=?', g.league_id);
  if (!league?.coach_scores) return { error: `Scores for ${league?.name ?? 'this division'} are entered by the people who run it.` };
  if (g.status !== 'scheduled' && g.status !== 'final') return { error: `This game was ${g.status}, so it has no score.` };
  if (g.score_state === 'official') return { error: 'The score of this game has been set by the people who run the division.' };
  if (g.date > today()) return { error: 'This game has not been played yet.' };
  const h = score(home);
  const a = score(away);
  if (h === null || a === null) return { error: 'Type both scores.' };
  run('INSERT INTO org_game_scores (game_id, team_id, source, user_id, home, away, at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(game_id, team_id, source) DO UPDATE SET user_id=excluded.user_id, home=excluded.home, away=excluded.away, at=excluded.at', g.id, teamId, source, userId, h, a, nowIso());

  const out = settle(null, all('SELECT * FROM org_game_scores WHERE game_id=?', g.id));
  if (out.state === 'disputed') run("UPDATE org_games SET status='scheduled', home_score=NULL, away_score=NULL, score_state='disputed' WHERE id=?", g.id);
  else run("UPDATE org_games SET status='final', home_score=?, away_score=?, score_state='reported' WHERE id=?", out.home, out.away, g.id);

  const line = (x) => `${g.home} ${x.home}, ${g.away} ${x.away}`;
  const mine = teamId === g.home_team_id ? g.home : g.away;
  if (out.state === 'disputed' && g.score_state !== 'disputed') {
    const [x, y] = reportsOf(g.id);
    for (const id of admins(g.community_id))
      notify(id, { kind: 'league-score', ref: `score-${g.id}`, link: `/communities/${g.community_id}?tab=schedule`, title: `Scores disagree: ${g.away} at ${g.home}`, body: `${x.team} reported ${line(x)}. ${y.team} reported ${line(y)}. Settle it on the schedule.` });
  } else if (out.state === 'reported' && g.score_state === '') {
    const other = teamId === g.home_team_id ? g.away_team_id : g.home_team_id;
    for (const id of staffOf(other).filter((x) => x !== userId))
      notify(id, { kind: 'league-score', ref: `score-${g.id}`, link: '/practices', title: `${mine} reported the score`, body: `${line(out)}. If that is not what you have, submit your score from the game on your schedule.` });
  }
  return { state: out.state };
}

/**
 * A game scored on the scoring pad has ended: when the plan it was scored on is a game between two
 * of an organization's teams, the pad's final is that team's report. The plan is matched to the
 * game by its team and its date; with two games that day it is not guessed at.
 */
export function reportFromPad(plan, us, them, userId) {
  if (!plan?.date) return;
  const games = all("SELECT * FROM org_games WHERE date=? AND (home_team_id=? OR away_team_id=?) AND status IN ('scheduled', 'final')", plan.date, plan.team_id, plan.team_id);
  if (games.length !== 1) return;
  const g = games[0];
  const atHome = g.home_team_id === plan.team_id;
  reportScore({ gameId: g.id, teamId: plan.team_id, userId, home: atHome ? us : them, away: atHome ? them : us, source: 'pad' });
}

/** A division game as one of its teams' coaches sees it on their schedule: the score so far, and whether they can submit one. */
export function leagueGameFor(gameId, teamId) {
  const g = get(`${GAME} WHERE g.id=?`, Number(gameId));
  if (!g) return null;
  const league = get('SELECT coach_scores FROM org_leagues WHERE id=?', g.league_id);
  const mine = reportsOf(g.id).find((r) => r.team_id === teamId) ?? null;
  return {
    id: g.id, community_id: g.community_id, home: g.home ?? 'Removed team', away: g.away ?? 'Removed team', at_home: g.home_team_id === teamId,
    status: g.status, home_score: g.home_score, away_score: g.away_score, score_state: g.score_state,
    can_report: !!league?.coach_scores && (g.status === 'scheduled' || g.status === 'final') && g.score_state !== 'official' && g.date <= today(),
    mine: mine ? { home: mine.home, away: mine.away, source: mine.source } : null,
  };
}
