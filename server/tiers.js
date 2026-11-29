// Plans: what a coach, or an organization's coaches, may use.
//
// The system administrator writes the list of plans and says what each one includes. A plan can be
// given to an organization, where every coach holding one of its seats works under it, and it can be
// given to one coach who pays for themselves.
//
//   - A coach marked as paid with no plan chosen has everything.
//   - A coach marked as paid with a plan has what that plan includes.
//   - A coach who is not paid (their account was made from an organization's invitation) has what
//     the organization's plan includes.
//   - Someone with more than one of these has all of it together.
//
// Three of the things a plan can include were, and still are, also turned on team by team: keeping
// game video, bringing stats in from a file, and the shot efficiency chart. Where a team belongs to
// an organization whose plan includes one of them, the team has it whatever its own switch says.
//
// Nothing here takes payment. `users.paid` is set by hand for now and is where a payment provider
// will write later.
import { all, db, get, run } from './db.js';

function addColumn(table, column, ddl) {
  const has = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
  if (!has) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}
db.exec(`
CREATE TABLE IF NOT EXISTS tiers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  features_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);
// The plan an organization is on, and the plan one coach pays for. Empty for none.
addColumn('communities', 'tier_id', 'INTEGER');
addColumn('users', 'plan_id', 'INTEGER');
// Also added where they were first needed (server/contacts.js); here so this file does not depend on what loads first.
addColumn('users', 'follower', 'INTEGER DEFAULT 0');
addColumn('users', 'paid', 'INTEGER DEFAULT 0');
// Done once, when "paid" came to mean a coach who has the whole of Dime Coach in their own right:
// everyone who could already coach is one. Accounts that only follow teams are left as they were.
if (!get("SELECT 1 AS ok FROM system_settings WHERE key='coaches_marked_paid'")) {
  run('UPDATE users SET paid=1 WHERE COALESCE(follower, 0)=0');
  run("INSERT INTO system_settings (key, value) VALUES ('coaches_marked_paid', '1')");
}

/**
 * Everything a plan can include. `team` is the column on a team that turns the same thing on for
 * that team alone, and `grant` the short name the team-by-team switches go by.
 */
export const FEATURES = [
  { key: 'broadcast', label: 'Live broadcasting', about: 'Showing a game live from a phone or tablet.' },
  { key: 'save_video', label: 'Saved game video', about: 'Keeping the video of a broadcast afterwards. This is what uses storage.', team: 'save_streams', grant: 'save' },
  { key: 'filmroom', label: 'Filmroom', about: 'Watching saved video, and cutting it into clips and reels.' },
  { key: 'playbook', label: 'Playbook', about: 'Drawing plays and playing them back.' },
  { key: 'stats', label: 'Stats', about: 'Season and player stats from scored games.' },
  { key: 'stat_import', label: 'Stat import', about: "Bringing a game's stats in from another scorekeeping app.", team: 'stat_import', grant: 'stats' },
  { key: 'shot_chart', label: 'Shot efficiency chart', about: 'Volume and efficiency under Stats, Shooting.', team: 'shot_efficiency_chart', grant: 'shots' },
];
const KEYS = FEATURES.map((f) => f.key);
const parse = (s) => {
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
};
const str = (v, max = 60) => String(v ?? '').slice(0, max).trim();
const pad = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** What was sent as a plan's features, as true or false for each one there is. */
export const cleanFeatures = (v) => Object.fromEntries(KEYS.map((k) => [k, !!(v && v[k])]));
const everything = () => Object.fromEntries(KEYS.map((k) => [k, true]));

const tierOut = (t) => ({
  id: t.id,
  name: t.name,
  features: cleanFeatures(parse(t.features_json)),
  orgs: get("SELECT COUNT(*) AS n FROM communities WHERE tier_id=? AND plan='organization'", t.id).n,
  coaches: get('SELECT COUNT(*) AS n FROM users WHERE plan_id=?', t.id).n,
});
export const tiersOut = () => all('SELECT * FROM tiers ORDER BY name COLLATE NOCASE, id').map(tierOut);
/** A plan by its id, or null where there is none by that id (or none was chosen). */
export const tierById = (id) => {
  const t = Number(id) ? get('SELECT * FROM tiers WHERE id=?', Number(id)) : null;
  return t ? { id: t.id, name: t.name, features: cleanFeatures(parse(t.features_json)) } : null;
};
/** What was sent as a choice of plan: its id, or null for none. Undefined when it names a plan there is not. */
export function chosenTier(v) {
  if (v === null || v === '' || v === 0) return null;
  return tierById(v)?.id;
}

/** The organization a team belongs to and the plan that organization is on, while its plan runs. */
function orgTierOfTeam(teamId) {
  const c = get('SELECT c.name, c.plan, c.plan_expires, c.tier_id FROM teams t JOIN communities c ON c.id=t.community_id WHERE t.id=?', Number(teamId));
  if (!c || c.plan !== 'organization' || (c.plan_expires && c.plan_expires < today())) return null;
  const tier = tierById(c.tier_id);
  return tier ? { org: c.name, tier } : null;
}
/**
 * Whether a team has one of the things that are turned on team by team ('save', 'stats', 'shots'),
 * and where from: its own switch, or the plan of the organization it belongs to. `from` is filled
 * in when the plan gives it, which is then so whatever the team's own switch says.
 */
export function teamGrant(teamId, grant) {
  const f = FEATURES.find((x) => x.grant === grant);
  const team = f && get(`SELECT ${f.team} AS own FROM teams WHERE id=?`, Number(teamId));
  if (!team) return { on: false, own: false, from: '' };
  const held = orgTierOfTeam(teamId);
  const given = !!held && held.tier.features[f.key];
  return { on: !!team.own || given, own: !!team.own, from: given ? `the ${held.tier.name} tier of ${held.org}` : '' };
}
export const teamAllows = (teamId, grant) => teamGrant(teamId, grant).on;

/**
 * Everything a person may use, as true or false for each feature. See the top of this file for the
 * rules. The system administrator has everything.
 */
export function featuresOf(user, isSystem = false) {
  if (!user) return cleanFeatures({});
  if (isSystem) return everything();
  const out = cleanFeatures({});
  const add = (features) => KEYS.forEach((k) => (out[k] ||= !!features[k]));
  if (user.paid) add(tierById(user.plan_id)?.features ?? everything());
  // Organizations they coach for or help run, while the organization's plan runs. One with no plan chosen holds nothing back.
  const orgs = all(
    "SELECT c.tier_id FROM community_members m JOIN communities c ON c.id=m.community_id WHERE m.user_id=? AND m.status='active' AND c.plan='organization' AND (m.coach=1 OR m.role<>'member') AND (COALESCE(c.plan_expires, '')='' OR c.plan_expires>=?)",
    user.id, today(),
  );
  for (const o of orgs) add(tierById(o.tier_id)?.features ?? everything());
  return out;
}

/**
 * What a plan holds back, by the requests that do it. Looking is never refused here: a coach whose
 * plan has no playbook still sees plays a practice refers to. Making and changing is what is held
 * back, and the page itself shows what is locked and why (client: components/Locked.tsx).
 */
const HELD = [
  { test: (req) => /^\/api\/film(\/|$)/.test(req.path) && req.method !== 'GET', feature: 'filmroom' },
  { test: (req) => /^\/api\/plays(\/|$)/.test(req.path) && req.method !== 'GET', feature: 'playbook' },
  { test: (req) => req.path === '/api/streams' && req.method === 'POST', feature: 'broadcast' },
];
/** Mounted after sign-in. Parents and other followers are not coaches, and are let through: what they may do is the team's to say. */
export function featureGate(isSystemAdmin) {
  return (req, res, next) => {
    const held = req.user && !req.user.follower ? HELD.find((h) => h.test(req)) : null;
    if (!held || featuresOf(req.user, isSystemAdmin(req.user))[held.feature]) return next();
    const label = FEATURES.find((f) => f.key === held.feature).label;
    res.status(403).json({ error: `${label} is not part of the plan you coach under. Ask whoever runs your organization about it.`, locked: held.feature });
  };
}

export function mountTiers(app, { systemOnly }) {
  const out = () => ({ features: FEATURES.map(({ key, label, about }) => ({ key, label, about })), tiers: tiersOut() });
  const nameProblem = (name, exceptId = 0) => {
    if (!name) return 'Give the plan a name.';
    if (get('SELECT 1 AS ok FROM tiers WHERE lower(name)=lower(?) AND id<>?', name, exceptId)) return 'There is already a plan with that name.';
    return '';
  };
  app.get('/api/system/tiers', systemOnly, (_req, res) => res.json(out()));
  app.post('/api/system/tiers', systemOnly, (req, res) => {
    const name = str(req.body.name);
    const problem = nameProblem(name);
    if (problem) return res.status(400).json({ error: problem });
    if (get('SELECT COUNT(*) AS n FROM tiers').n >= 30) return res.status(400).json({ error: 'There are 30 plans already. Remove one first.' });
    run('INSERT INTO tiers (name, features_json) VALUES (?,?)', name, JSON.stringify(cleanFeatures(req.body.features)));
    res.json(out());
  });
  app.put('/api/system/tiers/:id', systemOnly, (req, res) => {
    const t = get('SELECT * FROM tiers WHERE id=?', Number(req.params.id));
    if (!t) return res.status(404).json({ error: 'Not found' });
    const name = req.body.name === undefined ? t.name : str(req.body.name);
    const problem = nameProblem(name, t.id);
    if (problem) return res.status(400).json({ error: problem });
    const features = req.body.features === undefined ? parse(t.features_json) : req.body.features;
    run('UPDATE tiers SET name=?, features_json=? WHERE id=?', name, JSON.stringify(cleanFeatures(features)), t.id);
    res.json(out());
  });
  // Whoever was on the plan is left with none chosen: for an organization that holds nothing back, and for a paid coach it is everything.
  app.delete('/api/system/tiers/:id', systemOnly, (req, res) => {
    const id = Number(req.params.id);
    run('UPDATE communities SET tier_id=NULL WHERE tier_id=?', id);
    run('UPDATE users SET plan_id=NULL WHERE plan_id=?', id);
    run('DELETE FROM tiers WHERE id=?', id);
    res.json(out());
  });
}
