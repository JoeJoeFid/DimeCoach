// Invitations asked for from a team's page. Anyone on the page can ask for someone to be invited:
// they give a name, an email address and what the person is to the team. Nothing is sent until a
// coach of the team says yes. Then the person is put on the team's list of parents, family and
// friends and emailed the way in, exactly as when a coach adds them. A no only takes the request away.
import { all, db, get, run } from './db.js';
import { inviteFamily } from './contacts.js';
import { slugOf } from './family.js';
import { coachesOfTeam } from './inbox.js';
import { publicBase } from './invites.js';
import { poke } from './live.js';
import { notify } from './notices.js';

db.exec(`
CREATE TABLE IF NOT EXISTS team_invite_asks (
  id INTEGER PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name TEXT NOT NULL, email TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'parent',            -- 'parent' | 'family' | 'friend'
  player_ids_json TEXT NOT NULL DEFAULT '[]',
  by_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_team_invite_asks ON team_invite_asks(team_id);
`);

const KINDS = ['parent', 'family', 'friend'];
const AS = { parent: 'a parent', family: 'family', friend: 'a friend of the team' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WAITING_MOST = 10;
const str = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const ids = (json) => {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.map(Number) : [];
  } catch {
    return [];
  }
};
const kidsOf = (ask) => {
  const want = new Set(ids(ask.player_ids_json));
  return all('SELECT id, name FROM players WHERE team_id=? AND active=1 ORDER BY name COLLATE NOCASE', ask.team_id).filter((p) => want.has(p.id)).map((p) => p.name);
};
/** "a parent of Sam and Alex", "a friend of the team". */
const asWhat = (ask) => {
  const kids = ask.kind === 'friend' ? [] : kidsOf(ask);
  return `${AS[ask.kind] || AS.friend}${kids.length ? ` of ${kids.join(' and ')}` : ''}`;
};
const REF = (id) => `ask-${id}`;
/** Takes the question out of every coach's Messages once it is answered, or taken back. */
function clearQuestion(askId) {
  const who = all("SELECT DISTINCT user_id FROM notices WHERE kind='invite-ask' AND ref=?", REF(askId)).map((r) => r.user_id);
  run("DELETE FROM notices WHERE kind='invite-ask' AND ref=?", REF(askId));
  if (who.length) poke(who);
}

/** What one person has asked for on a team that no coach has answered yet. */
export const asksBy = (teamId, userId) =>
  all('SELECT * FROM team_invite_asks WHERE team_id=? AND by_user=? ORDER BY id', teamId, userId).map((a) => ({ id: a.id, name: a.name, email: a.email, as: asWhat(a), at: a.created_at }));

/**
 * Asks for someone to be invited. `own` is the asker's own players on the team, the only ones the
 * new person can be tied to from here. Answers with what is wrong, or nothing.
 */
export function addAsk(team, user, own, b) {
  const name = str(b?.name, 120);
  const email = str(b?.email, 200).toLowerCase();
  if (!name) return 'Type their name.';
  if (!EMAIL.test(email)) return 'Type their email address.';
  if (email === String(user.email || '').toLowerCase()) return 'That is your own email address.';
  const kind = KINDS.includes(b?.kind) ? b.kind : '';
  if (!kind) return 'Choose what they are to the team.';
  if (get('SELECT 1 AS ok FROM team_contacts WHERE team_id=? AND lower(email)=?', team.id, email)) return `${name} is already on the team's list.`;
  if (get('SELECT 1 AS ok FROM team_invite_asks WHERE team_id=? AND email=?', team.id, email)) return `An invitation for ${name} is already waiting for a coach to approve it.`;
  if (get('SELECT COUNT(*) AS n FROM team_invite_asks WHERE team_id=? AND by_user=?', team.id, user.id).n >= WAITING_MOST) return 'You have a lot of invitations waiting for a coach. Wait for those to be answered first.';
  const asked = new Set((Array.isArray(b.player_ids) ? b.player_ids : []).map(Number));
  const players = kind === 'friend' ? [] : own.filter((p) => asked.has(p.id)).map((p) => p.id);
  const id = Number(run('INSERT INTO team_invite_asks (team_id, name, email, kind, player_ids_json, by_user, created_at) VALUES (?,?,?,?,?,?,?)', team.id, name, email, kind, JSON.stringify(players), user.id, new Date().toISOString()).lastInsertRowid);
  const ask = get('SELECT * FROM team_invite_asks WHERE id=?', id);
  const told = new Set();
  for (const c of coachesOfTeam(team)) {
    if (c.id === user.id || told.has(c.id)) continue;
    told.add(c.id);
    notify(c.id, { kind: 'invite-ask', ref: REF(id), title: `${user.name} wants to invite ${name} to ${team.name}`, body: `${name} is being invited to join ${team.name} as ${asWhat(ask)}. Do you approve?`, link: `/go/asks/${team.id}` });
  }
  return '';
}
/** The asker takes their own request back. */
export function cancelAsk(teamId, userId, askId) {
  if (run('DELETE FROM team_invite_asks WHERE id=? AND team_id=? AND by_user=?', Number(askId) || 0, teamId, userId).changes) clearQuestion(Number(askId));
}

/** Everything waiting on a team, as its coaches are asked it. */
const asksOf = (team) =>
  all('SELECT a.*, u.name AS by_name FROM team_invite_asks a JOIN users u ON u.id=a.by_user WHERE a.team_id=? ORDER BY a.id', team.id).map((a) => ({
    id: a.id, name: a.name, email: a.email, as: asWhat(a), by: a.by_name, at: a.created_at,
  }));

export function mountInviteAsks(app) {
  const enter = (req, res) => {
    const team = get('SELECT * FROM teams WHERE id=? AND owner_id=?', Number(req.params.id), req.ownerId);
    if (!team) res.status(404).json({ error: 'Not found' });
    return team;
  };
  app.get('/api/teams/:id/invite-asks', (req, res) => {
    const team = enter(req, res);
    if (team) res.json({ asks: asksOf(team) });
  });
  // A coach answers one: yes puts the person on the team's list and emails them the way in.
  app.post('/api/teams/:id/invite-asks/:askId', async (req, res) => {
    const team = enter(req, res);
    if (!team) return;
    const ask = get('SELECT * FROM team_invite_asks WHERE id=? AND team_id=?', Number(req.params.askId) || 0, team.id);
    // Another coach got there first, or it was taken back.
    if (!ask) return res.json({ asks: asksOf(team), said: 'That one has already been answered.' });
    const portal = `/portal/${slugOf(team)}`;
    let said = '';
    if (req.body.approve !== true) {
      said = `${ask.name} was not invited.`;
      notify(ask.by_user, { kind: 'team', title: `Your invitation for ${ask.name} was not approved`, body: `${req.user.name} did not approve inviting ${ask.name} to ${team.name}. Nothing was sent to them.`, link: portal });
    } else if (get('SELECT 1 AS ok FROM team_contacts WHERE team_id=? AND lower(email)=?', team.id, ask.email)) {
      said = `${ask.name} is already on the team's list.`;
    } else {
      const account = get("SELECT id FROM users WHERE lower(email)=? AND status='active'", ask.email);
      const known = new Set(all('SELECT id FROM players WHERE team_id=?', team.id).map((p) => p.id));
      const contactId = Number(
        run('INSERT INTO team_contacts (team_id, name, email, kind, player_ids_json, user_id) VALUES (?,?,?,?,?,?)', team.id, ask.name, ask.email, ask.kind, JSON.stringify(ids(ask.player_ids_json).filter((p) => known.has(p))), account?.id ?? null).lastInsertRowid,
      );
      const asker = get('SELECT name FROM users WHERE id=?', ask.by_user)?.name || '';
      const r = await inviteFamily({ user: req.user, base: publicBase(req), team, contact: get('SELECT * FROM team_contacts WHERE id=?', contactId), askedBy: asker });
      said = r.ok ? `${ask.name} was added and sent an invitation.` : `${ask.name} was added to the team's list, but the invitation was not sent: ${r.error}`;
      notify(ask.by_user, { kind: 'team', title: `Your invitation for ${ask.name} was approved`, body: r.ok ? `${req.user.name} approved it, and ${ask.name} was emailed an invitation to ${team.name}.` : `${req.user.name} approved it, and ${ask.name} is on the list of ${team.name}.`, link: portal });
    }
    run('DELETE FROM team_invite_asks WHERE id=?', ask.id);
    clearQuestion(ask.id);
    res.json({ asks: asksOf(team), said });
  });
}
