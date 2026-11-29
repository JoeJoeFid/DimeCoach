// Each account's subscription: when it runs from and until, and a history of everything that
// happened to it. A period starting, being renewed or ending, a change of plan, and a payment
// are each one line of that history, with the day and who did it.
//
// Nothing here takes payment. For now every paid account simply runs for two years from the day
// it was marked paid, and whoever runs Dime Coach changes that by hand. When a payment provider is
// connected, it writes the same lines: a payment with its amount, and the day the period runs to.
//
// `users.paid` stays the one thing the rest of the code asks. This file keeps it true: an account
// whose last day has passed stops being paid (looked at when the server starts and once an hour),
// and what it could use falls back to what its organizations give it (server/tiers.js).
import { all, db, get, run } from './db.js';
import { tierById } from './tiers.js';

/** How long a paid account runs when nobody says otherwise. */
export const DEFAULT_YEARS = 2;

function addColumn(table, column, ddl) {
  const has = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
  if (!has) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}
// The first and last day of the period an account is paid for, as YYYY-MM-DD. Empty for an account that is not paid.
addColumn('users', 'paid_since', "TEXT NOT NULL DEFAULT ''");
addColumn('users', 'paid_until', "TEXT NOT NULL DEFAULT ''");
db.exec(`
CREATE TABLE IF NOT EXISTS subscription_events (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                 -- 'started' | 'renewed' | 'plan' | 'ended' | 'payment'
  plan_name TEXT NOT NULL DEFAULT '',
  starts_on TEXT NOT NULL DEFAULT '', ends_on TEXT NOT NULL DEFAULT '',
  amount_cents INTEGER NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT 'manual',          -- 'manual' for now; a payment provider's name later
  note TEXT NOT NULL DEFAULT '',
  by_user_id INTEGER, at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subscription_events ON subscription_events(user_id, id);
`);

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => iso(new Date());
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ''));
/** The day a period starting on `from` runs to by default: the same day, two years on. */
export function defaultEnd(from = today()) {
  const d = new Date(`${from}T12:00:00`);
  d.setFullYear(d.getFullYear() + DEFAULT_YEARS);
  return iso(d);
}
const record = (userId, kind, { plan = '', starts = '', ends = '', amount = 0, method = 'manual', note = '', by = null } = {}) =>
  run('INSERT INTO subscription_events (user_id, kind, plan_name, starts_on, ends_on, amount_cents, method, note, by_user_id, at) VALUES (?,?,?,?,?,?,?,?,?,?)', userId, kind, plan, starts, ends, amount, method, note, by, new Date().toISOString());

/** Every paid account has a period. One marked paid with none yet (a new account, or one from before this was kept) gets two years from today. */
export function ensurePeriods() {
  for (const u of all("SELECT id, plan_id FROM users WHERE paid=1 AND COALESCE(paid_until, '')=''")) {
    const ends = defaultEnd();
    run('UPDATE users SET paid_since=?, paid_until=? WHERE id=?', today(), ends, u.id);
    record(u.id, 'started', { plan: tierById(u.plan_id)?.name ?? '', starts: today(), ends, note: `Set to run for ${DEFAULT_YEARS} years.` });
  }
}
/** An account whose last day has passed stops being paid. */
export function expirePeriods() {
  for (const u of all("SELECT id, paid_until FROM users WHERE paid=1 AND paid_until<>'' AND paid_until<?", today())) {
    run('UPDATE users SET paid=0 WHERE id=?', u.id);
    record(u.id, 'ended', { ends: u.paid_until, note: 'The subscription ran out.' });
  }
}
ensurePeriods();
expirePeriods();
setInterval(() => {
  try {
    expirePeriods();
    ensurePeriods();
  } catch (e) {
    console.error('Could not look over subscriptions:', e.message);
  }
}, 3600_000).unref();

/**
 * Changes an account's subscription by hand, and writes down what changed. `b` may say whether it
 * is paid, the day it runs until, its plan (a tier's id, or null for none), and a payment taken
 * (`amount_cents`, with a note). Returns an error to show, or ''.
 */
export function changeSubscription(user, b, byUserId) {
  const paid = typeof b.paid === 'boolean' ? b.paid : !!user.paid;
  if (b.paid_until !== undefined && b.paid_until !== '' && !isDate(b.paid_until)) return 'Choose the last day of the subscription.';
  const amount = b.amount_cents === undefined ? 0 : Math.round(Number(b.amount_cents));
  if (!(amount >= 0 && amount <= 100_000_00)) return 'That amount does not look right.';
  const note = String(b.note ?? '').slice(0, 300).trim();
  const planId = b.plan_id === undefined ? user.plan_id ?? null : tierById(b.plan_id)?.id ?? null;
  const plan = tierById(planId)?.name ?? '';
  if (!paid) {
    if (user.paid) {
      run('UPDATE users SET paid=0, paid_until=?, plan_id=NULL WHERE id=?', today(), user.id);
      record(user.id, 'ended', { ends: today(), note: note || 'Ended by hand.', by: byUserId });
    }
    return '';
  }
  const until = b.paid_until || (user.paid && user.paid_until ? user.paid_until : defaultEnd());
  if (until < today()) return 'The last day is in the past. Choose a day still to come, or mark the account as not paid.';
  const since = user.paid && user.paid_since ? user.paid_since : today();
  run('UPDATE users SET paid=1, paid_since=?, paid_until=?, plan_id=? WHERE id=?', since, until, planId, user.id);
  if (!user.paid) record(user.id, 'started', { plan, starts: since, ends: until, note, by: byUserId });
  else {
    if (until !== user.paid_until) record(user.id, 'renewed', { plan, starts: user.paid_until || since, ends: until, note, by: byUserId });
    if ((planId ?? null) !== (user.plan_id ?? null)) record(user.id, 'plan', { plan: plan || 'Everything', starts: today(), ends: until, note: until !== user.paid_until ? '' : note, by: byUserId });
  }
  if (amount > 0) record(user.id, 'payment', { plan, starts: today(), ends: until, amount, note, by: byUserId });
  return '';
}

/** An account's subscription as it stands, with its history, newest first. */
export function subscriptionOf(user) {
  return {
    paid: !!user.paid,
    since: user.paid ? user.paid_since || '' : '',
    until: user.paid_until || '',
    plan: tierById(user.plan_id),
    history: all('SELECT e.*, u.name AS by FROM subscription_events e LEFT JOIN users u ON u.id=e.by_user_id WHERE e.user_id=? ORDER BY e.id DESC LIMIT 200', user.id).map((e) => ({
      id: e.id, kind: e.kind, plan: e.plan_name, starts_on: e.starts_on, ends_on: e.ends_on, amount_cents: e.amount_cents, method: e.method, note: e.note, by: e.by || '', at: e.at,
    })),
  };
}

export function mountSubscriptions(app, { systemOnly }) {
  // A person's own subscription and its history.
  app.get('/api/auth/subscription', (req, res) => res.json(subscriptionOf(get('SELECT * FROM users WHERE id=?', req.user.id))));
  app.get('/api/system/users/:id/subscription', systemOnly, (req, res) => {
    const u = get('SELECT * FROM users WHERE id=?', Number(req.params.id));
    if (!u) return res.status(404).json({ error: 'Not found' });
    res.json(subscriptionOf(u));
  });
  app.put('/api/system/users/:id/subscription', systemOnly, (req, res) => {
    const u = get('SELECT * FROM users WHERE id=?', Number(req.params.id));
    if (!u) return res.status(404).json({ error: 'Not found' });
    const problem = changeSubscription(u, req.body || {}, req.user.id);
    if (problem) return res.status(400).json({ error: problem });
    res.json(subscriptionOf(get('SELECT * FROM users WHERE id=?', u.id)));
  });
}
