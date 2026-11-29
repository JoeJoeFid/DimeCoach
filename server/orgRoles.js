// Roles in an organization that reach only part of it.
//
// The owner and the admins of an organization can do everything in all of it (community_members),
// and a coach can do what their place on a team allows (team_staff). Between the two there are
// people who look after one part of the tree and everything beneath it:
//
//   Organization > Program (a sport in a season) > Division > Team
//
//   program_director      one program: its divisions, teams, schedule and announcements
//   division_coordinator  one division: its teams, rosters, coaches, schedule and announcements
//
// A role here gives a list of powers, the same words the admins' powers go by (server/communities.js),
// and they hold at the node the role is on and at every node under it. Every check in the
// organization's routes goes through one question, `covers`, so what each role may do can be changed
// in the table below without touching the routes.
import { all, db, get, run } from './db.js';

db.exec(`
CREATE TABLE IF NOT EXISTS org_roles (
  id INTEGER PRIMARY KEY,
  community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,                 -- a key of SCOPED_ROLES
  scope TEXT NOT NULL,                -- 'program' (org_sports.id) | 'division' (org_leagues.id)
  scope_id INTEGER NOT NULL,
  added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (community_id, user_id, scope, scope_id)
);
CREATE INDEX IF NOT EXISTS idx_org_roles ON org_roles(community_id, user_id);
`);

export const SCOPED_ROLES = {
  program_director: { label: 'Program director', scope: 'program', powers: ['leagues', 'announce', 'rosters'] },
  division_coordinator: { label: 'Division coordinator', scope: 'division', powers: ['leagues', 'announce', 'rosters'] },
};

/**
 * Whether any of a person's roles gives a power at a place in the tree. `node` says where:
 * `{ program_id, division_id }`, either of which may be missing. A role on a program reaches the
 * program and every division in it; a role on a division reaches that division alone. A place that
 * names neither (a venue, a season, the list of coaches) is reached by no scoped role.
 */
export function covers(roles, power, node) {
  if (!node) return false;
  return roles.some((r) => {
    if (!SCOPED_ROLES[r.role]?.powers.includes(power)) return false;
    if (r.scope === 'program') return !!node.program_id && Number(node.program_id) === Number(r.scope_id);
    if (r.scope === 'division') return !!node.division_id && Number(node.division_id) === Number(r.scope_id);
    return false;
  });
}

export const scopedRoles = (communityId, userId) => all('SELECT role, scope, scope_id FROM org_roles WHERE community_id=? AND user_id=?', communityId, userId);

/** Where a division is in the tree: itself, and the program (its sport in its season) above it. */
export function divisionNode(communityId, leagueId) {
  const l = get('SELECT id, season_id, sport FROM org_leagues WHERE id=? AND community_id=?', Number(leagueId), communityId);
  if (!l) return null;
  const program = get('SELECT id FROM org_sports WHERE season_id=? AND lower(name)=lower(?)', l.season_id, l.sport);
  return { program_id: program?.id ?? 0, division_id: l.id };
}
/** Where a request is aimed, from the division, team, game or program it names. Null when it names none of them. */
export function nodeOfRequest(req, communityId) {
  const p = req.params || {};
  const leagueId =
    Number(p.leagueId) ||
    (p.teamId && get('SELECT league_id FROM teams WHERE id=? AND community_id=?', Number(p.teamId), communityId)?.league_id) ||
    (p.gameId && get('SELECT league_id FROM org_games WHERE id=? AND community_id=?', Number(p.gameId), communityId)?.league_id) ||
    Number(req.body?.league_id) ||
    0;
  if (leagueId) return divisionNode(communityId, leagueId);
  if (Number(p.sportId)) return { program_id: Number(p.sportId), division_id: 0 };
  return null;
}
/** Whether someone's scoped roles give them a power over one team. */
export function coversTeam(communityId, userId, power, teamId) {
  const roles = scopedRoles(communityId, userId);
  if (!roles.length) return false;
  const leagueId = get('SELECT league_id FROM teams WHERE id=? AND community_id=?', Number(teamId), communityId)?.league_id;
  return !!leagueId && covers(roles, power, divisionNode(communityId, leagueId));
}

/** Every scoped role in an organization, with who holds it and what it is on, for those who run it. */
export function rolesOut(communityId) {
  return all(
    `SELECT r.id, r.user_id, u.name, r.role, r.scope, r.scope_id,
            CASE r.scope WHEN 'program' THEN (SELECT sp.name || ', ' || se.name FROM org_sports sp JOIN org_seasons se ON se.id=sp.season_id WHERE sp.id=r.scope_id)
                         ELSE (SELECT name FROM org_leagues WHERE id=r.scope_id) END AS place
       FROM org_roles r JOIN users u ON u.id=r.user_id WHERE r.community_id=? ORDER BY r.scope DESC, u.name COLLATE NOCASE`,
    communityId,
  ).map((r) => ({ ...r, label: SCOPED_ROLES[r.role]?.label || r.role, place: r.place || '' }));
}

/** Gives someone a role on a program or a division. Returns an error to show, or '' when it is done. */
export function giveRole(communityId, { userId, role, scopeId, by }) {
  const def = SCOPED_ROLES[role];
  if (!def) return 'Choose a role.';
  const member = get("SELECT 1 AS ok FROM community_members WHERE community_id=? AND user_id=? AND status='active'", communityId, Number(userId));
  if (!member) return 'That person is not in this organization. Add them first.';
  const there = def.scope === 'program' ? get('SELECT 1 AS ok FROM org_sports WHERE id=? AND community_id=?', Number(scopeId), communityId) : get('SELECT 1 AS ok FROM org_leagues WHERE id=? AND community_id=?', Number(scopeId), communityId);
  if (!there) return def.scope === 'program' ? 'Choose the program this role is for.' : 'Choose the division this role is for.';
  run('INSERT INTO org_roles (community_id, user_id, role, scope, scope_id, added_by) VALUES (?,?,?,?,?,?) ON CONFLICT(community_id, user_id, scope, scope_id) DO UPDATE SET role=excluded.role', communityId, Number(userId), role, def.scope, Number(scopeId), by);
  return '';
}
export const takeRole = (communityId, roleId) => run('DELETE FROM org_roles WHERE id=? AND community_id=?', Number(roleId), communityId);
/** Roles on things that are gone, cleared when a program or a division is removed. */
export const clearRolesOn = (communityId, scope, scopeId) => run('DELETE FROM org_roles WHERE community_id=? AND scope=? AND scope_id=?', communityId, scope, Number(scopeId));
