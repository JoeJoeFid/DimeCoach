// Deleted teams.
//
// Deleting a team does not remove it at once. It is marked as deleted, which takes it out of sight
// for everyone straight away (see hideDeletedTeams in db.js): its coaches, its helpers, the families
// who follow it, and its organization, where its place in its division is free again. The room its
// uploads took is given back the same moment. Thirty days later it is really removed, with all that
// was only ever its own. Until then the system administrator, and nobody else, can bring it back.
//
// What is a team's own, and goes with it: its roster, practices, games, homework, notes on players,
// game video and clips, and the people on its lists. An uploaded picture or video goes only when
// this team is the one place it was used. Drills, plays, categories and anything shared with
// another team belong to the account, and stay.
import { raw } from './db.js';
import { teamOnlyFiles } from './teamFiles.js';
import { deleteUpload } from './images.js';
import { removeStreamFiles } from './streams.js';

export const KEEP_DAYS = 30;
const DAY = 86_400_000;
const count = (sql, ...p) => raw.get(sql, ...p)?.n ?? 0;
/** What deleting a team takes with it, counted, for the question that is asked first. */
export function deletionSummary(team) {
  const files = teamOnlyFiles(team);
  const plans = (where) => count(`SELECT COUNT(*) AS n FROM plans WHERE team_id=? AND ${where}`, team.id);
  const has = (table) => !!raw.get("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=?", table);
  return {
    name: team.name,
    keep_days: KEEP_DAYS,
    players: count('SELECT COUNT(*) AS n FROM players WHERE team_id=?', team.id),
    practices: plans("kind='practice' AND is_template=0 AND COALESCE(is_game,0)=0"),
    games: plans('is_template=0 AND COALESCE(is_game,0)=1'),
    homework: plans("kind='homework' AND is_template=0"),
    templates: plans('is_template=1'),
    notes: has('player_checkins') ? count('SELECT COUNT(*) AS n FROM player_checkins WHERE team_id=?', team.id) : 0,
    videos: has('streams') ? count("SELECT COUNT(*) AS n FROM streams WHERE team_id=? AND status='ended' AND saved=1", team.id) : 0,
    followers: has('team_contacts') ? count('SELECT COUNT(*) AS n FROM team_contacts WHERE team_id=?', team.id) : 0,
    helpers: has('team_staff') ? count('SELECT COUNT(*) AS n FROM team_staff WHERE team_id=?', team.id) : 0,
    files: files.ids.length,
    file_bytes: files.bytes,
  };
}

/** Marks a team as deleted. From this moment nobody can reach it. */
export function softDelete(team, userId) {
  raw.run('UPDATE teams SET deleted_at=?, deleted_by=? WHERE id=? AND deleted_at IS NULL', new Date().toISOString(), userId ?? null, team.id);
}

/** Every deleted team that can still be brought back, for the system administrator. */
export function deletedTeams() {
  return raw
    .all(
      `SELECT t.id, t.name, t.season, t.deleted_at, COALESCE(NULLIF(t.sport_label, ''), (SELECT name FROM sports WHERE id=t.sport_id), '') AS sport,
              (SELECT name FROM users WHERE id=t.deleted_by) AS deleted_by,
              (SELECT u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.owner_id=t.owner_id AND m.role='owner' ORDER BY u.id LIMIT 1) AS owner,
              (SELECT name FROM communities WHERE id=t.community_id) AS organization,
              (SELECT COUNT(*) FROM players WHERE team_id=t.id) AS players
         FROM teams t WHERE t.deleted_at IS NOT NULL ORDER BY t.deleted_at DESC`,
    )
    .map((t) => ({ ...t, deleted_by: t.deleted_by || '', owner: t.owner || '', organization: t.organization || '', days_left: Math.max(0, Math.ceil((Date.parse(t.deleted_at) + KEEP_DAYS * DAY - Date.now()) / DAY)) }));
}

/** Brings a deleted team back, as it was. False when there is no such team to bring back. */
export function restoreTeam(teamId) {
  return raw.run('UPDATE teams SET deleted_at=NULL, deleted_by=NULL WHERE id=? AND deleted_at IS NOT NULL', teamId).changes > 0;
}

/** Removes a deleted team for good: everything that hangs off it, and the uploads that were only its own. */
function purge(team) {
  const files = teamOnlyFiles(team);
  const streams = raw.get("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='streams'") ? raw.all('SELECT id FROM streams WHERE team_id=?', team.id) : [];
  raw.run('DELETE FROM teams WHERE id=?', team.id);
  for (const s of streams) removeStreamFiles(s.id);
  for (const id of files.resource_rows) raw.run('DELETE FROM resources WHERE id=?', id);
  for (const id of files.ids) {
    deleteUpload(id, team.owner_id);
    raw.run('DELETE FROM resource_tags WHERE owner_id=? AND res_key=?', team.owner_id, `file:${id}`);
  }
  raw.run('DELETE FROM resource_teams WHERE owner_id=? AND team_id=?', team.owner_id, team.id);
}
/** Removes every team that was deleted more than thirty days ago. */
export function purgeOld() {
  const before = new Date(Date.now() - KEEP_DAYS * DAY).toISOString();
  for (const team of raw.all('SELECT * FROM teams WHERE deleted_at IS NOT NULL AND deleted_at < ?', before)) {
    try {
      purge(team);
    } catch (e) {
      console.error(`Could not remove the deleted team ${team.id}:`, e);
    }
  }
}
/** Looks for teams whose thirty days are up: once the server has started, then every six hours. */
export function watchDeletedTeams() {
  setTimeout(purgeOld, 60_000).unref();
  setInterval(purgeOld, 6 * 3_600_000).unref();
}
