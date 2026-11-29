// Sign-ups: the players an organization has for a season, before and after they are on a team.
//
// A player gets on the list in one of two ways: a parent fills in the season's sign-up form, which
// anyone with its link can open, or a manager types them in. Each belongs to a season and usually
// to a division. From there a manager puts them on teams, by hand or by having the division's
// waiting players dealt out evenly.
//
// A third way in is a spreadsheet: its rows are sent here already read, and the ones that look like
// a player already on the list are held back for the manager to look at.
//
// A division's teams start as a draft. While it is one, putting a player on a team is only a note
// on this list: nothing reaches the coach's roster or the families, and the manager can move people
// about freely. Publishing the division writes every placing to the rosters at once. From then on
// being on a team means being on that team's roster: placing a player adds them to the roster the
// coach sees, moving them moves that roster line, and taking them off removes it. A player a
// manager placed by hand is never moved by the automatic placing. One it placed can be dealt again.
//
// A player's guardians are the same people a coach has on the team's list of parents: once the
// player is on a published team, each guardian with an email address is on that list, tied to the
// player, and follows them from team to team.
//
// Parents' contact details and notes are shown only to admins who may see rosters.
import crypto from 'node:crypto';
import { all, db, get, run, tx } from './db.js';
import { can } from './communities.js';
import { inviteFamily } from './contacts.js';
import { publicBase } from './invites.js';
import { mailerStatus } from './mailer.js';
import { notify } from './notices.js';
import { deal, playerKey, sortDuplicates } from './orgRosters.js';
import { UNIFORM_SIZES, cleanForm, readSignup } from './orgForm.js';

const str = (v, max = 200) => String(v ?? '').slice(0, max).trim();
const nowIso = () => new Date().toISOString();
const lastId = (r) => Number(r.lastInsertRowid);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** The most players one season can hold, so a form left open cannot fill the disk. */
const SEASON_MAX = 3000;
/** Sign-ups one address may send in an hour through the public form. */
const FORM_LIMIT = 12;

let ready = false;
function ensureSchema() {
  if (ready) return;
  db.exec(`
CREATE TABLE IF NOT EXISTS org_signups (
  id INTEGER PRIMARY KEY,
  community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  season_id INTEGER NOT NULL REFERENCES org_seasons(id) ON DELETE CASCADE,
  league_id INTEGER REFERENCES org_leagues(id) ON DELETE SET NULL,
  name TEXT NOT NULL, grade TEXT NOT NULL DEFAULT '',
  parent_name TEXT NOT NULL DEFAULT '', parent_email TEXT NOT NULL DEFAULT '', parent_phone TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'admin',
  team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  placed TEXT NOT NULL DEFAULT '',
  player_id INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_org_signups_season ON org_signups(season_id);
`);
  const cols = db.prepare('PRAGMA table_info(org_seasons)').all().map((c) => c.name);
  if (!cols.includes('signup_open')) db.exec('ALTER TABLE org_seasons ADD COLUMN signup_open INTEGER DEFAULT 0');
  if (!cols.includes('signup_code')) db.exec("ALTER TABLE org_seasons ADD COLUMN signup_code TEXT DEFAULT ''");
  // A second parent or guardian, and the line they have among the team's parents once the player is on a team.
  const mine = db.prepare('PRAGMA table_info(org_signups)').all().map((c) => c.name);
  for (const col of ['parent2_name', 'parent2_email', 'parent2_phone']) if (!mine.includes(col)) db.exec(`ALTER TABLE org_signups ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`);
  if (!mine.includes('contact_id')) db.exec('ALTER TABLE org_signups ADD COLUMN contact_id INTEGER');
  // The first guardian's line among the team's parents, as contact_id is the second's.
  if (!mine.includes('contact1_id')) db.exec('ALTER TABLE org_signups ADD COLUMN contact1_id INTEGER');
  // What the family owes, kept by hand: 'unpaid' | 'paid' | 'waived'. A rating from 1 to 5 for balancing teams,
  // or none. And what was asked for: a teammate, a coach, a team.
  if (!mine.includes('fee')) db.exec("ALTER TABLE org_signups ADD COLUMN fee TEXT NOT NULL DEFAULT 'unpaid'");
  if (!mine.includes('rating')) db.exec('ALTER TABLE org_signups ADD COLUMN rating INTEGER');
  if (!mine.includes('requests')) db.exec("ALTER TABLE org_signups ADD COLUMN requests TEXT NOT NULL DEFAULT ''");
  // What a family answered that has no column of its own (server/orgForm.js), and whether they signed up
  // after their division was full: on its waitlist until a manager makes room.
  if (!mine.includes('answers_json')) db.exec("ALTER TABLE org_signups ADD COLUMN answers_json TEXT NOT NULL DEFAULT '{}'");
  if (!mine.includes('waitlist')) db.exec('ALTER TABLE org_signups ADD COLUMN waitlist INTEGER NOT NULL DEFAULT 0');
  // Done once, when the sign-up form became a program's own: a season with one sport hands its link and
  // whether it is open to that program, so the link families already have still works. A season with
  // several sports keeps its old link, which still takes sign-ups for all of them, until it is closed.
  if (!get("SELECT 1 AS ok FROM system_settings WHERE key='org_forms_by_program'")) {
    for (const season of all("SELECT * FROM org_seasons WHERE COALESCE(signup_code, '')<>''")) {
      const programs = all('SELECT id FROM org_sports WHERE season_id=?', season.id);
      if (programs.length !== 1) continue;
      run('UPDATE org_sports SET signup_code=?, signup_open=? WHERE id=?', season.signup_code, season.signup_open ? 1 : 0, programs[0].id);
      run("UPDATE org_seasons SET signup_code='', signup_open=0 WHERE id=?", season.id);
    }
    run("INSERT INTO system_settings (key, value) VALUES ('org_forms_by_program', '1')");
  }
  // Done once, when registrations became a list: a program whose form is open, was changed, or has sign-ups already has one.
  if (!get("SELECT 1 AS ok FROM system_settings WHERE key='org_registrations_made'")) {
    run(`UPDATE org_sports SET signup_made=1 WHERE signup_open=1 OR form_json NOT IN ('{}', '')
           OR EXISTS (SELECT 1 FROM org_signups g JOIN org_leagues l ON l.id=g.league_id WHERE l.season_id=org_sports.season_id AND lower(l.sport)=lower(org_sports.name))`);
    run("INSERT INTO system_settings (key, value) VALUES ('org_registrations_made', '1')");
  }
  // Done once, when a division's teams became a draft until published: every division that already had players on rosters is published.
  if (!get("SELECT 1 AS ok FROM system_settings WHERE key='org_rosters_published'")) {
    run("UPDATE org_leagues SET published_at=? WHERE id IN (SELECT DISTINCT league_id FROM org_signups WHERE player_id IS NOT NULL AND league_id IS NOT NULL)", nowIso());
    run("INSERT INTO system_settings (key, value) VALUES ('org_rosters_published', '1')");
  }
  ready = true;
}

/**
 * Brings the list back in line with the rosters. A player whose roster line is gone, because a
 * coach removed them or the team was deleted, is waiting for a team again.
 */
function reconcile(communityId) {
  for (const g of all(
    `SELECT id FROM org_signups WHERE community_id=? AND (contact_id IS NOT NULL OR contact1_id IS NOT NULL)
        AND (team_id IS NULL OR player_id IS NULL OR player_id NOT IN (SELECT id FROM players WHERE team_id=org_signups.team_id))`,
    communityId,
  ))
    syncParents(g.id, null, null);
  // In a draft division a placing has no roster line yet, and is left alone unless its team is gone.
  run(
    `UPDATE org_signups SET team_id=NULL, placed='', player_id=NULL
      WHERE community_id=? AND (placed<>'' OR player_id IS NOT NULL)
        AND (team_id IS NULL OR ((player_id IS NULL OR player_id NOT IN (SELECT id FROM players WHERE team_id=org_signups.team_id)) AND ${PUBLISHED}))`,
    communityId,
  );
}
/** Whether the division a player is in has had its teams published. */
const PUBLISHED = "COALESCE((SELECT published_at FROM org_leagues WHERE id=org_signups.league_id), '')<>''";
const isDraft = (leagueId) => !get('SELECT published_at FROM org_leagues WHERE id=?', leagueId)?.published_at;

/** How many players are waiting for a team in the seasons still running. */
export function waitingCount(communityId) {
  ensureSchema();
  reconcile(communityId);
  return get('SELECT COUNT(*) AS n FROM org_signups g JOIN org_seasons s ON s.id=g.season_id WHERE g.community_id=? AND s.archived=0 AND g.team_id IS NULL AND g.waitlist=0', communityId).n;
}
/** Whether a season has anyone signed up, which keeps it from being deleted. */
export function seasonHasSignups(seasonId) {
  ensureSchema();
  return !!get('SELECT 1 AS ok FROM org_signups WHERE season_id=?', seasonId);
}

const idsOf = (json) => {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.map(Number) : [];
  } catch {
    return [];
  }
};
/** Takes a player off a guardian's line among a team's parents. A guardian with no player left on the team comes off its list: an empty line would stand for the whole team. */
function detach(contactId, playerId) {
  const c = contactId ? get('SELECT * FROM team_contacts WHERE id=?', contactId) : null;
  if (!c) return;
  const left = idsOf(c.player_ids_json).filter((id) => id !== playerId);
  if (left.length) run('UPDATE team_contacts SET player_ids_json=? WHERE id=?', JSON.stringify(left), c.id);
  else run('DELETE FROM team_contacts WHERE id=?', c.id);
}
/** Puts a guardian on a team's list of parents, tied to the player. Someone already there by that address (a sibling's parent) gets the player added to their line. */
function attach(teamId, playerId, name, email) {
  if (!name && !email) return null;
  const same = email ? get("SELECT * FROM team_contacts WHERE team_id=? AND lower(email)=? AND kind='parent' ORDER BY id LIMIT 1", teamId, email) : null;
  if (!same) return lastId(run("INSERT INTO team_contacts (team_id, name, email, kind, player_ids_json) VALUES (?,?,?,'parent',?)", teamId, name || email, email, JSON.stringify([playerId])));
  const ids = idsOf(same.player_ids_json);
  // A line with no players named is for the whole team already, and is not ours to narrow.
  if (!ids.length) return null;
  if (!ids.includes(playerId)) run('UPDATE team_contacts SET player_ids_json=? WHERE id=?', JSON.stringify([...ids, playerId]), same.id);
  return same.id;
}
/**
 * Keeps a player's guardians on the list of parents of the team the player is on, and off any
 * other. The first needs an email address to be there (the roster line itself carries their name
 * and phone); the second is there with a name alone, as the roster has no other place for them.
 */
function syncParents(signupId, teamId, playerId) {
  const g = get('SELECT * FROM org_signups WHERE id=?', signupId);
  detach(g.contact1_id, g.player_id ?? playerId);
  detach(g.contact_id, g.player_id ?? playerId);
  let first = null;
  let second = null;
  if (teamId && playerId) {
    if (g.parent_email) first = attach(teamId, playerId, g.parent_name, g.parent_email);
    if (g.parent2_name || g.parent2_email) second = attach(teamId, playerId, g.parent2_name, g.parent2_email);
  }
  run('UPDATE org_signups SET contact1_id=?, contact_id=? WHERE id=?', first, second, g.id);
}

/** Puts a player on a team's roster, or moves their roster line there. */
export function putOn(g, team, how) {
  // In a draft division this is only a note on the list: nothing reaches the roster until it is published.
  if (isDraft(team.league_id)) {
    run('UPDATE org_signups SET team_id=?, league_id=?, placed=?, waitlist=0 WHERE id=?', team.id, team.league_id, how, g.id);
    return;
  }
  const line = g.player_id ? get('SELECT id FROM players WHERE id=?', g.player_id) : null;
  let playerId = line?.id;
  if (playerId) run('UPDATE players SET team_id=?, owner_id=?, active=1 WHERE id=?', team.id, team.owner_id, playerId);
  else
    playerId = lastId(
      run('INSERT INTO players (owner_id, team_id, name, grade, parent_name, parent_email, parent_phone) VALUES (?,?,?,?,?,?,?)', team.owner_id, team.id, g.name, g.grade, g.parent_name, g.parent_email, g.parent_phone),
    );
  run('UPDATE org_signups SET team_id=?, league_id=?, placed=?, player_id=?, waitlist=0 WHERE id=?', team.id, team.league_id, how, playerId, g.id);
  syncParents(g.id, team.id, playerId);
}
function takeOff(g) {
  if (g.player_id) run('DELETE FROM players WHERE id=?', g.player_id);
  syncParents(g.id, null, null);
  run("UPDATE org_signups SET team_id=NULL, placed='', player_id=NULL WHERE id=?", g.id);
}

const shuffled = (list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const worth = (r) => (Number(r) >= 1 && Number(r) <= 5 ? Number(r) : 3);
/**
 * Works out where a division's waiting players would go (see `deal` in orgRosters.js): the team
 * with the fewest players that is still under the ideal size, and between teams of one size, the
 * one whose ratings add up to the least. Players already on a team count toward its size and stay
 * where they are, except, when asked, the ones placed automatically before: those go back in the
 * pool and are dealt again. A team's size is the players placed on it here, plus any its coach
 * added to the roster themselves.
 */
function seedPlan(league, { ideal, extras, redo }) {
  const teams = all(
    `SELECT t.id, t.name, t.owner_id, t.league_id,
            (SELECT COUNT(*) FROM org_signups WHERE team_id=t.id) + (SELECT COUNT(*) FROM players p WHERE p.team_id=t.id AND p.active=1 AND p.id NOT IN (SELECT player_id FROM org_signups WHERE player_id IS NOT NULL)) AS size,
            (SELECT COALESCE(SUM(CASE WHEN rating BETWEEN 1 AND 5 THEN rating ELSE 3 END), 0) FROM org_signups WHERE team_id=t.id) AS rating
       FROM teams t WHERE t.league_id=? ORDER BY t.name COLLATE NOCASE`,
    league.id,
  );
  const before = new Map(teams.map((t) => [t.id, t.size]));
  // Players on the waitlist are not dealt out: a manager makes room for them first.
  let pool = all('SELECT * FROM org_signups WHERE league_id=? AND team_id IS NULL AND waitlist=0', league.id);
  if (redo) {
    const again = all("SELECT * FROM org_signups WHERE league_id=? AND team_id IS NOT NULL AND placed='auto'", league.id);
    for (const g of again) {
      const t = teams.find((x) => x.id === g.team_id);
      if (t) {
        t.size--;
        t.rating -= worth(g.rating);
      }
    }
    pool = [...pool, ...again];
  }
  const kept = new Map(teams.map((t) => [t.id, t.size]));
  const total = pool.length + teams.reduce((n, t) => n + t.size, 0);
  const dealt = deal(shuffled(pool), teams, { ideal, extras });
  const byId = new Map(pool.map((g) => [g.id, g]));
  const moves = [];
  for (const m of dealt.moves) if (m.team_id !== byId.get(m.id).team_id) moves.push({ g: byId.get(m.id), team: teams.find((t) => t.id === m.team_id) });
  for (const id of dealt.waiting) if (byId.get(id).team_id) moves.push({ g: byId.get(id), team: null });
  const after = new Map(dealt.teams.map((t) => [t.id, t]));
  return {
    moves,
    out: {
      teams: teams.map((t) => ({ id: t.id, name: t.name, before: before.get(t.id), kept: kept.get(t.id), after: after.get(t.id).size, rating: after.get(t.id).size ? Math.round((after.get(t.id).rating / after.get(t.id).size) * 10) / 10 : 0 })),
      pool: pool.length,
      placed: pool.length - dealt.waiting.length,
      waiting: dealt.waiting.length,
      // How many more teams it would take for everyone to fit at the ideal size.
      teams_short: Math.max(0, Math.ceil(total / ideal) - teams.length),
    },
  };
}

const FEES = ['unpaid', 'paid', 'waived'];
const parseObj = (json) => {
  try {
    const v = JSON.parse(json);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
};
const pad2 = (n) => String(n).padStart(2, '0');
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};
/** What was sent as a fee: one of the three, read loosely ("Paid", "waiver"), or undefined when it is not one. */
const feeOf = (v) => {
  const t = String(v ?? '').trim().toLowerCase();
  if (FEES.includes(t)) return t;
  return /^waiv/.test(t) ? 'waived' : /^(paid|yes|y)$/.test(t) ? 'paid' : /^(unpaid|no|n|owes?|due)$/.test(t) ? 'unpaid' : undefined;
};
/** What was sent as a rating: 1 to 5, or null for none. */
const ratingOf = (v) => {
  const n = Math.round(Number(v));
  return v !== null && v !== '' && n >= 1 && n <= 5 ? n : null;
};

/** The routes for managers. Called from inside mountOrgs, which lends its helpers. */
export function mountSignups(app, { orgEnter, audit, orgOut }) {
  ensureSchema();
  const seasonOf = (c, id) => get('SELECT * FROM org_seasons WHERE id=? AND community_id=?', Number(id), c.id);
  const leagueOf = (c, id) => get('SELECT * FROM org_leagues WHERE id=? AND community_id=?', Number(id), c.id);
  const signupOf = (c, id) => get('SELECT * FROM org_signups WHERE id=? AND community_id=?', Number(id), c.id);

  /** A season's players, and its sign-up form. */
  function signupsOut(at, season) {
    reconcile(at.c.id);
    const contacts = can(at.m, 'rosters');
    const rows = all('SELECT * FROM org_signups WHERE season_id=? ORDER BY name COLLATE NOCASE, id', season.id);
    // Players a coach added to a roster themselves are on the team without being on this list.
    const others = all(
      `SELECT t.id, COUNT(p.id) AS n FROM teams t JOIN org_leagues l ON l.id=t.league_id JOIN players p ON p.team_id=t.id AND p.active=1
        WHERE l.season_id=? AND p.id NOT IN (SELECT player_id FROM org_signups WHERE season_id=? AND player_id IS NOT NULL) GROUP BY t.id`,
      season.id,
      season.id,
    );
    return {
      season: { id: season.id, name: season.name, open: !!season.signup_open, code: season.signup_code || '' },
      contacts,
      others: Object.fromEntries(others.map((o) => [o.id, o.n])),
      signups: rows.map((g) => ({
        id: g.id, league_id: g.league_id, name: g.name, grade: g.grade, team_id: g.team_id, placed: g.placed, source: g.source, created_at: g.created_at,
        fee: FEES.includes(g.fee) ? g.fee : 'unpaid', rating: g.rating ?? null, requests: g.requests || '', waitlist: !!g.waitlist,
        answers: contacts ? parseObj(g.answers_json) : {},
        parent_name: contacts ? g.parent_name : '', parent_email: contacts ? g.parent_email : '', parent_phone: contacts ? g.parent_phone : '', notes: contacts ? g.notes : '',
        parent2_name: contacts ? g.parent2_name : '', parent2_email: contacts ? g.parent2_email : '', parent2_phone: contacts ? g.parent2_phone : '',
      })),
    };
  }
  const send = (res, at, season, more = {}) => res.json({ ...signupsOut(at, season), org: orgOut(at.c, at.m), ...more });

  app.get('/api/communities/:id/org/signups', (req, res) => {
    const at = orgEnter(req, res, { perm: 'leagues' });
    if (!at) return;
    const season = seasonOf(at.c, req.query.season_id);
    if (!season) return res.status(404).json({ error: 'That season was not found.' });
    send(res, at, season);
  });

  // Opens or closes the season's sign-up form. Its link is made the first time it opens, and stays the same.
  app.put('/api/communities/:id/org/seasons/:seasonId/signups', (req, res) => {
    const at = orgEnter(req, res, { perm: 'leagues', write: true });
    if (!at) return;
    const season = seasonOf(at.c, req.params.seasonId);
    if (!season) return res.status(404).json({ error: 'That season was not found.' });
    const open = !!req.body.open;
    const code = season.signup_code || crypto.randomBytes(9).toString('base64url');
    run('UPDATE org_seasons SET signup_open=?, signup_code=? WHERE id=?', open ? 1 : 0, code, season.id);
    if (open !== !!season.signup_open) audit(at.c, req, `${open ? 'Opened' : 'Closed'} sign-ups for ${season.name}`);
    send(res, at, seasonOf(at.c, season.id));
  });

  // A program's own sign-up form: open or closed, its last day, and what it asks.
  app.put('/api/communities/:id/org/sports/:sportId/registration', (req, res) => {
    const at = orgEnter(req, res, { perm: 'leagues', write: true });
    if (!at) return;
    const sp = get('SELECT sp.*, s.name AS season FROM org_sports sp JOIN org_seasons s ON s.id=sp.season_id WHERE sp.id=? AND sp.community_id=?', Number(req.params.sportId), at.c.id);
    if (!sp) return res.status(404).json({ error: 'That program was not found.' });
    const b = req.body;
    const open = typeof b.open === 'boolean' ? b.open : !!sp.signup_open;
    const closes = b.closes_on === undefined ? sp.signup_closes : /^\d{4}-\d{2}-\d{2}$/.test(String(b.closes_on)) ? b.closes_on : '';
    const form = b.form === undefined ? sp.form_json : JSON.stringify(cleanForm(b.form));
    if (b.form !== undefined && cleanForm(b.form).questions.waiver === 'required' && !cleanForm(b.form).waiver_text) return res.status(400).json({ error: 'Write the words families agree to before turning the waiver on.' });
    // Taking a registration away closes it and takes it off the list. The link, and everyone who signed up, are kept.
    const gone = b.made === false;
    run('UPDATE org_sports SET signup_open=?, signup_closes=?, form_json=?, signup_made=? WHERE id=?', open && !gone ? 1 : 0, closes, form, gone ? 0 : 1, sp.id);
    if (gone) audit(at.c, req, `Removed the registration for ${sp.season} ${sp.name}`);
    else if (!sp.signup_made && !sp.signup_open) audit(at.c, req, `Created a registration for ${sp.season} ${sp.name}`);
    else if (open !== !!sp.signup_open) audit(at.c, req, `${open ? 'Opened' : 'Closed'} sign-ups for ${sp.season} ${sp.name}`);
    else if (form !== sp.form_json) audit(at.c, req, `Changed what the sign-up form for ${sp.season} ${sp.name} asks`);
    res.json(orgOut(at.c, at.m));
  });

  // Adds players by hand: one with their details, or several names at once, one to a line.
  app.post('/api/communities/:id/org/signups', (req, res) => {
    const at = orgEnter(req, res, { perm: 'leagues', write: true });
    if (!at) return;
    const season = seasonOf(at.c, req.body.season_id);
    if (!season) return res.status(400).json({ error: 'Choose the season.' });
    const league = req.body.league_id ? leagueOf(at.c, req.body.league_id) : null;
    if (req.body.league_id && (!league || league.season_id !== season.id)) return res.status(400).json({ error: 'Choose a division in this season.' });
    const names = str(req.body.names ?? req.body.name, 20000).split(/\r?\n/).map((n) => n.trim().slice(0, 80)).filter(Boolean).slice(0, 300);
    if (!names.length) return res.status(400).json({ error: 'Type the player’s name.' });
    if (get('SELECT COUNT(*) AS n FROM org_signups WHERE season_id=?', season.id).n + names.length > SEASON_MAX) return res.status(400).json({ error: `A season holds ${SEASON_MAX} players at most.` });
    const email = str(req.body.parent_email, 200).toLowerCase();
    if (email && !EMAIL.test(email)) return res.status(400).json({ error: 'That email address does not look right.' });
    const email2 = str(req.body.parent2_email, 200).toLowerCase();
    if (email2 && !EMAIL.test(email2)) return res.status(400).json({ error: 'The second email address does not look right.' });
    const one = names.length === 1;
    tx(() => {
      for (const name of names)
        run(
          'INSERT INTO org_signups (community_id, season_id, league_id, name, grade, parent_name, parent_email, parent_phone, notes, source, created_at, parent2_name, parent2_email, parent2_phone, fee, rating, requests) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          at.c.id, season.id, league?.id ?? null, name, one ? str(req.body.grade, 40) : '', one ? str(req.body.parent_name, 80) : '', one ? email : '', one ? str(req.body.parent_phone, 40) : '', one ? str(req.body.notes, 1000) : '', 'admin', nowIso(),
          one ? str(req.body.parent2_name, 80) : '', one ? email2 : '', one ? str(req.body.parent2_phone, 40) : '',
          (one && feeOf(req.body.fee)) || 'unpaid', one ? ratingOf(req.body.rating) : null, one ? str(req.body.requests, 200) : '',
        );
    });
    audit(at.c, req, `Added ${one ? `the player "${names[0]}"` : `${names.length} players`} to ${season.name}${league ? `, ${league.name}` : ''}`);
    send(res, at, season);
  });

  // Changes a player's details or their division. A new division takes them off a team in the old one.
  app.put('/api/communities/:id/org/signups/:signupId', (req, res) => {
    const at = orgEnter(req, res, { perm: 'leagues', write: true });
    if (!at) return;
    const g = signupOf(at.c, req.params.signupId);
    if (!g) return res.status(404).json({ error: 'That player was not found.' });
    const b = req.body;
    const contacts = can(at.m, 'rosters');
    const name = b.name === undefined ? g.name : str(b.name, 80);
    if (!name) return res.status(400).json({ error: 'Type the player’s name.' });
    const email = contacts && b.parent_email !== undefined ? str(b.parent_email, 200).toLowerCase() : g.parent_email;
    if (email && !EMAIL.test(email)) return res.status(400).json({ error: 'That email address does not look right.' });
    const email2 = contacts && b.parent2_email !== undefined ? str(b.parent2_email, 200).toLowerCase() : g.parent2_email;
    if (email2 && !EMAIL.test(email2)) return res.status(400).json({ error: 'The second email address does not look right.' });
    let leagueId = g.league_id;
    if (b.league_id !== undefined) {
      const league = b.league_id ? leagueOf(at.c, b.league_id) : null;
      if (b.league_id && (!league || league.season_id !== g.season_id)) return res.status(400).json({ error: 'Choose a division in this season.' });
      leagueId = league?.id ?? null;
    }
    const next = {
      name, grade: b.grade === undefined ? g.grade : str(b.grade, 40), parent_email: email,
      parent_name: contacts && b.parent_name !== undefined ? str(b.parent_name, 80) : g.parent_name,
      parent_phone: contacts && b.parent_phone !== undefined ? str(b.parent_phone, 40) : g.parent_phone,
      notes: contacts && b.notes !== undefined ? str(b.notes, 1000) : g.notes,
      parent2_email: email2,
      parent2_name: contacts && b.parent2_name !== undefined ? str(b.parent2_name, 80) : g.parent2_name,
      parent2_phone: contacts && b.parent2_phone !== undefined ? str(b.parent2_phone, 40) : g.parent2_phone,
      fee: b.fee === undefined ? g.fee : (feeOf(b.fee) ?? g.fee),
      rating: b.rating === undefined ? g.rating : ratingOf(b.rating),
      requests: b.requests === undefined ? g.requests : str(b.requests, 200),
      waitlist: typeof b.waitlist === 'boolean' ? (b.waitlist && !g.team_id ? 1 : 0) : g.waitlist,
    };
    tx(() => {
      if (leagueId !== g.league_id && g.team_id) takeOff(g);
      run('UPDATE org_signups SET league_id=?, name=?, grade=?, parent_name=?, parent_email=?, parent_phone=?, notes=?, parent2_name=?, parent2_email=?, parent2_phone=?, fee=?, rating=?, requests=?, waitlist=? WHERE id=?', leagueId, next.name, next.grade, next.parent_name, next.parent_email, next.parent_phone, next.notes, next.parent2_name, next.parent2_email, next.parent2_phone, next.fee, next.rating, next.requests, next.waitlist, g.id);
      // The roster line follows, so the coach sees the same name and contact details.
      const now = signupOf(at.c, g.id);
      if (now.player_id) {
        run('UPDATE players SET name=?, grade=?, parent_name=?, parent_email=?, parent_phone=? WHERE id=?', next.name, next.grade, next.parent_name, next.parent_email, next.parent_phone, now.player_id);
        syncParents(now.id, now.team_id, now.player_id);
      }
    });
    send(res, at, seasonOf(at.c, g.season_id));
  });

  app.delete('/api/communities/:id/org/signups/:signupId', (req, res) => {
    const at = orgEnter(req, res, { perm: 'leagues', write: true });
    if (!at) return;
    const g = signupOf(at.c, req.params.signupId);
    if (!g) return res.status(404).json({ error: 'That player was not found.' });
    tx(() => {
      takeOff(g);
      run('DELETE FROM org_signups WHERE id=?', g.id);
    });
    audit(at.c, req, `Removed the player "${g.name}" from the sign-ups`);
    send(res, at, seasonOf(at.c, g.season_id));
  });

  // Several players at once: what their families owe, or the division they are in. A new division takes a player off a team in the old one.
  app.post('/api/communities/:id/org/signups/bulk', (req, res) => {
    const at = orgEnter(req, res, { perm: 'leagues', admin: true, write: true });
    if (!at) return;
    const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(Number))].slice(0, 1000);
    const list = ids.map((id) => signupOf(at.c, id)).filter(Boolean);
    if (!list.length) return res.status(400).json({ error: 'Choose at least one player.' });
    const season = seasonOf(at.c, list[0].season_id);
    if (list.some((g) => g.season_id !== season.id)) return res.status(400).json({ error: 'Choose players from one season.' });
    const fee = req.body.fee === undefined ? undefined : feeOf(req.body.fee);
    if (req.body.fee !== undefined && !fee) return res.status(400).json({ error: 'Choose paid, unpaid or waived.' });
    let league;
    if (req.body.league_id !== undefined) {
      league = req.body.league_id ? leagueOf(at.c, req.body.league_id) : null;
      if (req.body.league_id && (!league || league.season_id !== season.id)) return res.status(400).json({ error: 'Choose a division in this season.' });
    }
    tx(() => {
      for (const g of list) {
        if (fee) run('UPDATE org_signups SET fee=? WHERE id=?', fee, g.id);
        if (league !== undefined && (league?.id ?? null) !== g.league_id) {
          if (g.team_id) takeOff(g);
          run('UPDATE org_signups SET league_id=? WHERE id=?', league?.id ?? null, g.id);
        }
      }
    });
    const n = `${list.length} ${list.length === 1 ? 'player' : 'players'}`;
    if (fee) audit(at.c, req, `Marked ${n} as ${fee}`);
    if (league !== undefined) audit(at.c, req, `Moved ${n} to ${league ? league.name : 'no division'}`);
    send(res, at, season);
  });

  /**
   * Players from a spreadsheet. The rows come already read, each with the fields below. A row goes
   * to the division it names when the season has one by that name, and otherwise to the one chosen
   * for the whole file. Rows that look like a player already on the list are sent back and not
   * added, unless `force` says they were looked at and are to be added anyway.
   */
  app.post('/api/communities/:id/org/signups/import', (req, res) => {
    const at = orgEnter(req, res, { perm: 'leagues', admin: true, write: true });
    if (!at) return;
    const season = seasonOf(at.c, req.body.season_id);
    if (!season) return res.status(400).json({ error: 'Choose the season.' });
    const fallback = req.body.league_id ? leagueOf(at.c, req.body.league_id) : null;
    if (req.body.league_id && (!fallback || fallback.season_id !== season.id)) return res.status(400).json({ error: 'Choose a division in this season.' });
    const sent = Array.isArray(req.body.rows) ? req.body.rows.slice(0, 2000) : [];
    const leagues = all('SELECT id, name FROM org_leagues WHERE season_id=?', season.id);
    const byName = new Map(leagues.map((l) => [playerKey(l.name), l]));
    const unmatched = new Set();
    let blank = 0;
    let badEmails = 0;
    const email = (v) => {
      const e = str(v, 200).toLowerCase();
      if (e && !EMAIL.test(e)) {
        badEmails++;
        return '';
      }
      return e;
    };
    const rows = [];
    for (const r of sent) {
      const name = str(r?.name, 80);
      if (!name) {
        blank++;
        continue;
      }
      const asked = str(r.division, 60);
      const league = (asked && byName.get(playerKey(asked))) || fallback;
      if (asked && !byName.get(playerKey(asked))) unmatched.add(asked);
      rows.push({
        name, grade: str(r.grade, 40), league_id: league?.id ?? null, division: league?.name ?? '',
        parent_name: str(r.parent_name, 80), parent_email: email(r.parent_email), parent_phone: str(r.parent_phone, 40),
        parent2_name: str(r.parent2_name, 80), parent2_email: email(r.parent2_email), parent2_phone: str(r.parent2_phone, 40),
        notes: str(r.notes, 1000), requests: str(r.requests, 200), fee: feeOf(r.fee) || 'unpaid', rating: ratingOf(r.rating),
      });
    }
    if (!rows.length) return res.status(400).json({ error: 'There were no rows with a player’s name in them.' });
    const existing = all('SELECT id, name, league_id, parent_email, parent2_email FROM org_signups WHERE season_id=?', season.id);
    const { fresh, doubles } = req.body.force ? { fresh: rows, doubles: [] } : sortDuplicates(rows, existing);
    if (existing.length + fresh.length > SEASON_MAX) return res.status(400).json({ error: `A season holds ${SEASON_MAX} players at most.` });
    tx(() => {
      for (const r of fresh)
        run(
          'INSERT INTO org_signups (community_id, season_id, league_id, name, grade, parent_name, parent_email, parent_phone, notes, source, created_at, parent2_name, parent2_email, parent2_phone, fee, rating, requests) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          at.c.id, season.id, r.league_id, r.name, r.grade, r.parent_name, r.parent_email, r.parent_phone, r.notes, 'upload', nowIso(), r.parent2_name, r.parent2_email, r.parent2_phone, r.fee, r.rating, r.requests,
        );
    });
    if (fresh.length) audit(at.c, req, `Added ${fresh.length} ${fresh.length === 1 ? 'player' : 'players'} to ${season.name} from a spreadsheet`);
    const leagueName = (id) => leagues.find((l) => l.id === id)?.name ?? '';
    send(res, at, season, {
      imported: {
        added: fresh.length, blank, bad_emails: badEmails, unmatched: [...unmatched].slice(0, 20),
        // Each held-back row as it was read, and who it looks like: someone on the list, or an earlier row of the same file.
        duplicates: doubles.map(({ row, match }) => ({ row, match: { name: match.name, division: match.id ? leagueName(match.league_id) : match.division, parent_email: match.parent_email || '', in_file: !match.id } })),
      },
    });
  });

  /**
   * A season's guardians, one line a household: everyone named as a parent or guardian of a player,
   * brought together by email address (or by name where there is none), with their players and
   * whether they have the team's page.
   */
  app.get('/api/communities/:id/org/guardians', (req, res) => {
    const at = orgEnter(req, res, { perm: 'rosters', admin: true });
    if (!at) return;
    const season = seasonOf(at.c, req.query.season_id);
    if (!season) return res.status(404).json({ error: 'That season was not found.' });
    reconcile(at.c.id);
    const onLists = new Map();
    for (const c of all("SELECT lower(c.email) AS email, c.user_id, c.invited_at FROM team_contacts c JOIN teams t ON t.id=c.team_id WHERE t.community_id=? AND c.email<>''", at.c.id)) {
      const was = onLists.get(c.email) ?? { joined: false, invited: false };
      onLists.set(c.email, { joined: was.joined || !!c.user_id, invited: was.invited || !!c.invited_at });
    }
    const homes = new Map();
    for (const g of all('SELECT * FROM org_signups WHERE season_id=? ORDER BY name COLLATE NOCASE, id', season.id)) {
      for (const [name, email, phone] of [[g.parent_name, g.parent_email, g.parent_phone], [g.parent2_name, g.parent2_email, g.parent2_phone]]) {
        if (!name && !email) continue;
        const key = email ? `e:${email.toLowerCase()}` : `n:${playerKey(name)}`;
        const h = homes.get(key) ?? { key, name: '', email: email || '', phone: '', players: [] };
        h.name ||= name;
        h.phone ||= phone;
        h.players.push({ id: g.id, name: g.name, league_id: g.league_id, team_id: g.team_id, fee: FEES.includes(g.fee) ? g.fee : 'unpaid' });
        homes.set(key, h);
      }
    }
    const guardians = [...homes.values()].map((h) => {
      const on = h.email ? onLists.get(h.email.toLowerCase()) : null;
      return { ...h, name: h.name || h.email, portal: on?.joined ? 'joined' : on?.invited ? 'invited' : 'none' };
    });
    res.json({ guardians: guardians.sort((a, b) => a.name.localeCompare(b.name)) });
  });

  /**
   * Publishes a division's teams: every placing made in the draft goes onto the rosters, the
   * coaches are told, and from here on a change is live at once. With `invite`, each guardian with
   * an email address who has not been asked yet is sent the way in to their team's page; that can
   * also be asked for later, on a division already published.
   */
  app.post('/api/communities/:id/org/leagues/:leagueId/publish', (req, res) => {
    const at = orgEnter(req, res, { perm: 'leagues', write: true });
    if (!at) return;
    const league = leagueOf(at.c, req.params.leagueId);
    if (!league) return res.status(404).json({ error: 'That division was not found.' });
    const wasDraft = !league.published_at;
    if (!wasDraft && !req.body.invite) return res.status(400).json({ error: `${league.name} is already published. Changes to its teams go to the rosters as you make them.` });
    const teamOf = (id) => get('SELECT id, name, owner_id, league_id FROM teams WHERE id=?', id);
    const placed = all('SELECT * FROM org_signups WHERE league_id=? AND team_id IS NOT NULL', league.id);
    const teamIds = [...new Set(placed.map((g) => g.team_id))];
    if (wasDraft) {
      if (!placed.length) return res.status(400).json({ error: `Nobody is on a team in ${league.name} yet. Put players on its teams first.` });
      tx(() => {
        run('UPDATE org_leagues SET published_at=? WHERE id=?', nowIso(), league.id);
        for (const g of placed) putOn(g, teamOf(g.team_id), g.placed || 'manual');
      });
      for (const teamId of teamIds) {
        const team = teamOf(teamId);
        const n = placed.filter((g) => g.team_id === teamId).length;
        for (const s of all('SELECT user_id FROM team_staff WHERE team_id=?', teamId))
          notify(s.user_id, { kind: 'team', ref: `roster-${teamId}`, link: '/team', title: `Your roster for ${team.name} is ready`, body: `${at.c.name} put ${n} ${n === 1 ? 'player' : 'players'} on ${team.name} in ${league.name}. Open the team to see them.` });
      }
      audit(at.c, req, `Published the teams of ${league.name}: ${placed.length} ${placed.length === 1 ? 'player' : 'players'} on ${teamIds.length} ${teamIds.length === 1 ? 'team' : 'teams'}`);
    }
    // Families are only written to when that was asked for, and each only once.
    let invites = 0;
    const mail = mailerStatus().configured;
    if (req.body.invite && mail && teamIds.length) {
      const ours = new Set(all('SELECT contact1_id, contact_id FROM org_signups WHERE league_id=? AND team_id IS NOT NULL', league.id).flatMap((g) => [g.contact1_id, g.contact_id]).filter(Boolean));
      const waiting = all(`SELECT * FROM team_contacts WHERE team_id IN (${teamIds.map(Number).join(',')}) AND email<>'' AND invited_at IS NULL AND user_id IS NULL`).filter((c) => ours.has(c.id));
      invites = waiting.length;
      const base = publicBase(req);
      const user = req.user;
      const note = `${at.c.name} has put the teams together for ${league.name}.`;
      // One at a time, after the answer has gone: a few hundred emails should not hold up the page.
      (async () => {
        for (const c of waiting) await inviteFamily({ user, base, team: get('SELECT * FROM teams WHERE id=?', c.team_id), contact: c, note, unlimited: true }).catch(() => {});
      })();
      if (invites) audit(at.c, req, `Invited ${invites} ${invites === 1 ? 'guardian' : 'guardians'} of ${league.name} to their teams' pages`);
    }
    send(res, at, seasonOf(at.c, league.season_id), { published: { now: wasDraft, players: placed.length, teams: teamIds.length, invites, mail } });
  });

  // By hand: puts players on a team, moves them to another, or (with no team) takes them off.
  app.post('/api/communities/:id/org/signups/place', (req, res) => {
    const at = orgEnter(req, res, { perm: 'leagues', write: true });
    if (!at) return;
    const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(Number))].slice(0, 500);
    const list = ids.map((id) => signupOf(at.c, id)).filter(Boolean);
    if (!list.length) return res.status(400).json({ error: 'Choose at least one player.' });
    const season = seasonOf(at.c, list[0].season_id);
    if (list.some((g) => g.season_id !== season.id)) return res.status(400).json({ error: 'Choose players from one season.' });
    let team = null;
    if (req.body.team_id) {
      team = get('SELECT t.id, t.name, t.owner_id, t.league_id, l.season_id FROM teams t JOIN org_leagues l ON l.id=t.league_id WHERE t.id=? AND t.community_id=?', Number(req.body.team_id), at.c.id);
      if (!team || team.season_id !== season.id) return res.status(400).json({ error: 'Choose a team in this season.' });
    }
    tx(() => {
      for (const g of list) {
        if (team) putOn(g, team, 'manual');
        else takeOff(g);
      }
    });
    send(res, at, season);
  });

  // Deals the division's waiting players out to its teams. With apply off, it only says what would happen.
  app.post('/api/communities/:id/org/leagues/:leagueId/seed', (req, res) => {
    const at = orgEnter(req, res, { perm: 'leagues', write: true });
    if (!at) return;
    const league = leagueOf(at.c, req.params.leagueId);
    if (!league) return res.status(404).json({ error: 'That division was not found.' });
    const ideal = Math.floor(Number(req.body.ideal));
    if (!(ideal >= 1 && ideal <= 99)) return res.status(400).json({ error: 'Set how many players a team should have, from 1 to 99.' });
    if (!get('SELECT 1 AS ok FROM teams WHERE league_id=?', league.id)) return res.status(400).json({ error: `${league.name} has no teams yet. Add its teams first.` });
    const opts = { ideal, extras: req.body.extras === 'wait' ? 'wait' : 'spread', redo: !!req.body.redo };
    const season = seasonOf(at.c, league.season_id);
    if (!req.body.apply) return res.json({ plan: seedPlan(league, opts).out });
    let plan;
    tx(() => {
      plan = seedPlan(league, opts);
      for (const { g, team } of plan.moves) {
        if (team) putOn(g, team, 'auto');
        else takeOff(g);
      }
    });
    audit(at.c, req, `Placed ${plan.out.placed} ${plan.out.placed === 1 ? 'player' : 'players'} on teams in ${league.name} automatically`);
    send(res, at, season, { plan: plan.out });
  });

  // Takes back the automatic placing: those players wait again. Players placed by hand stay.
  app.post('/api/communities/:id/org/leagues/:leagueId/unseed', (req, res) => {
    const at = orgEnter(req, res, { perm: 'leagues', write: true });
    if (!at) return;
    const league = leagueOf(at.c, req.params.leagueId);
    if (!league) return res.status(404).json({ error: 'That division was not found.' });
    const list = all("SELECT * FROM org_signups WHERE league_id=? AND team_id IS NOT NULL AND placed='auto'", league.id);
    tx(() => list.forEach(takeOff));
    if (list.length) audit(at.c, req, `Took ${list.length} automatically placed ${list.length === 1 ? 'player' : 'players'} off teams in ${league.name}`);
    send(res, at, seasonOf(at.c, league.season_id));
  });
}

// --- Open to anyone with the link: a season's sign-up form ----------------------------
const formSends = new Map();
function tooManyForms(ip) {
  const now = Date.now();
  const recent = (formSends.get(ip) || []).filter((t) => now - t < 3600000);
  formSends.set(ip, recent);
  if (recent.length >= FORM_LIMIT) return true;
  recent.push(now);
  return false;
}

/** What a season-wide form from before forms were a program's own asks: what it always did. */
const OLD_FORM = cleanForm({ questions: { grade: 'optional', phone: 'optional', second_guardian: 'optional', notes: 'optional', request: 'off' } });

/** Mounted before sign-in is required. */
export function mountSignupsPublic(app) {
  ensureSchema();
  const ORG = "c.name AS org, c.image, c.brand_color, c.plan, c.plan_expires";
  /** What a link's code opens: a program's form, or a season-wide one from before, with its divisions and what it asks. */
  const formFor = (code) => {
    const k = str(code, 40);
    if (!k) return null;
    const sp = get(`SELECT sp.*, s.name AS season, s.archived, ${ORG} FROM org_sports sp JOIN org_seasons s ON s.id=sp.season_id JOIN communities c ON c.id=sp.community_id WHERE sp.signup_code=? AND c.plan='organization'`, k);
    const over = (x) => !!x.plan_expires && x.plan_expires < todayIso();
    if (sp)
      return {
        org: sp.org, image: sp.image, color: sp.brand_color, community_id: sp.community_id, season_id: sp.season_id, title: `${sp.season} ${sp.name}`,
        closed: !sp.signup_open || !!sp.archived || sp.status === 'archived' || over(sp) || (!!sp.signup_closes && sp.signup_closes < todayIso()),
        form: cleanForm(parseObj(sp.form_json)),
        leagues: all('SELECT id, name, sport, age_group, gender, capacity FROM org_leagues WHERE season_id=? AND lower(sport)=lower(?) ORDER BY name COLLATE NOCASE', sp.season_id, sp.name),
      };
    const s = get(`SELECT s.*, ${ORG} FROM org_seasons s JOIN communities c ON c.id=s.community_id WHERE s.signup_code=? AND c.plan='organization'`, k);
    if (!s) return null;
    return {
      org: s.org, image: s.image, color: s.brand_color, community_id: s.community_id, season_id: s.id, title: s.name,
      closed: !s.signup_open || !!s.archived || over(s), form: OLD_FORM,
      leagues: all('SELECT id, name, sport, age_group, gender, capacity FROM org_leagues WHERE season_id=? ORDER BY sport COLLATE NOCASE, name COLLATE NOCASE', s.id),
    };
  };
  /** Whether a division has as many players as it has room for. One with no limit never has. */
  const full = (l) => l.capacity > 0 && get('SELECT COUNT(*) AS n FROM org_signups WHERE league_id=? AND waitlist=0', l.id).n >= l.capacity;

  app.get('/api/public/signup/:code', (req, res) => {
    const f = formFor(req.params.code);
    if (!f) return res.status(404).json({ error: 'There is no sign-up form at this address.' });
    res.json({
      org: f.org, image: f.image || '', color: f.color || '', season: f.title, open: !f.closed,
      // A division that is full still takes sign-ups: they go on its waitlist, and the form says so.
      divisions: f.closed ? [] : f.leagues.map((l) => ({ id: l.id, name: l.name, sport: l.sport, age_group: l.age_group, gender: l.gender, full: full(l) })),
      form: f.form, sizes: UNIFORM_SIZES,
    });
  });

  app.post('/api/public/signup/:code', (req, res) => {
    const f = formFor(req.params.code);
    if (!f) return res.status(404).json({ error: 'There is no sign-up form at this address.' });
    if (f.closed) return res.status(403).json({ error: `Sign-ups for ${f.title} are closed.` });
    const b = req.body || {};
    // A field people never see. Something that fills it in is not a person: say thanks, keep nothing.
    if (str(b.website, 200)) return res.json({ ok: true, waitlist: false });
    const read = readSignup(f.form, b);
    if (read.error) return res.status(400).json({ error: read.error });
    const v = read.values;
    const league = b.league_id ? f.leagues.find((l) => l.id === Number(b.league_id)) : null;
    if (b.league_id && !league) return res.status(400).json({ error: 'Choose a division from the list.' });
    // The same player sent twice by the same parent is kept once.
    const had = get('SELECT waitlist FROM org_signups WHERE season_id=? AND lower(name)=lower(?) AND parent_email=?', f.season_id, v.name, v.parent_email);
    if (had) return res.json({ ok: true, waitlist: !!had.waitlist });
    if (tooManyForms(req.ip)) return res.status(429).json({ error: 'That is a lot of sign-ups from one place. Try again in an hour.' });
    if (get('SELECT COUNT(*) AS n FROM org_signups WHERE season_id=?', f.season_id).n >= SEASON_MAX) return res.status(403).json({ error: 'This season is full. Get in touch with the organization.' });
    const waitlist = !!league && full(league);
    run(
      'INSERT INTO org_signups (community_id, season_id, league_id, name, grade, parent_name, parent_email, parent_phone, notes, source, created_at, parent2_name, parent2_email, parent2_phone, requests, answers_json, waitlist) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      f.community_id, f.season_id, league?.id ?? null, v.name, v.grade, v.parent_name, v.parent_email, v.parent_phone, v.notes, 'form', nowIso(),
      v.parent2_name, v.parent2_email, v.parent2_phone, v.requests, JSON.stringify(v.answers), waitlist ? 1 : 0,
    );
    res.json({ ok: true, waitlist });
  });
}
