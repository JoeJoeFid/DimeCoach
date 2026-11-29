// Messages from an organization to the families and coaches in part of it.
//
// Who a message goes to is said as a place in the tree (a whole season, some programs, some
// divisions, some teams, or players picked by hand), who there (guardians, coaches or both), and
// optionally a group within that: families who have not paid, head coaches, families who offered
// to help. It is worked out afresh when the message is sent, so one written today and sent next
// week reaches whoever is there next week.
//
// A message goes by email, into the app (a guardian sees it in their team's page for parents, a
// coach in their messages), or both. Each reader's own details are dropped into the "[Brackets]"
// (server/orgMerge.js), and a household gets one message however many of its children are in it.
// Nothing tracks whether an email was opened. What is counted is who has read it in the app.
//
// The people who run the organization can write to any part of it. A coach can write to the
// teams they coach, and nowhere else.
import { all, db, get, run } from './db.js';
import { can } from './communities.js';
import { mailerStatus, sendMail } from './mailer.js';
import { notify } from './notices.js';
import { MERGE_FIELDS, TEMPLATES, fillMerge, households } from './orgMerge.js';

const HEAD = 'Head coach';
const str = (v, max) => String(v ?? '').slice(0, max).trim();
const nowIso = () => new Date().toISOString();
const pad = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const ids = (v) => [...new Set((Array.isArray(v) ? v : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 2000);
const inList = (list) => (list.length ? list.join(',') : 'NULL');
const parse = (json, d) => {
  try {
    return JSON.parse(json);
  } catch {
    return d;
  }
};

/** Makes what this file keeps. Called once the organization's own tables are there (server/orgs.js). */
export function initMessages() {
  db.exec(`
  CREATE TABLE IF NOT EXISTS org_messages (
    id INTEGER PRIMARY KEY,
    community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
    user_id INTEGER, by_name TEXT NOT NULL DEFAULT '', reply_to TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL, body TEXT NOT NULL,
    audience_json TEXT NOT NULL DEFAULT '{}', audience_text TEXT NOT NULL DEFAULT '',
    email INTEGER NOT NULL DEFAULT 1, portal INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'sent',          -- 'scheduled' | 'sent' | 'cancelled'
    send_at TEXT NOT NULL DEFAULT '', sent_at TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_org_messages ON org_messages(community_id, id);
  CREATE TABLE IF NOT EXISTS org_message_to (
    message_id INTEGER NOT NULL REFERENCES org_messages(id) ON DELETE CASCADE,
    email TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL,   -- 'guardian' | 'coach'
    user_id INTEGER, emailed INTEGER NOT NULL DEFAULT 0, in_app INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (message_id, email)
  );
  `);
}

/** What was sent as who a message is for, put right. */
function cleanAudience(a) {
  const x = a && typeof a === 'object' ? a : {};
  return {
    roles: ['guardians', 'coaches', 'both'].includes(x.roles) ? x.roles : 'guardians',
    season_id: Number(x.season_id) || 0, sport_ids: ids(x.sport_ids), league_ids: ids(x.league_ids), team_ids: ids(x.team_ids), signup_ids: ids(x.signup_ids),
    group: ['unpaid', 'head_coaches', 'volunteers'].includes(x.group) ? x.group : '',
  };
}

/** When a team next plays, in words, for "[First game]". */
function firstGame(teamId) {
  const g = get(
    "SELECT g.date, g.start_time, v.name AS venue FROM org_games g LEFT JOIN org_venues v ON v.id=g.venue_id WHERE (g.home_team_id=? OR g.away_team_id=?) AND g.status='scheduled' AND g.date>=? ORDER BY g.date, g.start_time LIMIT 1",
    teamId, teamId, today(),
  );
  if (!g) return '';
  const day = new Date(`${g.date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const [h, m] = g.start_time ? g.start_time.split(':').map(Number) : [];
  const time = g.start_time ? ` at ${((h + 11) % 12) + 1}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}` : '';
  return `${day}${time}${g.venue ? `, ${g.venue}` : ''}`;
}

/**
 * Everyone a message would reach: `{ readers, guardians, coaches, no_email, text }`. A reader is
 * `{ email, name, kind, user_id, values }`. `no_email` counts players in what was chosen who have
 * no guardian with an email address, and so cannot be written to.
 */
export function audienceOf(c, input) {
  const a = cleanAudience(input);
  // The place in the tree, narrowest first: teams, then divisions, then programs, then the whole season.
  const programLeagues = a.sport_ids.length
    ? all(`SELECT l.id FROM org_leagues l JOIN org_sports sp ON sp.season_id=l.season_id AND lower(sp.name)=lower(l.sport) WHERE l.community_id=? AND sp.id IN (${inList(a.sport_ids)})`, c.id).map((l) => l.id)
    : [];
  const leagues = a.league_ids.length
    ? all(`SELECT id FROM org_leagues WHERE community_id=? AND id IN (${inList(a.league_ids)})`, c.id).map((l) => l.id)
    : a.sport_ids.length
      ? programLeagues
      : a.season_id
        ? all('SELECT id FROM org_leagues WHERE community_id=? AND season_id=?', c.id, a.season_id).map((l) => l.id)
        : [];
  const teams = a.team_ids.length
    ? all(`SELECT id, name FROM teams WHERE community_id=? AND id IN (${inList(a.team_ids)})`, c.id)
    : all(`SELECT id, name FROM teams WHERE community_id=? AND league_id IN (${inList(leagues)})`, c.id);
  const teamIds = teams.map((t) => t.id);
  const about = new Map(
    teams.map((t) => [t.id, { name: t.name, coach: get(`SELECT u.name FROM team_staff s JOIN users u ON u.id=s.user_id WHERE s.team_id=? ORDER BY s.title='${HEAD}' DESC, u.name LIMIT 1`, t.id)?.name ?? '', first_game: firstGame(t.id) }]),
  );
  const teamOf = (id) => about.get(id) ?? (id ? { name: get('SELECT name FROM teams WHERE id=?', id)?.name ?? '', coach: '', first_game: '' } : { name: '', coach: '', first_game: '' });

  let rows = [];
  let noEmail = 0;
  if (a.roles !== 'coaches' && a.group !== 'head_coaches') {
    let signups = a.signup_ids.length
      ? all(`SELECT * FROM org_signups WHERE community_id=? AND id IN (${inList(a.signup_ids)})`, c.id)
      : a.team_ids.length
        ? all(`SELECT * FROM org_signups WHERE community_id=? AND team_id IN (${inList(teamIds)})`, c.id)
        : all(`SELECT * FROM org_signups WHERE community_id=? AND league_id IN (${inList(leagues)})`, c.id);
    if (a.group === 'unpaid') signups = signups.filter((g) => g.fee === 'unpaid');
    if (a.group === 'volunteers') signups = signups.filter((g) => parse(g.answers_json, {})?.volunteer === true);
    for (const g of signups) {
      const t = teamOf(g.team_id);
      const reach = [[g.parent_name, g.parent_email], [g.parent2_name, g.parent2_email]].filter(([, email]) => email);
      if (!reach.length) noEmail++;
      for (const [name, email] of reach) rows.push({ kind: 'guardian', email, name, player: g.name, team: t.name, coach: t.coach, first_game: t.first_game });
    }
  }
  let staff = [];
  if ((a.roles !== 'guardians' || a.group === 'head_coaches') && a.group !== 'unpaid' && a.group !== 'volunteers' && !a.signup_ids.length) {
    staff = all(`SELECT s.team_id, s.title, u.id AS user_id, u.email, u.name FROM team_staff s JOIN users u ON u.id=s.user_id WHERE s.team_id IN (${inList(teamIds)})`).filter((s) => a.group !== 'head_coaches' || s.title === HEAD);
  }
  const account = (email) => get("SELECT id FROM users WHERE lower(email)=? AND status='active'", email)?.id ?? null;
  const guardians = households(rows).map((h) => ({ ...h, kind: 'guardian', user_id: account(h.email) }));
  const coaches = households(staff.map((s) => ({ email: s.email, name: s.name, user_id: s.user_id, player: '', team: teamOf(s.team_id).name, coach: s.name, first_game: teamOf(s.team_id).first_game }))).map((h) => ({ ...h, kind: 'coach', values: { ...h.values, player: '' } }));
  // Someone who is both a coach and a guardian here gets it once, as a guardian, which names their own player.
  const seen = new Set(guardians.map((g) => g.email));
  const readers = [...guardians, ...coaches.filter((x) => !seen.has(x.email))];

  const who = a.group === 'unpaid' ? 'Unpaid families' : a.group === 'volunteers' ? 'Families who offered to help' : a.group === 'head_coaches' ? 'Head coaches' : a.roles === 'both' ? 'Guardians and coaches' : a.roles === 'coaches' ? 'Coaches' : 'Guardians';
  const names = (table, list) => all(`SELECT name FROM ${table} WHERE id IN (${inList(list)}) ORDER BY name COLLATE NOCASE`).map((r) => r.name);
  const where = a.signup_ids.length
    ? `${a.signup_ids.length} chosen ${a.signup_ids.length === 1 ? 'player' : 'players'}`
    : a.team_ids.length
      ? names('teams', a.team_ids).join(', ')
      : a.league_ids.length
        ? names('org_leagues', a.league_ids).join(', ')
        : a.sport_ids.length
          ? all(`SELECT sp.name || ', ' || s.name AS name FROM org_sports sp JOIN org_seasons s ON s.id=sp.season_id WHERE sp.id IN (${inList(a.sport_ids)})`).map((r) => r.name).join('; ')
          : a.season_id
            ? `everyone in ${get('SELECT name FROM org_seasons WHERE id=?', a.season_id)?.name ?? 'the season'}`
            : 'nobody chosen';
  return { readers, guardians: guardians.length, coaches: readers.length - guardians.length, no_email: noEmail, text: `${who}: ${where}`, audience: a, team_ids: teamIds };
}

/** Of the readers there are, the ones a message would get to by the ways chosen. A guardian with no account is reached only by email. */
const reachable = (readers, { email, portal }) => readers.filter((r) => email || (portal && r.user_id));

const sending = new Set();
/**
 * Sends a message that is due: works out who it reaches now, leaves it in the app for those with
 * an account, and emails the rest of the way one at a time after this returns.
 */
export function deliver(messageId) {
  const m = get('SELECT * FROM org_messages WHERE id=?', messageId);
  if (!m || m.status === 'sent' || m.status === 'cancelled' || sending.has(m.id)) return 0;
  sending.add(m.id);
  const c = get('SELECT * FROM communities WHERE id=?', m.community_id);
  const ways = { email: !!m.email && mailerStatus().configured, portal: !!m.portal };
  const readers = reachable(audienceOf(c, parse(m.audience_json, {})).readers, ways);
  const text = (r) => fillMerge(m.body, r.values);
  for (const r of readers) {
    const inApp = ways.portal && r.user_id ? 1 : 0;
    run('INSERT OR IGNORE INTO org_message_to (message_id, email, name, kind, user_id, in_app) VALUES (?,?,?,?,?,?)', m.id, r.email, r.name, r.kind, r.user_id ?? null, inApp);
    // In the app it reads as a message from the organization, in the place each person reads their messages.
    if (inApp) notify(r.user_id, { kind: 'org-message', ref: `m${m.id}`, link: r.kind === 'guardian' ? '/portal' : '/messages', title: `${c.name}: ${fillMerge(m.subject, r.values)}`, body: text(r) });
  }
  run("UPDATE org_messages SET status='sent', sent_at=? WHERE id=?", nowIso(), m.id);
  if (ways.email)
    (async () => {
      for (const r of readers) {
        const sent = await sendMail({ to: r.email, subject: fillMerge(m.subject, r.values), text: `${text(r)}\n\n${c.name}\n${m.reply_to ? `Reply to this email to reach ${m.by_name}.` : ''}`.trim(), replyTo: m.reply_to }).catch(() => ({ ok: false }));
        if (sent.ok) run('UPDATE org_message_to SET emailed=1 WHERE message_id=? AND email=?', m.id, r.email);
      }
      sending.delete(m.id);
    })();
  else sending.delete(m.id);
  return readers.length;
}

/** A sent or waiting message as its organization lists it, with who has read it in the app. */
function messageOut(m) {
  const to = get('SELECT COUNT(*) AS n, COALESCE(SUM(emailed), 0) AS emailed, COALESCE(SUM(in_app), 0) AS in_app FROM org_message_to WHERE message_id=?', m.id);
  const read = get("SELECT COUNT(*) AS n FROM notices WHERE kind='org-message' AND ref=? AND read_at IS NOT NULL", `m${m.id}`).n;
  return {
    id: m.id, subject: m.subject, body: m.body, by: m.by_name, to: m.audience_text, status: m.status, send_at: m.send_at, sent_at: m.sent_at, created_at: m.created_at,
    email: !!m.email, portal: !!m.portal, recipients: to.n, emailed: to.emailed, in_app: to.in_app, read,
  };
}

export function mountMessages(app, { orgEnter, audit }) {
  /** Whether the caller may write to what was chosen: an admin to anywhere, a coach to teams they coach. */
  function mayWrite(at, userId, input) {
    if (can(at.m, 'announce')) return '';
    const a = cleanAudience(input);
    const mine = new Set(all('SELECT s.team_id FROM team_staff s JOIN teams t ON t.id=s.team_id WHERE s.user_id=? AND t.community_id=?', userId, at.c.id).map((r) => r.team_id));
    if (!a.team_ids.length || a.signup_ids.length || !a.team_ids.every((id) => mine.has(id))) return 'You can write to the teams you coach. Choose one or more of them.';
    return '';
  }
  const listOut = (c) => ({
    mail: mailerStatus().configured,
    fields: MERGE_FIELDS.map(({ key, label }) => ({ key, label })),
    templates: TEMPLATES,
    messages: all("SELECT * FROM org_messages WHERE community_id=? AND status<>'cancelled' ORDER BY status='scheduled' DESC, id DESC LIMIT 40", c.id).map(messageOut),
  });

  app.get('/api/communities/:id/org/messages', (req, res) => {
    const at = orgEnter(req, res, { perm: 'announce' });
    if (at) res.json(listOut(at.c));
  });
  // Who a message would reach, before it is written or sent.
  app.post('/api/communities/:id/org/messages/audience', (req, res) => {
    const at = orgEnter(req, res);
    if (!at) return;
    const no = mayWrite(at, req.user.id, req.body.audience);
    if (no) return res.status(403).json({ error: no });
    const found = audienceOf(at.c, req.body.audience);
    const ways = { email: req.body.email !== false && mailerStatus().configured, portal: req.body.portal !== false };
    const reach = reachable(found.readers, ways);
    res.json({
      count: reach.length, guardians: reach.filter((r) => r.kind === 'guardian').length, coaches: reach.filter((r) => r.kind === 'coach').length,
      no_email: found.no_email, unreached: found.readers.length - reach.length, text: found.text, mail: mailerStatus().configured,
      // The first reader's own details, to show what the message reads like.
      sample: reach[0] ? { name: reach[0].name, values: reach[0].values } : null,
    });
  });
  app.post('/api/communities/:id/org/messages', async (req, res) => {
    const at = orgEnter(req, res, { write: true });
    if (!at) return;
    const no = mayWrite(at, req.user.id, req.body.audience);
    if (no) return res.status(403).json({ error: no });
    const subject = str(req.body.subject, 150);
    const body = str(req.body.body, 8000);
    if (!subject) return res.status(400).json({ error: 'Give the message a subject.' });
    if (!body) return res.status(400).json({ error: 'Write the message.' });
    const email = req.body.email !== false;
    const portal = req.body.portal !== false;
    if (!email && !portal) return res.status(400).json({ error: 'Choose at least one way to deliver it.' });
    const found = audienceOf(at.c, req.body.audience);
    const reach = reachable(found.readers, { email: email && mailerStatus().configured, portal });
    // A test goes to the writer alone, reading as it would for the first person on the list.
    if (req.body.test) {
      const values = reach[0]?.values ?? {};
      const r = await sendMail({ to: req.user.email, subject: `[Test] ${fillMerge(subject, values)}`, text: `${fillMerge(body, values)}\n\n${at.c.name}\n\nThis is a test, sent only to you. It reads as it would for ${reach[0]?.name || 'the first person on the list'}.`, replyTo: req.user.email });
      notify(req.user.id, { kind: 'org-message', ref: `test-${at.c.id}`, link: '/messages', title: `[Test] ${at.c.name}: ${fillMerge(subject, values)}`, body: fillMerge(body, values) });
      return res.json({ ...listOut(at.c), test: { emailed: !!r.ok } });
    }
    if (!reach.length) return res.status(400).json({ error: 'That reaches nobody. Choose who it is for.' });
    let sendAt = '';
    if (req.body.send_at) {
      const when = new Date(req.body.send_at);
      if (Number.isNaN(when.getTime())) return res.status(400).json({ error: 'Choose the day and time to send it.' });
      if (when.getTime() < Date.now() + 60_000) return res.status(400).json({ error: 'Choose a time at least a minute from now, or send it now.' });
      sendAt = when.toISOString();
    }
    const id = Number(
      run(
        'INSERT INTO org_messages (community_id, user_id, by_name, reply_to, subject, body, audience_json, audience_text, email, portal, status, send_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
        at.c.id, req.user.id, req.user.name, req.user.email, subject, body, JSON.stringify(found.audience), found.text, email ? 1 : 0, portal ? 1 : 0, 'scheduled', sendAt, nowIso(),
      ).lastInsertRowid,
    );
    const sent = sendAt ? 0 : deliver(id);
    audit(at.c, req, sendAt ? `Scheduled the message "${subject}" for ${found.text}` : `Sent the message "${subject}" to ${sent} ${sent === 1 ? 'person' : 'people'} (${found.text})`);
    res.json({ ...listOut(at.c), sent: { id, count: sendAt ? reach.length : sent, scheduled: sendAt } });
  });
  // A message still waiting to be sent can be taken back.
  app.delete('/api/communities/:id/org/messages/:messageId', (req, res) => {
    const at = orgEnter(req, res, { perm: 'announce', write: true });
    if (!at) return;
    const m = get("SELECT * FROM org_messages WHERE id=? AND community_id=? AND status='scheduled'", Number(req.params.messageId), at.c.id);
    if (!m) return res.status(404).json({ error: 'That message has already been sent, or is not there.' });
    run("UPDATE org_messages SET status='cancelled' WHERE id=?", m.id);
    audit(at.c, req, `Cancelled the scheduled message "${m.subject}"`);
    res.json(listOut(at.c));
  });

  // Messages written to go later are sent when their time comes: looked at once a minute.
  const look = () => {
    try {
      for (const m of all("SELECT id FROM org_messages WHERE status='scheduled' AND send_at<>'' AND send_at<=?", nowIso())) deliver(m.id);
    } catch (e) {
      console.error('Could not send a scheduled message:', e.message);
    }
  };
  setInterval(look, 60_000).unref();
  return { look };
}
