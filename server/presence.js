// Whether someone is online, as the other people they share a team, chat or community with see it.
//
// Each person chooses how they show: "online" (green while they are using the app, yellow once they
// have done nothing for a while), "away", "dnd" (do not disturb: no chat notifications either), or
// "invisible", which everyone else sees as offline. What was chosen is never sent to anyone but
// the person themselves: others are only ever told how that person shows.
//
// This is kept apart from the system administrator's Active / Inactive mark (live.js, auth.js), which
// says what really happened whatever a person has chosen here. Nothing in this file feeds it.
import { db, get, run } from './db.js';
import { connected, tell, whenConnection } from './live.js';

for (const [column, ddl] of [['visibility', "TEXT NOT NULL DEFAULT 'online'"], ['visibility_at', "TEXT NOT NULL DEFAULT ''"]])
  if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === column)) db.exec(`ALTER TABLE users ADD COLUMN ${column} ${ddl}`);

const CHOICES = ['online', 'away', 'dnd', 'invisible'];
/** With nothing clicked or typed for this long, someone online shows as away. */
const IDLE_MS = 5 * 60_000;
/** Moving between pages drops the line for a moment. Only when it stays down this long has the person gone. */
const GONE_MS = 20_000;

const didAt = new Map();
const leftAt = new Map();

/** What the person chose for themselves. Never to be sent to anyone else. */
export const chosenStatus = (userId) => {
  const v = get('SELECT visibility FROM users WHERE id=?', userId)?.visibility;
  return CHOICES.includes(v) ? v : 'online';
};
export const isInvisible = (userId) => chosenStatus(userId) === 'invisible';
export const doNotDisturb = (userId) => chosenStatus(userId) === 'dnd';

/** How a person shows to everyone else: 'online', 'away', 'dnd' or 'offline'. */
export function shownStatus(userId) {
  if (!connected(userId) && Date.now() - (leftAt.get(userId) ?? 0) > GONE_MS) return 'offline';
  const chosen = chosenStatus(userId);
  if (chosen === 'invisible') return 'offline';
  if (chosen !== 'online') return chosen;
  return Date.now() - (didAt.get(userId) ?? 0) < IDLE_MS ? 'online' : 'away';
}

/**
 * When a person was last active, for the people who run their organization. For someone who is
 * invisible it stops at the moment they became so, or it would give them away.
 */
export function lastActiveShown(u) {
  const last = u.last_action_at || u.last_login_at || null;
  if (!last || u.visibility !== 'invisible' || !u.visibility_at) return last;
  const time = (s) => new Date(/T/.test(s) ? s : `${s.replace(' ', 'T')}Z`).getTime();
  return time(last) > time(u.visibility_at) ? u.visibility_at : last;
}

/** `peopleNear` gives the ids of everyone a person shares a chat, a team or a community with. */
export function mountPresence(app, peopleNear) {
  // How each person was last said to show, so that only a change is sent.
  const told = new Map();
  const announce = (userId) => {
    const status = shownStatus(userId);
    if ((told.get(userId) ?? 'offline') === status) return;
    if (status === 'offline') told.delete(userId);
    else told.set(userId, status);
    const user = get('SELECT * FROM users WHERE id=?', userId);
    if (user) tell([userId, ...peopleNear(user)], 'presence', { id: userId, status });
  };
  whenConnection((userId, open) => {
    if (!open) leftAt.set(userId, Date.now());
    else announce(userId);
  });
  // Going quiet, or going away, is not something a browser says: it is noticed here.
  setInterval(() => {
    for (const userId of [...told.keys()]) announce(userId);
  }, 10_000).unref();

  app.get('/api/presence', (req, res) => {
    const people = {};
    for (const id of new Set([req.user.id, ...peopleNear(req.user)])) people[id] = shownStatus(id);
    res.json({ mine: chosenStatus(req.user.id), people });
  });
  app.put('/api/presence', (req, res) => {
    const status = String(req.body.status ?? '');
    if (!CHOICES.includes(status)) return res.status(400).json({ error: 'Choose online, away, do not disturb or invisible.' });
    if (status !== chosenStatus(req.user.id)) run('UPDATE users SET visibility=?, visibility_at=? WHERE id=?', status, new Date().toISOString(), req.user.id);
    didAt.set(req.user.id, Date.now());
    // The person's own other screens hear what was chosen. Everyone else hears only how it shows.
    tell(req.user.id, 'presence', { mine: status });
    announce(req.user.id);
    res.json({ mine: status, shown: shownStatus(req.user.id) });
  });
  // An open page says its person has clicked, typed, or come back to it.
  app.post('/api/presence/here', (req, res) => {
    didAt.set(req.user.id, Date.now());
    announce(req.user.id);
    res.json({ ok: true });
  });
}
