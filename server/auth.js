// Sign-in, sessions, registration and system administration.
//
// Model: a user belongs to a workspace (the `owners` table) through `memberships`. All coaching
// data hangs off a workspace, so once a request is tied to a user, the rest of the API scopes
// every query by that user's workspace. Today each user has exactly one workspace of their own;
// the memberships table is what will let staff share one later.
import { dropUploadFiles } from './images.js';
import { r2Config } from './r2.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { all, db, dbPath, get, run, tx } from './db.js';
import { createWorkspace } from './seed.js';
import { htmlFor, mailerStatus, noteMailActor, sendMail } from './mailer.js';
import { MAIL_SAMPLES } from './mailSamples.js';
import { notify } from './notices.js';
import { RESET_MINUTES, claimInvites, clearResets, inviteByToken, mailReset, resetByToken } from './invites.js';
import { claimOrgInvites, orgInviteByToken } from './orgs.js';
import { claimFamily, familyInviteByToken } from './contacts.js';
import { addressAwaited, claimFilmLink, filmLinkByToken } from './filmLinks.js';
import { isActive, markActive } from './live.js';
import { recentActivity, trackActivity } from './activity.js';
import { MAX_CAP_MB, capMbFor, defaultCapMb, parseCapMb, usageOf } from './quota.js';
import { featuresOf, mountTiers, tierById } from './tiers.js';
import { changeSubscription, ensurePeriods, mountSubscriptions } from './subscriptions.js';

const COOKIE = 'pp_session';
const SESSION_DAYS = 30;
const CONFIRM_HOURS = 48;
const MIN_PASSWORD = 10;

const str = (v) => (v == null ? '' : String(v));
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const normEmail = (v) => str(v).trim().toLowerCase();
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;

// --- Passwords: scrypt with a per-user salt ---------------------------------
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}
export function verifyPassword(password, stored) {
  const [scheme, N, r, p, salt, hash] = str(stored).split('$');
  if (scheme !== 'scrypt' || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(salt, 'base64'), expected.length, { N: +N, r: +r, p: +p });
  return crypto.timingSafeEqual(actual, expected);
}
const passwordProblem = (pw) => (str(pw).length < MIN_PASSWORD ? `Use a password of at least ${MIN_PASSWORD} characters.` : '');

// --- Sessions: a random token in an HttpOnly cookie; only its hash is stored ---
function readCookie(req, name) {
  for (const part of str(req.headers.cookie).split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}
function setSessionCookie(req, res, token, maxAgeSeconds) {
  const secure = req.secure || process.env.PP_COOKIE_SECURE === '1';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure ? '; Secure' : ''}`,
  );
}
function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  const now = new Date().toISOString();
  run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)', sha256(token), userId, expires);
  run('INSERT INTO logins (user_id, token_hash, started_at, last_seen_at, ip, agent) VALUES (?,?,?,?,?,?)', userId, sha256(token), now, now, str(req.ip), agentOf(req));
  run('UPDATE users SET last_login_at=? WHERE id=?', now, userId);
  noteAction(userId);
  setSessionCookie(req, res, token, SESSION_DAYS * 86400);
}
// --- Sign-in history: when each person signed in, and how long they spent in the app ---
const agentOf = (req) => str(req.headers['user-agent']).slice(0, 300);
/** Requests closer together than this count as one stretch of use. A longer gap is time away. */
const IDLE_SECONDS = 5 * 60;
/** How often, at most, a sign-in's "last seen" time is written. */
const TOUCH_SECONDS = 20;
function touchLogin(req, userId) {
  const hash = sha256(readCookie(req, COOKIE));
  const now = new Date();
  const row = get('SELECT id, last_seen_at FROM logins WHERE token_hash=? AND ended_at IS NULL', hash);
  if (!row) {
    // Signed in before sign-ins were recorded: start the record from when that session began.
    const s = get('SELECT created_at FROM sessions WHERE token_hash=?', hash);
    const began = s ? new Date(s.created_at.includes('T') ? s.created_at : s.created_at.replace(' ', 'T') + 'Z').toISOString() : now.toISOString();
    run('INSERT INTO logins (user_id, token_hash, started_at, last_seen_at, ip, agent) VALUES (?,?,?,?,?,?)', userId, hash, began, now.toISOString(), str(req.ip), agentOf(req));
    return;
  }
  const gap = Math.round((now.getTime() - Date.parse(row.last_seen_at)) / 1000);
  if (gap < TOUCH_SECONDS) return;
  run('UPDATE logins SET last_seen_at=?, active_seconds=active_seconds+? WHERE id=?', now.toISOString(), gap <= IDLE_SECONDS ? gap : 0, row.id);
}
/** Signs a person out everywhere, or everywhere but one device, and closes those sign-in records. */
function endSessions(userId, keepHash = '') {
  run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', userId, keepHash);
  run('UPDATE logins SET ended_at=? WHERE user_id=? AND token_hash<>? AND ended_at IS NULL', new Date().toISOString(), userId, keepHash);
}
/** "Chrome on Windows", from what the browser says about itself. */
function deviceOf(agent) {
  const a = str(agent);
  const browser = /Edg\//.test(a) ? 'Edge' : /OPR\//.test(a) ? 'Opera' : /Firefox\//.test(a) ? 'Firefox' : /Chrome\//.test(a) ? 'Chrome' : /Safari\//.test(a) ? 'Safari' : '';
  const system = /iPhone/.test(a) ? 'iPhone' : /iPad/.test(a) ? 'iPad' : /Android/.test(a) ? 'Android' : /Windows/.test(a) ? 'Windows' : /Mac OS X/.test(a) ? 'Mac' : /Linux/.test(a) ? 'Linux' : '';
  return [browser, system].filter(Boolean).join(' on ') || 'Unknown device';
}

function currentUser(req) {
  const token = readCookie(req, COOKIE);
  if (!token) return null;
  const row = get(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash=? AND s.expires_at > ? AND u.status='active'`,
    sha256(token), new Date().toISOString(),
  );
  return row || null;
}
const HEX = /^#[0-9a-f]{6}$/i;
/** Display preferences, with anything unexpected dropped. */
function prefsOf(u) {
  let stored = {};
  try {
    stored = JSON.parse(u.prefs_json || '{}') || {};
  } catch {
    /* treat as no preferences */
  }
  const prefs = HEX.test(String(stored.heat_color)) ? { heat_color: String(stored.heat_color).toLowerCase() } : {};
  // Set once the welcome tour has been finished or skipped, so it is not shown again.
  if (stored.tour_done === true) prefs.tour_done = true;
  // Set once the introduction to drawing plays has been seen.
  if (stored.play_intro_done === true) prefs.play_intro_done = true;
  // No email when someone names them with "@", and not offered as someone to write to.
  if (stored.mention_email_off === true) prefs.mention_email_off = true;
  if (stored.message_email_off === true) prefs.message_email_off = true;
  if (stored.hide_in_to === true) prefs.hide_in_to = true;
  // The team setup checklist: taken away for good, and for each team it is up for, what has been ticked.
  if (stored.quick_off === true) prefs.quick_off = true;
  const quick = quickOf(stored.quick);
  if (Object.keys(quick).length) prefs.quick = quick;
  return prefs;
}
const QUICK_KEYS = ['calendar', 'roster', 'drills', 'plan', 'plays', 'portal', 'broadcast'];
/** The checklist's ticks by team, with anything unexpected dropped: { "12": ["roster", "drills"] }. */
function quickOf(given) {
  const out = {};
  if (!given || typeof given !== 'object' || Array.isArray(given)) return out;
  for (const [team, list] of Object.entries(given).slice(-40))
    if (/^\d{1,12}$/.test(team) && Array.isArray(list)) out[team] = QUICK_KEYS.filter((k) => list.includes(k));
  return out;
}
/** Puts the setup checklist up for a team just made, for the person who made it. */
export function startQuick(userId, teamId) {
  const u = get('SELECT * FROM users WHERE id=?', userId);
  if (!u) return;
  const prefs = prefsOf(u);
  prefs.quick = { ...(prefs.quick || {}), [String(teamId)]: [] };
  run('UPDATE users SET prefs_json=? WHERE id=?', JSON.stringify(prefs), userId);
}
/**
 * The one account that runs the whole system. It is named by email address, not by a setting
 * anyone can change from inside the app: PP_SYSTEM_ADMIN, or the owner's address by default.
 */
const SYSTEM_ADMIN_EMAIL = String(process.env.PP_SYSTEM_ADMIN || 'fid.joe@gmail.com').trim().toLowerCase();
// That account can give the same powers to others, and take them back. It cannot lose its own.
if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'system_admin')) db.exec('ALTER TABLE users ADD COLUMN system_admin INTEGER DEFAULT 0');
// When a new coach said they understand that Dime Coach is still being built and that subscriptions may change.
if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'understood_at')) db.exec('ALTER TABLE users ADD COLUMN understood_at TEXT');
/** Writes down that someone pressed "I understand" while making their account. */
const noteUnderstood = (userId, body) => {
  if (userId && body?.understood) run('UPDATE users SET understood_at=? WHERE id=? AND understood_at IS NULL', new Date().toISOString(), userId);
};
/** The account named by email address, which is always a system administrator. */
const isSystemOwner = (u) => !!u && String(u.email).trim().toLowerCase() === SYSTEM_ADMIN_EMAIL;
export const isSystemAdmin = (u) => !!u && u.status === 'active' && (isSystemOwner(u) || !!u.system_admin);
/** Whether the coach library is shown. An administrator can put it away for everyone. */
export const coachLibraryShown = () => get("SELECT value FROM system_settings WHERE key='coach_library'")?.value !== '0';

/**
 * The whole name from what a form sent: the first and last name from their own boxes, or one
 * name as before. What was typed in the two boxes is remembered, so that "Mary Ann" and "Smith"
 * are kept as they were typed and not split again at the first space.
 */
function nameFrom(body) {
  const tidy = (v) => str(v).trim().replace(/\s+/g, ' ');
  const first = tidy(body?.first_name);
  const last = tidy(body?.last_name);
  if (!first && !last) return tidy(body?.name);
  const name = `${first} ${last}`.trim();
  run('INSERT INTO name_hints (name, first, last) VALUES (?,?,?) ON CONFLICT(name) DO UPDATE SET first=excluded.first, last=excluded.last', name, first, last);
  return name;
}
/** The last day of a paid account's period, giving it one first if it has none yet. */
const periodOf = (userId) => {
  ensurePeriods();
  return get('SELECT paid_until FROM users WHERE id=?', userId)?.paid_until || '';
};
const userOut = (u) => ({
  id: u.id, email: u.email, name: u.name, first_name: u.first_name || '', last_name: u.last_name || '', is_admin: !!u.is_admin, can_import: !!u.can_import, is_system_admin: isSystemAdmin(u), is_system_owner: isSystemOwner(u),
  must_change_password: !!u.must_change_password, prefs: prefsOf(u),
  // An account that follows teams as a parent, family or a friend, and coaches nothing.
  follower: !!u.follower,
  // Has the whole of Dime Coach in their own right, or what the plan chosen for them includes. Set by the
  // system administrator for now. It is also what lets a follower's account start a team.
  paid: !!u.paid,
  // The last day of the period it is paid for, as YYYY-MM-DD, or '' (server/subscriptions.js).
  paid_until: u.paid ? u.paid_until || periodOf(u.id) : '',
  plan: tierById(u.plan_id),
  // What they may use, from being paid and from the organizations they coach for (server/tiers.js).
  features: featuresOf(u, isSystemAdmin(u)),
});

// --- Failed sign-in throttle (in memory; resets when the server restarts) ---
const failures = new Map();
const FAIL_LIMIT = 8;
const FAIL_WINDOW_MS = 10 * 60_000;
function tooManyFailures(key) {
  const f = failures.get(key);
  if (!f || Date.now() - f.first > FAIL_WINDOW_MS) return false;
  return f.count >= FAIL_LIMIT;
}
function noteFailure(key) {
  const f = failures.get(key);
  if (!f || Date.now() - f.first > FAIL_WINDOW_MS) failures.set(key, { first: Date.now(), count: 1 });
  else f.count++;
}

// --- Settings ---------------------------------------------------------------
const setting = (key) => get('SELECT value FROM system_settings WHERE key=?', key)?.value ?? '';
const setSetting = (key, value) =>
  run('INSERT INTO system_settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, value);
/**
 * How people get an account. 'closed': only an administrator creates them. 'open': anyone signs up
 * with an email and password and is in straight away. 'verify': the same, but they must first
 * open a link sent to that address.
 */
const registrationMode = () => {
  const mode = setting('registration_mode');
  if (['closed', 'open', 'verify'].includes(mode)) return mode;
  // Before there was a choice, "on" meant with email confirmation.
  return setting('registration_enabled') === '1' ? 'verify' : 'closed';
};
// --- The Terms of Service ---
// The words are kept in server/legal/terms-of-service.md, inside the server's own folder so that
// they go wherever the server is deployed. They are posted, and everyone making an account
// is asked to agree to them, unless a system administrator has put them away. They are never
// shown while they still have blanks in double square brackets to fill in.
for (const c of ['terms_accepted_at', 'terms_version', 'privacy_accepted_at', 'privacy_version'])
  if (!db.prepare('PRAGMA table_info(users)').all().some((x) => x.name === c)) db.exec(`ALTER TABLE users ADD COLUMN ${c} TEXT`);
const TERMS_FILE = process.env.PP_TERMS_FILE || path.join(import.meta.dirname, 'legal', 'terms-of-service.md');
// The Privacy Policy is kept beside them, in server/legal/privacy-policy.md, and is posted and put away with them.
const PRIVACY_FILE = process.env.PP_PRIVACY_FILE || path.join(import.meta.dirname, 'legal', 'privacy-policy.md');
/** One of the two as it stands in its file: its words, a short mark that changes when the words do, and what is still blank. */
const readDoc = (file) => {
  try {
    const text = fs.readFileSync(file, 'utf8');
    if (!text.trim()) return null;
    return {
      text,
      version: crypto.createHash('sha256').update(text).digest('hex').slice(0, 12),
      updated: (text.match(/^Last updated:\s*(.+)$/m) || [])[1]?.trim() || '',
      blanks: [...new Set(text.match(/\[\[[^\]]+\]\]/g) || [])],
    };
  } catch {
    return null;
  }
};
const termsDoc = () => readDoc(TERMS_FILE);
const privacyDoc = () => readDoc(PRIVACY_FILE);
/** Everything still blank in either, which keeps them from being posted. */
const legalBlanks = () => [...new Set([...(termsDoc()?.blanks ?? []), ...(privacyDoc()?.blanks ?? [])])];
const termsOn = () => setting('terms_on') !== '0' && !!termsDoc() && legalBlanks().length === 0;
/** Answers a request to make an account that did not agree to the terms, while they are on. True when it was refused. */
const termsMissing = (req, res) => {
  // Each has a box of its own, and both are needed.
  if (!termsOn() || (req.body?.terms === true && (!privacyDoc() || req.body?.privacy === true))) return false;
  res.status(400).json({ error: privacyDoc() ? 'Tick both boxes, to agree to the Terms of Service and to the Privacy Policy.' : 'Tick the box to agree to the Terms of Service.' });
  return true;
};
/** Writes down that someone agreed to the terms while making their account, and which wording it was. */
const noteTerms = (userId, body) => {
  if (!userId || !termsOn()) return;
  const now = new Date().toISOString();
  if (body?.terms === true) run('UPDATE users SET terms_accepted_at=?, terms_version=? WHERE id=?', now, termsDoc().version, userId);
  if (body?.privacy === true && privacyDoc()) run('UPDATE users SET privacy_accepted_at=?, privacy_version=? WHERE id=?', now, privacyDoc().version, userId);
};

/** Confirmation by email only works while email can be sent. */
const registrationOpen = () => registrationMode() === 'open' || (registrationMode() === 'verify' && mailerStatus().configured);

// Open sign-up has nothing else slowing down a script, so each address may make only a few accounts an hour.
const signups = new Map();
const SIGNUP_LIMIT = 5;
const SIGNUP_WINDOW_MS = 60 * 60_000;
// Questions sent to the administrators by people who have no account yet.
const questions = new Map();
const QUESTION_LIMIT = 5;
function tooManySignups(ip) {
  const recent = (signups.get(ip) || []).filter((t) => Date.now() - t < SIGNUP_WINDOW_MS);
  signups.set(ip, recent);
  return recent.length >= SIGNUP_LIMIT;
}
// "Last active" is the last thing a person did, not the last time their open page asked for news.
// It is kept in memory for the Active / Inactive mark, and written down at most once a minute.
const actionSaved = new Map();
function noteAction(userId) {
  markActive(userId);
  if (Date.now() - (actionSaved.get(userId) || 0) < 60_000) return;
  actionSaved.set(userId, Date.now());
  run('UPDATE users SET last_action_at=? WHERE id=?', new Date().toISOString(), userId);
}
/** An account that exists but whose person has not finished making it: no password of their own, no workspace. */
const unfinished = (u) => u.status === 'pending' || u.status === 'invited';
const SYSTEM_INVITE_DAYS = 14;
/** Emails an invited person the link for finishing their account, with a fresh code each time. */
/**
 * A new link for an invited person to finish their account with, replacing the one before it.
 * `base` is the address of the site. The token must not be written down anywhere.
 */
export function freshInviteLink(user, base) {
  const token = crypto.randomBytes(32).toString('base64url');
  run('UPDATE users SET confirm_token_hash=?, confirm_expires_at=? WHERE id=?', sha256(token), new Date(Date.now() + SYSTEM_INVITE_DAYS * 86400_000).toISOString(), user.id);
  return { token, link: `${base}/welcome?token=${token}` };
}
function mailSystemInvite(req, user) {
  const base = String(process.env.PP_PUBLIC_URL || `${req.protocol}://${req.headers.host}`).replace(/\/+$/, '');
  const { token } = freshInviteLink(user, base);
  run('UPDATE users SET invited_at=? WHERE id=?', new Date().toISOString(), user.id);
  return sendMail({
    to: user.email,
    subject: `${req.user.name} invited you to Dime Coach`,
    text:
      `Hi ${user.name},\n\n${req.user.name} invited you to Dime Coach, where coaches plan practices, keep drills and draw plays.\n\n` +
      (String(user.invite_note || '').trim() ? `${req.user.name} wrote:\n${String(user.invite_note).trim()}\n\n` : '') +
      `Choose a password to finish setting up your account:\n\n${base}/welcome?token=${token}\n\n` +
      `The link works for ${SYSTEM_INVITE_DAYS} days. If you were not expecting this, ignore this message and nothing will happen.`,
    secret: token,
  });
}
const userCount = () => get('SELECT COUNT(*) AS n FROM users').n;
/** Everything waiting for an address that is now known to belong to this person: teams shared with it, and organizations it was invited to. */
function claimAll(userId, email) {
  const joined = claimInvites(userId, email) + claimOrgInvites(userId, email);
  claimFamily(userId, email);
  // Someone who followed teams and is now asked to coach one gets the whole of Dime Coach.
  if (joined) run('UPDATE users SET follower=0 WHERE id=?', userId);
  return joined;
}

// Asking for a password link: a few times an hour from one place, and for one address.
const resetAsks = new Map();
const RESET_ASK_LIMIT = 5;
function tooManyResetAsks(key) {
  const recent = (resetAsks.get(key) || []).filter((t) => Date.now() - t < SIGNUP_WINDOW_MS);
  resetAsks.set(key, recent);
  if (recent.length >= RESET_ASK_LIMIT) return true;
  recent.push(Date.now());
  return false;
}

/** Creates an active user with a workspace of their own. Call inside a transaction. */
function createUser({ email, name, password, isAdmin = false, canImport = false, mustChange = false, ownerId = null }) {
  const r = run(
    // A new coach is marked as paid. That is taken away again, by whoever called this, for an account that only follows teams and for a coach an organization brought in.
    'INSERT INTO users (email, name, password_hash, is_admin, can_import, status, must_change_password, paid) VALUES (?,?,?,?,?,?,?,1)',
    email, name, hashPassword(password), isAdmin ? 1 : 0, canImport ? 1 : 0, 'active', mustChange ? 1 : 0,
  );
  const userId = Number(r.lastInsertRowid);
  const workspace = ownerId ?? createWorkspace(`${name}'s workspace`);
  run("INSERT INTO memberships (user_id, owner_id, role) VALUES (?,?,'owner')", userId, workspace);
  return userId;
}

const FOLLOWS_AS = { parent: 'Parent', family: 'Family', friend: 'Friend', guest: 'Guest' };
/**
 * Every part a person has, each with where: the teams they coach and as what, what they run, and
 * the teams they follow and as what. One person can be several: a coach of one team and a parent
 * on another. Each is listed once, in that order.
 */
export function rolesOf(u) {
  const out = [];
  const add = (kind, role, where) => {
    if (!out.some((r) => r.kind === kind && r.role === role && r.where === where)) out.push({ kind, role, where });
  };
  if (isSystemAdmin(u)) add('system', 'System administrator', '');
  // The teams in a workspace of their own, and the teams other people shared with them.
  for (const t of all("SELECT t.name FROM teams t JOIN memberships m ON m.owner_id=t.owner_id WHERE m.user_id=? AND m.role='owner' ORDER BY t.name COLLATE NOCASE", u.id)) add('coach', 'Coach', t.name);
  for (const t of all('SELECT t.name, s.title FROM team_staff s JOIN teams t ON t.id=s.team_id WHERE s.user_id=? ORDER BY t.name COLLATE NOCASE', u.id)) add('coach', String(t.title || '').trim() || 'Coach', t.name);
  for (const c of all("SELECT c.name, c.plan FROM community_members m JOIN communities c ON c.id=m.community_id WHERE m.user_id=? AND m.status='active' AND m.role IN ('creator','admin') ORDER BY c.name COLLATE NOCASE", u.id))
    add('admin', c.plan === 'organization' ? 'Organization admin' : 'Community admin', c.name);
  for (const f of all('SELECT t.name, c.kind FROM team_contacts c JOIN teams t ON t.id=c.team_id WHERE c.user_id=? ORDER BY t.name COLLATE NOCASE', u.id)) add('follow', FOLLOWS_AS[f.kind] || 'Friend', f.name);
  return out;
}

// A request relayed by a proxy also arrives from a local address, so a forwarded header rules it out.
const isLoopback = (req) =>
  !req.headers['x-forwarded-for'] && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

export function mountAuth(app) {
  // The system administrator is always an administrator, whatever was saved before.
  run('UPDATE users SET is_admin=1 WHERE lower(email)=?', SYSTEM_ADMIN_EMAIL);

  // Browsers attach the session cookie to cross-site requests in some cases. Refuse any
  // state-changing request whose Origin is another site.
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    const origin = req.headers.origin;
    if (origin) {
      let host = '';
      try {
        host = new URL(origin).host;
      } catch {
        /* malformed: treated as foreign */
      }
      if (host !== req.headers.host) return res.status(403).json({ error: 'This request came from another site and was refused.' });
    }
    next();
  });

  app.get('/api/auth/status', (req, res) => {
    const user = currentUser(req);
    res.json({ setup_needed: userCount() === 0, registration_open: registrationOpen(), registration_mode: registrationOpen() ? registrationMode() : 'closed', password_reset: mailerStatus().configured, user: user ? userOut(user) : null });
  });

  // First run: create the administrator, who takes over the data already on this install.
  app.post('/api/auth/setup', (req, res) => {
    if (userCount() > 0) return res.status(409).json({ error: 'Dime Coach is already set up. Sign in instead.' });
    // On a public server, anyone could reach this page first. Require a token there.
    const token = process.env.PP_SETUP_TOKEN;
    if (token ? str(req.body.setup_token) !== token : !isLoopback(req))
      return res.status(403).json({
        error: token ? 'The setup code is not right.' : 'Setup must be done from the computer running Dime Coach, or with a setup code.',
      });
    const email = normEmail(req.body.email);
    const name = nameFrom(req.body);
    if (!name) return res.status(400).json({ error: 'Enter your name.' });
    if (!validEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    const problem = passwordProblem(req.body.password);
    if (problem) return res.status(400).json({ error: problem });
    const firstWorkspace = get('SELECT id FROM owners ORDER BY id LIMIT 1')?.id ?? null;
    const userId = tx(() => createUser({ email, name, password: str(req.body.password), isAdmin: true, canImport: true, ownerId: firstWorkspace }));
    startSession(req, res, userId);
    res.json({ user: userOut(get('SELECT * FROM users WHERE id=?', userId)) });
  });

  // Moving in from another copy of Dime Coach. Only possible while this site has no accounts, and
  // behind the same lock as first-run setup. The backup's accounts, teams and plans replace the
  // empty starting data, so people sign in afterwards with the passwords they already had.
  app.post('/api/auth/restore', (req, res) => {
    const refuse = (status, error) => {
      req.resume();
      res.status(status).json({ error });
    };
    if (userCount() > 0) return refuse(409, 'This site already has accounts, so a backup cannot be restored over it.');
    const token = process.env.PP_SETUP_TOKEN;
    if (token ? str(req.headers['x-setup-token']) !== token : !isLoopback(req))
      return refuse(403, token ? 'The setup code is not right.' : 'A restore must be done from the computer running Dime Coach, or with a setup code.');
    const MAX = 300 * 1024 * 1024;
    const file = path.join(path.dirname(dbPath), `restore-${crypto.randomUUID()}.db`);
    const out = fs.createWriteStream(file);
    let bytes = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > MAX && !tooBig) {
        tooBig = true;
        req.unpipe(out);
        out.destroy();
        req.resume();
      }
    });
    req.pipe(out);
    const cleanup = () => fs.rm(file, { force: true }, () => {});
    req.on('aborted', cleanup);
    req.on('end', () => {
      if (tooBig) {
        cleanup();
        return res.status(413).json({ error: 'That backup is too large.' });
      }
      out.end(() => {
        try {
          const people = restoreFrom(file);
          res.json({ ok: true, accounts: people });
        } catch (e) {
          res.status(400).json({ error: e.restoreMessage || 'That file could not be restored. Choose a backup made by Dime Coach.' });
        } finally {
          cleanup();
        }
      });
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const email = normEmail(req.body.email);
    const key = `${req.ip}|${email}`;
    if (tooManyFailures(key)) return res.status(429).json({ error: 'Too many attempts. Wait ten minutes and try again.' });
    const user = get('SELECT * FROM users WHERE email=?', email);
    // The same message for a wrong email and a wrong password, so neither can be probed.
    if (!user || !verifyPassword(str(req.body.password), user.password_hash)) {
      noteFailure(key);
      return res.status(401).json({ error: 'That email and password do not match.' });
    }
    if (user.status === 'pending') return res.status(403).json({ error: 'Confirm your email address first. Check your inbox for the link.' });
    if (user.status !== 'active') return res.status(403).json({ error: 'This account has been turned off. Contact the administrator.' });
    failures.delete(key);
    startSession(req, res, user.id);
    res.json({ user: userOut(user) });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = readCookie(req, COOKIE);
    if (token) {
      run('DELETE FROM sessions WHERE token_hash=?', sha256(token));
      run('UPDATE logins SET ended_at=? WHERE token_hash=? AND ended_at IS NULL', new Date().toISOString(), sha256(token));
    }
    setSessionCookie(req, res, '', 0);
    res.json({ ok: true });
  });

  // --- Registration. Closed unless an administrator opens it, with or without email confirmation. ---
  app.post('/api/auth/register', (req, res) => {
    if (!registrationOpen()) return res.status(403).json({ error: 'Registration is not open yet. Ask the administrator for an account.' });
    const email = normEmail(req.body.email);
    const name = nameFrom(req.body);
    if (!name) return res.status(400).json({ error: 'Enter your name.' });
    if (!validEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    const problem = passwordProblem(req.body.password);
    if (problem) return res.status(400).json({ error: problem });
    if (termsMissing(req, res)) return;

    const existing = get('SELECT id, status FROM users WHERE email=?', email);
    if (registrationMode() === 'open') {
      if (tooManySignups(req.ip)) return res.status(429).json({ error: 'Too many new accounts from here. Try again in an hour.' });
      // With no email to send, the only honest answer to a taken address is to say so.
      if (existing && existing.status !== 'pending') return res.status(409).json({ error: 'There is already an account with that email. Sign in instead.' });
      const userId = tx(() => {
        if (!existing) return createUser({ email, name, password: str(req.body.password) });
        // Someone who started under email confirmation and never finished: this completes it.
        run("UPDATE users SET name=?, password_hash=?, status='active', confirm_token_hash=NULL, confirm_expires_at=NULL WHERE id=?", name, hashPassword(str(req.body.password)), existing.id);
        run("INSERT INTO memberships (user_id, owner_id, role) VALUES (?,?,'owner')", existing.id, createWorkspace(`${name}'s workspace`));
        return existing.id;
      });
      signups.get(req.ip).push(Date.now());
      noteUnderstood(userId, req.body);
      noteTerms(userId, req.body);
      startSession(req, res, userId);
      return res.json({ ok: true, user: userOut(get('SELECT * FROM users WHERE id=?', userId)) });
    }
    // An address that already has a working account gets no new account and no hint that it exists.
    if (!existing || existing.status === 'pending') {
      const token = crypto.randomBytes(32).toString('base64url');
      const expires = new Date(Date.now() + CONFIRM_HOURS * 3600_000).toISOString();
      if (existing)
        run('UPDATE users SET name=?, password_hash=?, confirm_token_hash=?, confirm_expires_at=? WHERE id=?',
          name, hashPassword(str(req.body.password)), sha256(token), expires, existing.id);
      else
        run("INSERT INTO users (email, name, password_hash, status, confirm_token_hash, confirm_expires_at, paid) VALUES (?,?,?,'pending',?,?,1)",
          email, name, hashPassword(str(req.body.password)), sha256(token), expires);
      noteUnderstood(get('SELECT id FROM users WHERE email=?', email)?.id, req.body);
      noteTerms(get('SELECT id FROM users WHERE email=?', email)?.id, req.body);
      const base = process.env.PP_PUBLIC_URL || `${req.protocol}://${req.headers.host}`;
      sendMail({
        to: email,
        subject: 'Confirm your Dime Coach account',
        text: `Hi ${name},\n\nConfirm your email address to finish creating your Dime Coach account:\n\n${base}/confirm?token=${token}\n\nThe link works for ${CONFIRM_HOURS} hours. If you did not ask for an account, ignore this message.`,
      });
    }
    res.json({ ok: true });
  });

  app.post('/api/auth/confirm', (req, res) => {
    const token = str(req.body.token);
    const user = token ? get("SELECT * FROM users WHERE confirm_token_hash=? AND status='pending'", sha256(token)) : null;
    if (!user || user.confirm_expires_at < new Date().toISOString())
      return res.status(400).json({ error: 'This confirmation link is not valid or has expired. Register again to get a new one.' });
    tx(() => {
      run("UPDATE users SET status='active', confirm_token_hash=NULL, confirm_expires_at=NULL WHERE id=?", user.id);
      const workspace = createWorkspace(`${user.name}'s workspace`);
      run("INSERT INTO memberships (user_id, owner_id, role) VALUES (?,?,'owner')", user.id, workspace);
      // The address is now known to be theirs, so teams it was invited to are theirs to open.
      claimAll(user.id, user.email);
    });
    res.json({ ok: true });
  });

  // --- A forgotten password: a link by email, which lets its holder choose a new one ---
  app.post('/api/auth/forgot', (req, res) => {
    const email = normEmail(req.body.email);
    if (!validEmail(email)) return res.status(400).json({ error: 'Enter the email address you sign in with.' });
    if (!mailerStatus().configured) return res.status(503).json({ error: 'Password links by email are not set up on this site. Ask the administrator to reset your password.' });
    if (tooManyResetAsks(`ip|${req.ip}`) || tooManyResetAsks(`to|${email}`)) return res.status(429).json({ error: 'Too many requests. Wait an hour and try again.' });
    const user = get("SELECT * FROM users WHERE email=? AND status='active'", email);
    if (user) mailReset(req, user);
    // The same answer whether or not there is such an account, so addresses cannot be probed.
    res.json({ ok: true, minutes: RESET_MINUTES });
  });
  const BAD_RESET = 'This link is not valid any more. Links work once, for an hour. Ask for a new one.';
  app.get('/api/auth/reset', (req, res) => {
    const user = resetByToken(str(req.query.token));
    if (!user) return res.status(400).json({ error: BAD_RESET });
    res.json({ ok: true, email: user.email });
  });
  app.post('/api/auth/reset', (req, res) => {
    const user = resetByToken(str(req.body.token));
    if (!user) return res.status(400).json({ error: BAD_RESET });
    const problem = passwordProblem(req.body.password);
    if (problem) return res.status(400).json({ error: problem });
    tx(() => {
      run('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?', hashPassword(str(req.body.password)), user.id);
      clearResets(user.id);
      // Whoever knew the old password is signed out everywhere.
      endSessions(user.id);
    });
    for (const key of failures.keys()) if (key.endsWith(`|${user.email}`)) failures.delete(key);
    notify(user.id, { kind: 'account', title: 'Your password was changed', body: 'It was changed with a link sent to your email. If that was not you, change it again and tell the administrator.', link: '/account' });
    startSession(req, res, user.id);
    res.json({ user: userOut(get('SELECT * FROM users WHERE id=?', user.id)) });
  });

  // --- An invitation to Dime Coach itself, from the administrator: the person chooses a password and is in ---
  const BAD_WELCOME = 'This invitation is not valid any more. Ask the administrator to send it again.';
  const invitedBy = (token) => {
    const u = token ? get("SELECT * FROM users WHERE confirm_token_hash=? AND status='invited'", sha256(token)) : null;
    return u && u.confirm_expires_at > new Date().toISOString() ? u : null;
  };
  app.get('/api/auth/welcome', (req, res) => {
    const u = invitedBy(str(req.query.token));
    if (!u) return res.status(400).json({ error: BAD_WELCOME });
    res.json({ name: u.name, first_name: u.first_name || '', last_name: u.last_name || '', email: u.email });
  });
  app.post('/api/auth/welcome', (req, res) => {
    const u = invitedBy(str(req.body.token));
    if (!u) return res.status(400).json({ error: BAD_WELCOME });
    const name = nameFrom(req.body) || u.name;
    if (name.length > 80) return res.status(400).json({ error: 'Keep your name under 80 characters.' });
    const problem = passwordProblem(req.body.password);
    if (problem) return res.status(400).json({ error: problem });
    if (termsMissing(req, res)) return;
    tx(() => {
      run("UPDATE users SET name=?, password_hash=?, status='active', must_change_password=0, confirm_token_hash=NULL, confirm_expires_at=NULL WHERE id=?", name, hashPassword(str(req.body.password)), u.id);
      run("INSERT INTO memberships (user_id, owner_id, role) VALUES (?,?,'owner')", u.id, createWorkspace(`${name}'s workspace`));
      // Opening the link shows the address is theirs, so teams it was invited to are theirs to open.
      claimAll(u.id, u.email);
    });
    noteUnderstood(u.id, req.body);
    noteTerms(u.id, req.body);
    startSession(req, res, u.id);
    res.json({ ok: true, user: userOut(get('SELECT * FROM users WHERE id=?', u.id)) });
  });

  // --- An invitation to a team, for someone with no account yet ---
  const BAD_INVITE = 'This invitation is not valid any more. Ask the person who invited you to send it again.';
  app.get('/api/auth/invite', (req, res) => {
    const inv = inviteByToken(str(req.query.token)) || orgInviteByToken(str(req.query.token)) || familyInviteByToken(str(req.query.token));
    if (!inv) return res.status(400).json({ error: BAD_INVITE });
    const existing = get('SELECT status FROM users WHERE email=?', inv.email);
    res.json({ family: !!inv.family, email: inv.email, team: inv.team, community: inv.community || '', name: inv.name || '', sport: inv.sport || '', season: inv.season || '', inviter: inv.inviter || 'A coach', title: inv.title, has_account: !!existing && !unfinished(existing) });
  });
  // Opening the link shows the address is theirs, so the account needs no further confirming,
  // and it is made whether or not sign-up is open to everyone.
  app.post('/api/auth/invite/accept', (req, res) => {
    const inv = inviteByToken(str(req.body.token)) || orgInviteByToken(str(req.body.token)) || familyInviteByToken(str(req.body.token));
    if (!inv) return res.status(400).json({ error: BAD_INVITE });
    // Brought in by an organization, and by nobody else: the organization's plan is what they work under.
    const orgOnly = !inviteByToken(str(req.body.token)) && !!orgInviteByToken(str(req.body.token));
    const existing = get('SELECT * FROM users WHERE email=?', inv.email);
    if (existing && !unfinished(existing)) {
      if (existing.status !== 'active') return res.status(403).json({ error: 'This account has been turned off. Contact the administrator.' });
      // They already have an account: the team is added to it, and they sign in as usual.
      tx(() => claimAll(existing.id, existing.email));
      return res.json({ ok: true, existing: true });
    }
    const name = nameFrom(req.body);
    if (!name) return res.status(400).json({ error: 'Enter your name.' });
    if (name.length > 80) return res.status(400).json({ error: 'Keep your name under 80 characters.' });
    const problem = passwordProblem(req.body.password);
    if (problem) return res.status(400).json({ error: problem });
    if (termsMissing(req, res)) return;
    const userId = tx(() => {
      let id;
      if (existing) {
        // Someone who started signing up, or was invited by the administrator, and never finished: this finishes it.
        run("UPDATE users SET name=?, password_hash=?, status='active', confirm_token_hash=NULL, confirm_expires_at=NULL WHERE id=?", name, hashPassword(str(req.body.password)), existing.id);
        run("INSERT INTO memberships (user_id, owner_id, role) VALUES (?,?,'owner')", existing.id, createWorkspace(`${name}'s workspace`));
        id = existing.id;
      } else id = createUser({ email: inv.email, name, password: str(req.body.password) });
      // An account made from a parent's link follows teams. It coaches only if it was also asked to.
      if (!claimAll(id, inv.email) && inv.family) run('UPDATE users SET follower=1, paid=0 WHERE id=?', id);
      else if (orgOnly && !existing) run('UPDATE users SET paid=0 WHERE id=?', id);
      return id;
    });
    noteUnderstood(userId, req.body);
    noteTerms(userId, req.body);
    startSession(req, res, userId);
    res.json({ ok: true, user: userOut(get('SELECT * FROM users WHERE id=?', userId)) });
  });

  // --- A question for the administrators from someone who has not made their account yet ---
  // Anyone can send one, so it is kept short, and only a few an hour are taken from one place.
  app.post('/api/auth/ask', (req, res) => {
    const email = normEmail(req.body.email);
    const name = str(req.body.name, 80).trim();
    const message = str(req.body.message, 2000).trim();
    if (!validEmail(email)) return res.status(400).json({ error: 'Enter your email address, so the administrator can write back.' });
    if (!message) return res.status(400).json({ error: 'Write your question.' });
    const recent = (questions.get(req.ip) || []).filter((t) => Date.now() - t < SIGNUP_WINDOW_MS);
    if (recent.length >= QUESTION_LIMIT) return res.status(429).json({ error: 'That is a lot of questions from here. Try again in an hour.' });
    questions.set(req.ip, [...recent, Date.now()]);
    const who = name ? `${name} (${email})` : email;
    const admins = all("SELECT * FROM users WHERE status='active'").filter(isSystemAdmin);
    for (const a of admins) {
      notify(a.id, { kind: 'signup-question', title: `A question from ${who}, before signing up as a coach`, body: `${message}\n\nWrite back to ${email}.` });
      sendMail({
        to: a.email,
        replyTo: email,
        subject: `Dime Coach: a question from ${name || email} before signing up`,
        text: `${who} was shown the notice that Dime Coach is still a work in progress while making a coach account, and has a question:\n\n${message}\n\nReply to this email to write back to ${email}.`,
      });
    }
    res.json({ ok: true });
  });

  // --- A link to a video in a team's Filmroom, made by the system administrator to be passed around (filmLinks.js) ---
  const BAD_FILM_LINK = 'This link does not work any more. Ask whoever sent it for a new one.';
  // What the link is to, for someone who has opened it and may not be signed in.
  app.get('/api/auth/film-link', (req, res) => {
    const found = filmLinkByToken(str(req.query.token));
    if (!found) return res.status(404).json({ error: BAD_FILM_LINK });
    res.json(found.info);
  });
  // Comes in by the link: as whoever is signed in, or by making an account, which follows the team as a guest.
  app.post('/api/auth/film-link', (req, res) => {
    const found = filmLinkByToken(str(req.body.token));
    if (!found) return res.status(404).json({ error: BAD_FILM_LINK });
    let user = currentUser(req);
    if (!user) {
      const email = normEmail(req.body.email);
      const name = nameFrom(req.body);
      if (!name) return res.status(400).json({ error: 'Enter your name.' });
      if (name.length > 80) return res.status(400).json({ error: 'Keep your name under 80 characters.' });
      if (!validEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
      const problem = passwordProblem(req.body.password);
      if (problem) return res.status(400).json({ error: problem });
      if (termsMissing(req, res)) return;
      if (tooManySignups(req.ip)) return res.status(429).json({ error: 'Too many new accounts from here. Try again in an hour.' });
      if (get('SELECT id FROM users WHERE email=?', email)) return res.status(409).json({ error: 'There is already an account with that email. Sign in with it instead.' });
      // Nothing shows this address is theirs, so one that an invitation is waiting for is left for the invitation.
      if (addressAwaited(email)) return res.status(409).json({ error: 'An invitation has been emailed to that address. Make your account from the link in that email, then open this link again.' });
      const id = tx(() => {
        const made = createUser({ email, name, password: str(req.body.password) });
        run('UPDATE users SET follower=1, paid=0 WHERE id=?', made);
        return made;
      });
      signups.get(req.ip).push(Date.now());
      noteTerms(id, req.body);
      startSession(req, res, id);
      user = get('SELECT * FROM users WHERE id=?', id);
    }
    res.json({ ok: true, ...claimFilmLink(found, user) });
  });

  // The Terms of Service, for anyone, once they are switched on. Until then there is nothing to read here.
  app.get('/api/auth/terms', (_req, res) => {
    const doc = termsOn() ? termsDoc() : null;
    res.json(doc ? { on: true, updated: doc.updated, version: doc.version, text: doc.text, privacy: !!privacyDoc() } : { on: false });
  });
  app.get('/api/auth/privacy', (_req, res) => {
    const doc = termsOn() ? privacyDoc() : null;
    res.json(doc ? { on: true, updated: doc.updated, version: doc.version, text: doc.text } : { on: false });
  });

  // --- Everything below this line needs a signed-in user ---------------------
  app.use('/api', (req, res, next) => {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in to continue.' });
    const membership = get('SELECT owner_id, role FROM memberships WHERE user_id=? ORDER BY owner_id LIMIT 1', user.id);
    if (!membership) return res.status(403).json({ error: 'This account has no workspace. Contact the administrator.' });
    // A follower's account opens the teams they follow, and nothing a coach uses.
    if (user.follower && !/^\/(auth|family|live|messages|tracks|streams|push|chat|presence)(\/|$)/.test(req.path)) return res.status(403).json({ error: 'This account follows teams as a parent, family or a friend. It cannot be used to coach.' });
    req.user = user;
    req.ownerId = membership.owner_id;
    noteMailActor(user.id);
    // An open page says "still here" when its person has clicked or typed. Nothing is written for it.
    if (req.method === 'POST' && req.path === '/live/active') {
      noteAction(user.id);
      return res.json({ ok: true });
    }
    // Saving, posting and the like are things done. Reading is not: pages read on their own.
    // An open page telling other people's screens that its person is here (presence.js) is not either.
    if (req.method !== 'GET' && req.path !== '/resources/thumb' && req.path !== '/presence/here') noteAction(user.id);
    trackActivity(req, res);
    touchLogin(req, user.id);
    next();
  });

  // Everything the person signed in is, for their own account page.
  app.get('/api/auth/roles', (req, res) => res.json(rolesOf(req.user)));
  app.post('/api/auth/password', (req, res) => {
    if (!verifyPassword(str(req.body.current), req.user.password_hash)) return res.status(400).json({ error: 'Your current password is not right.' });
    const problem = passwordProblem(req.body.next);
    if (problem) return res.status(400).json({ error: problem });
    if (str(req.body.next) === str(req.body.current)) return res.status(400).json({ error: 'Choose a password different from the current one.' });
    run('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?', hashPassword(str(req.body.next)), req.user.id);
    // Sign out every other device, keep this one.
    endSessions(req.user.id, sha256(readCookie(req, COOKIE)));
    res.json({ user: userOut(get('SELECT * FROM users WHERE id=?', req.user.id)) });
  });

  // A person's own name, as other coaches see it.
  app.put('/api/auth/profile', (req, res) => {
    const name = nameFrom(req.body);
    if (!name) return res.status(400).json({ error: 'Enter your name.' });
    if (name.length > 80) return res.status(400).json({ error: 'Keep your name under 80 characters.' });
    run('UPDATE users SET name=? WHERE id=?', name, req.user.id);
    res.json({ user: userOut(get('SELECT * FROM users WHERE id=?', req.user.id)) });
  });

  // Display preferences follow the person, not the computer.
  app.put('/api/auth/prefs', (req, res) => {
    const prefs = prefsOf(req.user);
    if ('heat_color' in req.body) {
      if (req.body.heat_color === null) delete prefs.heat_color;
      else if (HEX.test(String(req.body.heat_color))) prefs.heat_color = String(req.body.heat_color).toLowerCase();
      else return res.status(400).json({ error: 'That is not a color.' });
    }
    if ('tour_done' in req.body) {
      if (req.body.tour_done === true) prefs.tour_done = true;
      else delete prefs.tour_done;
    }
    if ('play_intro_done' in req.body) {
      if (req.body.play_intro_done === true) prefs.play_intro_done = true;
      else delete prefs.play_intro_done;
    }
    for (const key of ['mention_email_off', 'message_email_off', 'hide_in_to'])
      if (key in req.body) {
        if (req.body[key] === true) prefs[key] = true;
        else delete prefs[key];
      }
    if ('quick_off' in req.body) {
      if (req.body.quick_off === true) prefs.quick_off = true;
      else delete prefs.quick_off;
    }
    // One team's ticks at a time: a list sets them, and null takes the checklist down for that team.
    if (req.body.quick && typeof req.body.quick === 'object' && !Array.isArray(req.body.quick)) {
      const all = { ...(prefs.quick || {}) };
      for (const [team, list] of Object.entries(req.body.quick).slice(0, 40)) {
        if (list === null) delete all[team];
        else all[team] = list;
      }
      const quick = quickOf(all);
      if (Object.keys(quick).length) prefs.quick = quick;
      else delete prefs.quick;
    }
    run('UPDATE users SET prefs_json=? WHERE id=?', JSON.stringify(prefs), req.user.id);
    res.json({ user: userOut(get('SELECT * FROM users WHERE id=?', req.user.id)) });
  });

  // --- System administration -------------------------------------------------
  // Accounts and site settings are run from the System admin page, which only the system administrator can open.
  const admin = (req, res, next) => (isSystemAdmin(req.user) ? next() : res.status(403).json({ error: 'Only the system administrator can do this.' }));
  const adminUserOut = (u) => ({
    ...userOut(u), status: u.status, created_at: u.created_at, last_login_at: u.last_login_at, invited_at: u.invited_at || null,
    teams: get('SELECT COUNT(*) AS n FROM teams t JOIN memberships m ON m.owner_id=t.owner_id WHERE m.user_id=?', u.id).n,
  });
  const settingsOut = () => ({
    registration_mode: registrationMode(),
    registration_enabled: registrationMode() !== 'closed',
    keyboard_access: setting('keyboard_access') === '1',
    play_import: setting('play_import') === '1',
    coach_library: coachLibraryShown(),
    terms_on: termsOn(),
    terms_found: !!termsDoc(),
    terms_blanks: legalBlanks(),
    privacy_found: !!privacyDoc(),
    registration_open: registrationOpen(),
    mailer: mailerStatus(),
    unsent_emails: get('SELECT COUNT(*) AS n FROM outbox WHERE sent_at IS NULL').n,
  });

  app.get('/api/admin/users', admin, (_req, res) => res.json(all('SELECT * FROM users ORDER BY created_at, id').map(adminUserOut)));

  app.post('/api/admin/users', admin, (req, res) => {
    const email = normEmail(req.body.email);
    const name = nameFrom(req.body);
    if (!name) return res.status(400).json({ error: 'Enter a name.' });
    if (!validEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    const problem = passwordProblem(req.body.password);
    if (problem) return res.status(400).json({ error: problem });
    if (get('SELECT id FROM users WHERE email=?', email)) return res.status(409).json({ error: 'Someone already has an account with that email.' });
    // The administrator picks a starting password; the person must replace it at first sign-in.
    const userId = tx(() => {
      const id = createUser({ email, name, password: str(req.body.password), canImport: !!req.body.can_import, mustChange: true });
      // Teams this address was invited to are waiting for it.
      claimAll(id, email);
      return id;
    });
    res.json(adminUserOut(get('SELECT * FROM users WHERE id=?', userId)));
  });

  // Invites someone by email instead: they choose their own password from the link, and until
  // then the account is only a name and an address.
  app.post('/api/admin/invites', admin, async (req, res) => {
    const email = normEmail(req.body.email);
    const name = nameFrom(req.body);
    if (!name) return res.status(400).json({ error: 'Enter a name.' });
    if (name.length > 80) return res.status(400).json({ error: 'Keep the name under 80 characters.' });
    if (!validEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (!mailerStatus().configured) return res.status(400).json({ error: 'No email service is connected, so an invitation cannot be sent. Create the account with a starting password instead.' });
    const existing = get('SELECT * FROM users WHERE email=?', email);
    if (existing && existing.status !== 'invited') return res.status(409).json({ error: existing.status === 'pending' ? 'That person has started signing up and has a confirmation email waiting.' : 'Someone already has an account with that email.' });
    // Nobody can sign in with this: the password is random and thrown away.
    const id = existing ? existing.id : Number(run("INSERT INTO users (email, name, password_hash, can_import, status, paid) VALUES (?,?,?,?,'invited',1)", email, name, hashPassword(crypto.randomBytes(32).toString('base64url')), req.body.can_import ? 1 : 0).lastInsertRowid);
    if (existing) run('UPDATE users SET name=? WHERE id=?', name, id);
    // A message of the administrator's own, to go in the invitation.
    run('UPDATE users SET invite_note=? WHERE id=?', str(req.body.note).slice(0, 2000).trim(), id);
    const r = await mailSystemInvite(req, get('SELECT * FROM users WHERE id=?', id));
    if (!r.ok) {
      if (!existing) run('DELETE FROM users WHERE id=?', id);
      return res.status(502).json({ error: `The invitation was not sent. ${r.error}` });
    }
    res.json(adminUserOut(get('SELECT * FROM users WHERE id=?', id)));
  });
  app.post('/api/admin/invites/:id/resend', admin, async (req, res) => {
    const target = get("SELECT * FROM users WHERE id=? AND status='invited'", Number(req.params.id));
    if (!target) return res.status(404).json({ error: 'Not found' });
    if (!mailerStatus().configured) return res.status(400).json({ error: 'No email service is connected, so the invitation cannot be sent.' });
    // Sent again with the same message, unless a new one comes with the request.
    if (typeof req.body.note === 'string') {
      run('UPDATE users SET invite_note=? WHERE id=?', str(req.body.note).slice(0, 2000).trim(), target.id);
      target.invite_note = str(req.body.note).slice(0, 2000).trim();
    }
    const r = await mailSystemInvite(req, target);
    if (!r.ok) return res.status(502).json({ error: `The invitation was not sent. ${r.error}` });
    res.json({ ok: true });
  });

  app.put('/api/admin/users/:id', admin, (req, res) => {
    const target = get('SELECT * FROM users WHERE id=?', Number(req.params.id));
    if (!target) return res.status(404).json({ error: 'Not found' });
    const b = req.body;
    const self = target.id === req.user.id;
    if (self && (b.status === 'disabled' || b.is_admin === false))
      return res.status(400).json({ error: 'You cannot turn off or demote your own account.' });
    // The system administrator's account is out of reach of everyone else, and only they hand out the administrator role.
    const system = isSystemAdmin(req.user);
    if (!system && target.email.toLowerCase() === SYSTEM_ADMIN_EMAIL) return res.status(403).json({ error: 'Only the system administrator can change this account.' });
    if (!system && typeof b.is_admin === 'boolean') return res.status(403).json({ error: 'Only the system administrator can change who is an administrator.' });
    if (target.email.toLowerCase() === SYSTEM_ADMIN_EMAIL && (b.is_admin === false || b.status === 'disabled'))
      return res.status(400).json({ error: 'The system administrator account cannot be turned off or demoted.' });
    if (b.password !== undefined) {
      const problem = passwordProblem(b.password);
      if (problem) return res.status(400).json({ error: problem });
    }
    tx(() => {
      // Whether the account is paid, and its plan, go through its subscription, which keeps the history.
      if ((typeof b.paid === 'boolean' || b.plan_id !== undefined) && isSystemAdmin(req.user)) changeSubscription(target, { paid: b.paid, plan_id: b.plan_id }, req.user.id);
      if (typeof b.can_import === 'boolean') {
        run('UPDATE users SET can_import=? WHERE id=?', b.can_import ? 1 : 0, target.id);
        if (b.can_import !== !!target.can_import && target.id !== req.user.id)
          notify(target.id, {
            kind: 'account', ref: 'import',
            title: b.can_import ? 'Plan import is turned on for you' : 'Plan import was turned off for you',
            body: b.can_import ? 'You can now bring in practice plans you already have written. Look for "Import" on the Practices page.' : 'Ask the administrator if you need it back.',
            link: b.can_import ? '/practices' : '',
          });
      }
      if (typeof b.is_admin === 'boolean') run('UPDATE users SET is_admin=? WHERE id=?', b.is_admin ? 1 : 0, target.id);
      if ((b.status === 'active' || b.status === 'disabled') && !unfinished(target)) {
        run('UPDATE users SET status=? WHERE id=?', b.status, target.id);
        if (b.status === 'disabled') endSessions(target.id);
      }
      if (b.password !== undefined) {
        run('UPDATE users SET password_hash=?, must_change_password=1 WHERE id=?', hashPassword(str(b.password)), target.id);
        endSessions(target.id);
      }
    });
    res.json(adminUserOut(get('SELECT * FROM users WHERE id=?', target.id)));
  });

  // --- The system administrator: everyone's accounts and upload space -------------
  const systemOnly = (req, res, next) => (isSystemAdmin(req.user) ? next() : res.status(403).json({ error: 'Only the system administrator can do this.' }));
  mountTiers(app, { systemOnly });
  mountSubscriptions(app, { systemOnly });
  /** "active": signed in and did something in the last five minutes. "inactive": signed in, nothing lately. "out": not signed in. */
  const presenceOf = (userId) =>
    get('SELECT 1 AS n FROM sessions WHERE user_id=? AND expires_at > ? LIMIT 1', userId, new Date().toISOString()) ? (isActive(userId) ? 'active' : 'inactive') : 'out';
  const systemUserOut = (u) => {
    const owner = get("SELECT owner_id FROM memberships WHERE user_id=? ORDER BY role='owner' DESC, owner_id LIMIT 1", u.id);
    const used = owner ? usageOf(owner.owner_id) : { bytes: 0, files: 0 };
    const seen = get('SELECT COUNT(*) AS n, COALESCE(SUM(active_seconds), 0) AS secs, MAX(last_seen_at) AS last FROM logins WHERE user_id=?', u.id);
    return {
      ...adminUserOut(u),
      sign_ins: seen.n, active_seconds: seen.secs, last_seen_at: seen.last,
      /** The last thing they did. Before this was kept, the last time their page was open stands in. */
      last_active_at: u.last_action_at || seen.last || u.last_login_at || null,
      presence: presenceOf(u.id),
      // Everything this person is, each with where: a coach of one team can be a parent on another.
      roles: rolesOf(u),
      // The teams this person is on as a parent, family or a friend.
      follows: all('SELECT t.name AS team, c.kind FROM team_contacts c JOIN teams t ON t.id=c.team_id WHERE c.user_id=? ORDER BY t.name COLLATE NOCASE', u.id),
      used_bytes: used.bytes, files: used.files,
      /** This person's own cap, or null when the default applies. */
      upload_cap_mb: u.upload_cap_mb === null || u.upload_cap_mb === undefined ? null : Number(u.upload_cap_mb),
      cap_mb: capMbFor(u),
    };
  };
  /**
   * The disk the data is kept on: how big it is, how much is left, and how much of it is this
   * site's own (the database and the uploads). The size is whatever the host gave the folder: on a
   * host with a disk attached for the data, that is the size of that disk. `own_disk` says whether
   * the data has a disk to itself, or shares the one the program runs from, which a host may wipe.
   */
  const diskOut = () => {
    const dir = path.dirname(dbPath);
    const sizeOf = (at) => {
      let total = 0;
      for (const f of fs.readdirSync(at, { withFileTypes: true })) {
        const full = path.join(at, f.name);
        try {
          total += f.isDirectory() ? sizeOf(full) : fs.statSync(full).size;
        } catch {
          /* gone since it was listed */
        }
      }
      return total;
    };
    try {
      const s = fs.statfsSync(dir);
      let ownDisk = null;
      try {
        ownDisk = process.platform === 'win32' ? null : fs.statSync(dir).dev !== fs.statSync('/').dev;
      } catch {
        /* cannot tell */
      }
      return { total_bytes: s.bsize * s.blocks, free_bytes: s.bsize * s.bavail, site_bytes: sizeOf(dir), own_disk: ownDisk };
    } catch {
      return null;
    }
  };
  /**
   * What is kept in R2, as this site's own records have it: uploaded pictures and videos that are
   * there (a copy may still be on the disk too), and the game video that was sent there. The
   * bucket itself is not asked, so anything in it the site does not know of is not counted.
   */
  const r2Out = () => {
    const uploads = get("SELECT COUNT(*) AS files, COALESCE(SUM(bytes), 0) AS bytes FROM images WHERE store IN ('r2','both')");
    const video = get("SELECT COUNT(*) AS files, COALESCE(SUM(bytes), 0) AS bytes FROM streams WHERE transport='r2'");
    return { configured: !!r2Config(), uploads, video };
  };
  const systemOut = () => {
    const users = all('SELECT * FROM users ORDER BY created_at, id').map(systemUserOut);
    const ago = (ms) => new Date(Date.now() - ms).toISOString();
    return {
      default_cap_mb: defaultCapMb(), max_cap_mb: MAX_CAP_MB, total_bytes: get('SELECT COALESCE(SUM(bytes), 0) AS n FROM images').n + get("SELECT COALESCE(SUM(bytes), 0) AS n FROM streams WHERE (status='ended' AND saved=1) OR status='uploading'").n, users,
      disk: diskOut(),
      r2: r2Out(),
      // Parents, family and friends a coach has put on a team's list who have no account yet.
      // Made-up people from an organization's sample data are left out: every one of them has an address at example.com, which belongs to nobody.
      family_waiting: all(
        "SELECT c.id, c.name, c.email, c.kind, c.invited_at, c.created_at, t.name AS team FROM team_contacts c JOIN teams t ON t.id=c.team_id WHERE c.user_id IS NULL AND c.email<>'' AND lower(c.email) NOT LIKE '%@example.com' ORDER BY c.created_at, c.id",
      ),
      /** People who did something in the last few minutes. */
      online_now: get('SELECT COUNT(DISTINCT user_id) AS n FROM logins WHERE ended_at IS NULL AND last_seen_at > ?', ago(IDLE_SECONDS * 1000)).n,
      sign_ins_7d: get('SELECT COUNT(*) AS n FROM logins WHERE started_at > ?', ago(7 * 86400_000)).n,
      active_people_7d: get('SELECT COUNT(DISTINCT user_id) AS n FROM logins WHERE last_seen_at > ?', ago(7 * 86400_000)).n,
      new_accounts_30d: users.filter((u) => new Date(u.created_at.includes('T') ? u.created_at : u.created_at.replace(' ', 'T') + 'Z').getTime() > Date.now() - 30 * 86400_000).length,
    };
  };
  // One person in detail: every sign-in, how long each lasted, and what they have built.
  app.get('/api/system/users/:id/activity', systemOnly, (req, res) => {
    const u = get('SELECT * FROM users WHERE id=?', Number(req.params.id));
    if (!u) return res.status(404).json({ error: 'Not found' });
    const now = new Date().toISOString();
    const logins = all(
      `SELECT l.*, EXISTS (SELECT 1 FROM sessions s WHERE s.token_hash=l.token_hash AND s.expires_at > ?) AS live
         FROM logins l WHERE l.user_id=? ORDER BY l.started_at DESC LIMIT 100`,
      now, u.id,
    ).map((l) => ({
      id: l.id, started_at: l.started_at, last_seen_at: l.last_seen_at, ended_at: l.ended_at, active_seconds: l.active_seconds,
      ip: l.ip, device: deviceOf(l.agent),
      /** 'open' while the sign-in still works, 'signed_out' when it was ended, 'expired' when it ran out. */
      state: l.ended_at ? 'signed_out' : l.live ? 'open' : 'expired',
    }));
    const owner = get("SELECT owner_id FROM memberships WHERE user_id=? ORDER BY role='owner' DESC, owner_id LIMIT 1", u.id)?.owner_id ?? 0;
    const count = (sql, ...args) => get(sql, ...args).n;
    const totals = get('SELECT COUNT(*) AS n, COALESCE(SUM(active_seconds), 0) AS secs, MAX(active_seconds) AS longest FROM logins WHERE user_id=?', u.id);
    res.json({
      user: systemUserOut(u),
      // Every team this person owns or helps with, so the system administrator can open one.
      teams: [
        ...all(`SELECT t.id, t.name, t.season, COALESCE(NULLIF(t.sport_label, ''), (SELECT name FROM sports WHERE id=t.sport_id)) AS sport FROM teams t WHERE t.owner_id=? ORDER BY t.name COLLATE NOCASE`, owner).map((t) => ({ ...t, role: 'Owner' })),
        ...all(
          `SELECT t.id, t.name, t.season, COALESCE(NULLIF(t.sport_label, ''), (SELECT name FROM sports WHERE id=t.sport_id)) AS sport, s.title FROM team_staff s JOIN teams t ON t.id=s.team_id
            WHERE s.user_id=? ORDER BY t.name COLLATE NOCASE`,
          u.id,
        ).map((t) => ({ id: t.id, name: t.name, season: t.season, sport: t.sport, role: t.title || 'Helper' })),
      ],
      logins,
      /** What they have made, changed, shared or deleted lately, newest first. */
      recent: recentActivity(u.id),
      sign_ins: totals.n, active_seconds: totals.secs, longest_seconds: totals.longest || 0,
      sign_ins_30d: count('SELECT COUNT(*) AS n FROM logins WHERE user_id=? AND started_at > ?', u.id, new Date(Date.now() - 30 * 86400_000).toISOString()),
      days_active_30d: count('SELECT COUNT(DISTINCT substr(last_seen_at, 1, 10)) AS n FROM logins WHERE user_id=? AND last_seen_at > ?', u.id, new Date(Date.now() - 30 * 86400_000).toISOString()),
      built: {
        teams: count('SELECT COUNT(*) AS n FROM teams WHERE owner_id=?', owner),
        practices: count("SELECT COUNT(*) AS n FROM plans WHERE owner_id=? AND kind='practice' AND is_template=0", owner),
        homework: count("SELECT COUNT(*) AS n FROM plans WHERE owner_id=? AND kind='homework' AND is_template=0", owner),
        drills: count('SELECT COUNT(*) AS n FROM drills WHERE owner_id=?', owner),
        plays: count('SELECT COUNT(*) AS n FROM plays WHERE owner_id=?', owner),
        communities: count("SELECT COUNT(*) AS n FROM community_members WHERE user_id=? AND status='active'", u.id),
        shared_teams: count('SELECT COUNT(*) AS n FROM team_staff WHERE user_id=?', u.id),
        last_plan_edit: get('SELECT MAX(updated_at) AS t FROM plans WHERE owner_id=?', owner).t,
      },
    });
  });
  app.get('/api/system', systemOnly, (_req, res) => res.json(systemOut()));
  // Just who is active, for keeping the list fresh while the page is open.
  app.get('/api/system/presence', systemOnly, (_req, res) => res.json(Object.fromEntries(all('SELECT id FROM users').map((u) => [u.id, presenceOf(u.id)]))));
  app.put('/api/system/settings', systemOnly, (req, res) => {
    const cap = parseCapMb(req.body.default_cap_mb);
    if (cap === undefined || cap === null) return res.status(400).json({ error: 'Enter the default upload space in MB, 0 or more.' });
    setSetting('default_storage_cap_mb', String(cap));
    res.json(systemOut());
  });
  app.put('/api/system/users/:id', systemOnly, (req, res) => {
    const target = get('SELECT * FROM users WHERE id=?', Number(req.params.id));
    if (!target) return res.status(404).json({ error: 'Not found' });
    const b = req.body;
    if ('upload_cap_mb' in b) {
      const cap = parseCapMb(b.upload_cap_mb);
      if (cap === undefined) return res.status(400).json({ error: 'Enter upload space in MB, 0 or more. Leave it empty to use the default.' });
      run('UPDATE users SET upload_cap_mb=? WHERE id=?', cap, target.id);
    }
    if (typeof b.is_admin === 'boolean') {
      if (target.email.toLowerCase() === SYSTEM_ADMIN_EMAIL && !b.is_admin) return res.status(400).json({ error: 'The system administrator account cannot be demoted.' });
      run('UPDATE users SET is_admin=? WHERE id=?', b.is_admin ? 1 : 0, target.id);
    }
    // The powers of a system administrator, given to someone else or taken back.
    if (typeof b.system_admin === 'boolean' && b.system_admin !== !!target.system_admin) {
      if (isSystemOwner(target)) return res.status(400).json({ error: 'This account is always a system administrator.' });
      if (target.id === req.user.id) return res.status(400).json({ error: 'Someone else has to take this away from you.' });
      if (b.system_admin && target.status !== 'active') return res.status(400).json({ error: 'Only an account that is turned on and signed up can be a system administrator.' });
      if (b.system_admin && target.follower) return res.status(400).json({ error: 'This account follows teams as a parent, family or a friend. It cannot be a system administrator.' });
      run('UPDATE users SET system_admin=? WHERE id=?', b.system_admin ? 1 : 0, target.id);
      // Anything they have open is signed out when it is taken away, so it stops at once.
      if (!b.system_admin) endSessions(target.id);
      else notify(target.id, { kind: 'account', ref: 'system-admin', title: 'You are now a system administrator', body: `${req.user.name} gave you the run of the whole system: every account, every organization and the settings.`, link: '/system' });
    }
    // A new password for someone. They are signed out everywhere. Unless told otherwise they must
    // replace it with one of their own at their next sign-in.
    if (b.password !== undefined) {
      const problem = passwordProblem(b.password);
      if (problem) return res.status(400).json({ error: problem });
      if (target.id === req.user.id) return res.status(400).json({ error: 'Change your own password under your account.' });
      run('UPDATE users SET password_hash=?, must_change_password=? WHERE id=?', hashPassword(str(b.password)), b.must_change === false ? 0 : 1, target.id);
      endSessions(target.id);
      notify(target.id, { kind: 'account', ref: 'password', title: 'The administrator set a new password for you', body: 'If you did not ask for this, change it under your account and tell the administrator.', link: '/account' });
    }
    res.json(systemOut());
  });

  // --- Deleting an account for good ---
  /** The workspaces that belong to this person alone. Their contents go when the account goes. */
  const ownWorkspaces = (userId) =>
    all(
      `SELECT m.owner_id AS id FROM memberships m WHERE m.user_id=? AND m.role='owner'
         AND NOT EXISTS (SELECT 1 FROM memberships o WHERE o.owner_id=m.owner_id AND o.user_id<>m.user_id)`,
      userId,
    ).map((r) => r.id);
  /** Teams in these workspaces that somebody else helps on. They, and the library they draw on, outlive the account. */
  const sharedTeams = (owners, userId) =>
    owners.length
      ? all(
          `SELECT t.id, t.name, t.owner_id FROM teams t WHERE t.owner_id IN (${owners.join(',')})
             AND EXISTS (SELECT 1 FROM team_staff s WHERE s.team_id=t.id AND s.user_id<>?) ORDER BY t.name COLLATE NOCASE`,
          userId,
        )
      : [];
  /** Removes a whole workspace and everything in it. Returns the uploaded files to take off the disk. */
  const wipeWorkspace = (owner) => {
    const files = all('SELECT filename FROM images WHERE owner_id=?', owner).map((f) => f.filename);
    const ownerTables = all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .map((t) => t.name)
      .filter((t) => t !== 'owners' && all(`PRAGMA table_info("${t}")`).some((c) => c.name === 'owner_id'));
    // Children before the things they point at. Rows hanging off these (plan items, rosters, helpers) go with them.
    for (const t of ['community_shares', 'resources', 'plans', 'events', 'players', 'teams', 'drills', 'plays', 'tags', 'images', 'settings', 'sports'])
      if (ownerTables.includes(t)) run(`DELETE FROM "${t}" WHERE owner_id=?`, owner);
    // Anything added since that also belongs to a workspace.
    for (const t of ownerTables) run(`DELETE FROM "${t}" WHERE owner_id=?`, owner);
    run('DELETE FROM owners WHERE id=?', owner);
    return files;
  };
  /** What deleting an account would remove, counted, so it can be shown before anything happens. */
  const deletionOf = (u) => {
    const all_owners = ownWorkspaces(u.id);
    const kept = sharedTeams(all_owners, u.id);
    // A workspace with a shared team in it stays: the helpers still use its drills, plays and files.
    const owners = all_owners.filter((o) => !kept.some((t) => t.owner_id === o));
    const inOwners = owners.length ? `owner_id IN (${owners.join(',')})` : '0';
    const n = (sql, ...args) => get(sql, ...args).n;
    const keptIds = kept.map((t) => t.id).join(',') || '0';
    const keptOwners = [...new Set(kept.map((t) => t.owner_id))].join(',') || '0';
    // In a workspace that stays, the teams nobody else helps on still go, with their plans.
    const lone = `owner_id IN (${keptOwners}) AND id NOT IN (${keptIds})`;
    const made = all('SELECT id, name FROM communities WHERE created_by=?', u.id).map((c) => ({
      ...c,
      others: n("SELECT COUNT(*) AS n FROM community_members WHERE community_id=? AND user_id<>? AND status='active'", c.id, u.id),
    }));
    return {
      teams: n(`SELECT COUNT(*) AS n FROM teams WHERE ${inOwners}`) + n(`SELECT COUNT(*) AS n FROM teams WHERE ${lone}`),
      plans: n(`SELECT COUNT(*) AS n FROM plans WHERE ${inOwners}`) + n(`SELECT COUNT(*) AS n FROM plans WHERE team_id IN (SELECT id FROM teams WHERE ${lone})`),
      drills: n(`SELECT COUNT(*) AS n FROM drills WHERE ${inOwners}`),
      plays: n(`SELECT COUNT(*) AS n FROM plays WHERE ${inOwners}`),
      files: n(`SELECT COUNT(*) AS n FROM images WHERE ${inOwners}`),
      /** Teams other people help on. These stay, with their practices and the drills, plays and files they use. */
      kept_teams: kept.map((t) => t.name),
      /** The people who keep that access. */
      helpers: n(`SELECT COUNT(DISTINCT user_id) AS n FROM team_staff WHERE team_id IN (${keptIds}) AND user_id<>?`, u.id),
      /** Communities they started that have other members: these are handed to another member. */
      communities_passed_on: made.filter((c) => c.others > 0).map((c) => c.name),
      /** Communities they started with nobody else in them: these are deleted. */
      communities_deleted: made.filter((c) => c.others === 0).map((c) => c.name),
    };
  };
  const deletable = (req, res) => {
    const target = get('SELECT * FROM users WHERE id=?', Number(req.params.id));
    if (!target) return void res.status(404).json({ error: 'Not found' });
    if (target.id === req.user.id) return void res.status(400).json({ error: 'You cannot delete your own account.' });
    if (target.email.toLowerCase() === SYSTEM_ADMIN_EMAIL) return void res.status(400).json({ error: 'The system administrator account cannot be deleted.' });
    return target;
  };
  app.get('/api/system/users/:id/deletion', systemOnly, (req, res) => {
    const target = deletable(req, res);
    if (target) res.json(deletionOf(target));
  });
  // The request must repeat the person's email address, so a stray or replayed call cannot delete anyone.
  app.delete('/api/system/users/:id', systemOnly, (req, res) => {
    const target = deletable(req, res);
    if (!target) return;
    if (normEmail(req.body?.confirm_email) !== target.email.toLowerCase()) return res.status(400).json({ error: 'Type the email address of the account exactly to confirm.' });
    const owners = ownWorkspaces(target.id);
    const kept = sharedTeams(owners, target.id);
    const files = [];
    tx(() => {
      // Communities they started: pass each on to the longest-standing other member, admins first. Empty ones go.
      for (const c of all('SELECT id FROM communities WHERE created_by=?', target.id)) {
        const heir = get(
          "SELECT user_id FROM community_members WHERE community_id=? AND user_id<>? AND status='active' ORDER BY role='admin' DESC, created_at, user_id LIMIT 1",
          c.id, target.id,
        );
        if (!heir) run('DELETE FROM communities WHERE id=?', c.id);
        else {
          run('UPDATE communities SET created_by=? WHERE id=?', heir.user_id, c.id);
          run("UPDATE community_members SET role='creator' WHERE community_id=? AND user_id=?", c.id, heir.user_id);
        }
      }
      for (const owner of owners) {
        const shared = kept.filter((t) => t.owner_id === owner);
        if (shared.length === 0) {
          files.push(...wipeWorkspace(owner));
          continue;
        }
        // Somebody else still works on a team here. Those teams stay, with their practices and the drills,
        // plays, categories and files of the workspace. Teams nobody else helps on go, with everything in them.
        run(`DELETE FROM teams WHERE owner_id=? AND id NOT IN (${shared.map((t) => t.id).join(',')})`, owner);
        for (const t of shared) {
          // With the owner gone somebody has to be able to run the team: a helper who already manages it,
          // or failing that the one who has been on it longest, gets every permission.
          const staff = all('SELECT user_id, perms_json FROM team_staff WHERE team_id=? AND user_id<>? ORDER BY created_at, user_id', t.id, target.id);
          const perms = (s) => { try { return JSON.parse(s.perms_json) || {}; } catch { return {}; } };
          const heir = staff.find((s) => perms(s).manage) ?? staff[0];
          const full = { ...perms(heir), plans: true, drills: true, plays: true, resources: true, roster: true, schedule: true, contacts: true, manage: true };
          run('UPDATE team_staff SET perms_json=? WHERE team_id=? AND user_id=?', JSON.stringify(full), t.id, heir.user_id);
          for (const s of staff)
            notify(s.user_id, {
              kind: 'team',
              title: `${target.name}'s account was removed`,
              body:
                s.user_id === heir.user_id
                  ? `${t.name} and everything in it is still here, and you can now change anything on it, including who it is shared with.`
                  : `${t.name} and everything in it is still here, and you keep the access you had.`,
              link: '/teams',
            });
        }
      }
      // Sign-ins, community memberships and posts, and help given on other people's teams go with the account.
      run('DELETE FROM users WHERE id=?', target.id);
      // A workspace kept earlier for its helpers, whose last helper has now gone, has nobody left to reach it.
      for (const o of all(
        `SELECT o.id FROM owners o WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.owner_id=o.id)
           AND NOT EXISTS (SELECT 1 FROM team_staff s JOIN teams t ON t.id=s.team_id WHERE t.owner_id=o.id)
           -- An organization's workspace belongs to the organization, and the coach library's to nobody on purpose.
           AND o.id NOT IN (SELECT owner_id FROM communities WHERE owner_id IS NOT NULL)
           AND o.id NOT IN (SELECT CAST(value AS INTEGER) FROM system_settings WHERE key='library_owner')`,
      ))
        files.push(...wipeWorkspace(o.id));
    });
    dropUploadFiles(files);
    res.json(systemOut());
  });

  // Everything in one file: accounts, teams, practices, plays, communities. Uploaded pictures and
  // videos are files on disk and are not part of it.
  app.get('/api/system/backup', systemOnly, (_req, res) => {
    const file = path.join(path.dirname(dbPath), `backup-${crypto.randomUUID()}.db`);
    db.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`);
    res.download(file, `dimecoach-backup-${new Date().toISOString().slice(0, 10)}.db`, () => fs.rm(file, { force: true }, () => {}));
  });

  app.get('/api/admin/settings', admin, (_req, res) => res.json(settingsOut()));
  // Sends a message to the administrator's own address, to prove the email service is connected.
  app.post('/api/admin/test-email', admin, async (req, res) => {
    const r = await sendMail({
      to: req.user.email,
      subject: 'Dime Coach test email',
      text: `Hi ${req.user.name},\n\nThis is a test from Dime Coach. If you are reading it, email is connected and working.`,
    });
    if (!r.ok) return res.status(502).json({ error: `The test email was not sent. ${r.error}` });
    res.json({ ok: true, to: req.user.email });
  });
  // One example of each kind of email, to look at here or to send to the administrator's own address.
  const sampleFor = (req) => {
    const s = MAIL_SAMPLES.find((x) => x.id === req.params.id);
    const base = String(process.env.PP_PUBLIC_URL || `${req.protocol}://${req.headers.host}`).replace(/\/+$/, '');
    return s ? s.make({ me: req.user, base }) : null;
  };
  app.get('/api/admin/email-samples', admin, (_req, res) => res.json(MAIL_SAMPLES.map((s) => ({ id: s.id, label: s.label }))));
  app.get('/api/admin/email-samples/:id', admin, (req, res) => {
    const m = sampleFor(req);
    if (!m) return res.status(404).json({ error: 'Not found' });
    res.json({ subject: m.subject, text: m.text, html: htmlFor(m.text, m.subject) });
  });
  app.post('/api/admin/email-samples/:id/send', admin, async (req, res) => {
    const m = sampleFor(req);
    if (!m) return res.status(404).json({ error: 'Not found' });
    if (!mailerStatus().configured) return res.status(400).json({ error: 'No email service is connected, so nothing can be sent. The preview still shows how it looks.' });
    const r = await sendMail({ to: req.user.email, subject: `[Sample] ${m.subject}`, text: m.text });
    if (!r.ok) return res.status(502).json({ error: `The sample was not sent. ${r.error}` });
    res.json({ ok: true, to: req.user.email });
  });
  // What one email said. A link that signs someone in or changes a password was never written down, and shows as "[code not kept]".
  app.get('/api/admin/email-log/:id', admin, (req, res) => {
    const m = get('SELECT id, body FROM outbox WHERE id=?', Number(req.params.id));
    if (!m) return res.status(404).json({ error: 'That email is not in the record any more.' });
    res.json({ id: m.id, body: m.body });
  });
  // How many emails went out each day, and with `day` the emails of that one day. `q` narrows
  // both to a person (who received it, or whose doing it was) or to a subject.
  app.get('/api/admin/email-log', admin, (req, res) => {
    const days = Math.min(366, Math.max(1, Math.round(Number(req.query.days)) || 30));
    // Days are the administrator's own: the browser says how many minutes its clock is behind UTC.
    const behind = Math.min(840, Math.max(-840, Math.round(Number(req.query.tz)) || 0));
    const shift = `${behind > 0 ? '-' : '+'}${Math.abs(behind)} minutes`;
    const q = str(req.query.q).trim().toLowerCase().slice(0, 120);
    const from = `FROM outbox o LEFT JOIN users t ON lower(t.email)=lower(o.to_email) LEFT JOIN users f ON f.id=o.from_user
      WHERE date(o.created_at, ?) > date('now', ?, ?)
        AND (?='' OR instr(lower(o.to_email), ?) OR instr(lower(o.subject), ?) OR instr(lower(t.name), ?) OR instr(lower(f.name), ?) OR instr(lower(f.email), ?))`;
    const args = [shift, shift, `-${days} days`, q, q, q, q, q, q];
    const day = str(req.query.day);
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      const LIMIT = 300;
      const rows = all(
        `SELECT o.id, o.to_email, o.subject, o.created_at, o.sent_at, t.name AS to_name, f.name AS from_name ${from} AND date(o.created_at, ?)=? ORDER BY o.id DESC LIMIT ?`,
        ...args,
        shift,
        day,
        LIMIT + 1,
      );
      return res.json({
        days: [],
        more: rows.length > LIMIT,
        messages: rows.slice(0, LIMIT).map((m) => ({
          id: m.id,
          to_email: m.to_email,
          to_name: m.to_name || '',
          from_name: m.from_name || '',
          subject: m.subject,
          at: `${String(m.created_at).replace(' ', 'T')}Z`,
          sent: !!m.sent_at,
        })),
      });
    }
    const rows = all(`SELECT date(o.created_at, ?) AS day, COUNT(*) AS n, SUM(o.sent_at IS NULL) AS unsent ${from} GROUP BY day ORDER BY day DESC`, shift, ...args);
    res.json({ days: rows.map((d) => ({ day: d.day, count: d.n, unsent: d.unsent || 0 })) });
  });
  // The terms as they stand in the file, posted or not, for the system administrator to read over.
  app.get('/api/admin/terms', admin, (_req, res) => {
    const doc = termsDoc();
    res.json(doc ? { on: termsOn(), ...doc, privacy: !!privacyDoc() } : { on: false });
  });
  app.get('/api/admin/privacy', admin, (_req, res) => {
    const doc = privacyDoc();
    res.json(doc ? { on: termsOn(), ...doc } : { on: false });
  });
  app.put('/api/admin/settings', admin, (req, res) => {
    if (typeof req.body.keyboard_access === 'boolean') setSetting('keyboard_access', req.body.keyboard_access ? '1' : '0');
    if (typeof req.body.play_import === 'boolean') setSetting('play_import', req.body.play_import ? '1' : '0');
    if (typeof req.body.coach_library === 'boolean') setSetting('coach_library', req.body.coach_library ? '1' : '0');
    if (typeof req.body.terms_on === 'boolean') {
      const doc = termsDoc();
      if (req.body.terms_on && !doc) return res.status(400).json({ error: 'There are no Terms of Service to show: server/legal/terms-of-service.md was not found.' });
      if (req.body.terms_on && legalBlanks().length) return res.status(400).json({ error: `The Terms of Service or the Privacy Policy still have blanks to fill in: ${legalBlanks().join(', ')}.` });
      setSetting('terms_on', req.body.terms_on ? '1' : '0');
    }
    const mode = typeof req.body.registration_enabled === 'boolean' ? (req.body.registration_enabled ? 'verify' : 'closed') : req.body.registration_mode;
    if (mode !== undefined) {
      if (!['closed', 'open', 'verify'].includes(mode)) return res.status(400).json({ error: 'Choose how people sign up.' });
      if (mode === 'verify' && !mailerStatus().configured)
        return res.status(400).json({ error: 'Email confirmation needs email, and no email service is connected yet.' });
      setSetting('registration_mode', mode);
    }
    res.json(settingsOut());
  });
}

/**
 * Replaces this site's data with a backup file's. Tables and columns are matched by name, so a
 * backup from a slightly older version still fits. Returns how many accounts came across.
 */
function restoreFrom(file) {
  const bad = (message) => Object.assign(new Error(message), { restoreMessage: message });
  const head = Buffer.alloc(16);
  const fd = fs.openSync(file, 'r');
  fs.readSync(fd, head, 0, 16, 0);
  fs.closeSync(fd);
  if (head.toString('latin1') !== 'SQLite format 3\u0000') throw bad('That file is not a Dime Coach backup.');
  db.exec(`ATTACH DATABASE '${file.replaceAll("'", "''")}' AS src`);
  try {
    const srcTables = new Set(all("SELECT name FROM src.sqlite_master WHERE type='table'").map((r) => r.name));
    if (!srcTables.has('users') || !srcTables.has('owners') || get("SELECT COUNT(*) AS n FROM src.users WHERE status='active'").n === 0)
      throw bad('That file is not a Dime Coach backup, or it has no accounts in it.');
    // Rows arrive table by table, so links between tables are only checked once everything is in.
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN');
    try {
      const tables = all("SELECT name FROM main.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map((r) => r.name);
      for (const t of tables) {
        db.exec(`DELETE FROM main."${t}"`);
        // Sign-ins do not carry over: everyone signs in again on the new site.
        if (!srcTables.has(t) || t === 'sessions') continue;
        const theirs = new Set(all(`PRAGMA src.table_info("${t}")`).map((c) => c.name));
        const cols = all(`PRAGMA main.table_info("${t}")`).map((c) => c.name).filter((c) => theirs.has(c)).map((c) => `"${c}"`).join(', ');
        if (cols) db.exec(`INSERT INTO main."${t}" (${cols}) SELECT ${cols} FROM src."${t}"`);
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }
  } finally {
    db.exec('DETACH DATABASE src');
  }
  run('UPDATE users SET is_admin=1 WHERE lower(email)=?', SYSTEM_ADMIN_EMAIL);
  return get('SELECT COUNT(*) AS n FROM users').n;
}

/** Guard for the plan import routes: the administrator grants this per user. */
export const requireImport = (req, res, next) =>
  req.user?.can_import ? next() : res.status(403).json({ error: 'Plan import is not turned on for your account. Ask the administrator.' });
