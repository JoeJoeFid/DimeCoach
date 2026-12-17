// A team's page for the people around it: parents, family and friends who have an account.
//
// A coach decides, for each of the three kinds of follower, which parts of the team they see:
// the schedule, news from the coaches, the message board, homework, the plays and resources the
// coach picked out for them, and the roster. A follower sees a team only while they are on its
// list of parents, family and friends. Nothing here lets them change the team.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { all, db, dbPath, get, run } from './db.js';
import { sharedOpening, withoutOpening } from './calendar.js';
import { keepsEvent } from './eventPlans.js';
import { drillView, planView, playView } from './communities.js';
import { attachments, resourceList, forTeam } from './resources.js';
import { sharedPlayerVideos } from './profiles.js';
import { filmFor } from './film.js';
import { deleteUpload, sendUpload } from './images.js';
import { coachesOfTeam, deliver, followersOfTeam, revise } from './inbox.js';
import { mention, mentionedIn, notify } from './notices.js';
import { sendMail } from './mailer.js';
import { publicBase } from './invites.js';
import { scoreOfPlan, teamStatsOut } from './games.js';
import { liveNow } from './streams.js';
import { livePlays } from './liveFeed.js';
import { orgAccess } from './orgs.js';
import { isSystemAdmin } from './auth.js';
import { addAsk, asksBy, cancelAsk } from './inviteAsks.js';
import { poke } from './live.js';

const addColumn = (table, column, ddl) => {
  if (!all(`PRAGMA table_info(${table})`).some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
};
addColumn('teams', 'family_json', "TEXT NOT NULL DEFAULT ''");
// When someone who only follows teams last asked to be let in as a coach, so the administrators are not asked twice in a day.
addColumn('users', 'coach_asked_at', 'TEXT');
// A few random letters that stand for the team in the address of its page, so the address gives away nothing about how many teams there are.
addColumn('teams', 'family_code', "TEXT NOT NULL DEFAULT ''");
// A phone number a guardian keeps for themselves on a team's list.
addColumn('team_contacts', 'phone', "TEXT NOT NULL DEFAULT ''");
// Whether a player can make something on the schedule, as a guardian said. `key` is the schedule's own
// name for the thing: 'p' and a practice or game plan's id, or 'e' and a calendar event's.
db.exec(`
CREATE TABLE IF NOT EXISTS availability (
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  status TEXT NOT NULL,               -- 'in' | 'out'
  note TEXT NOT NULL DEFAULT '', user_id INTEGER, at TEXT NOT NULL,
  PRIMARY KEY (team_id, player_id, key)
);
`);
// Days a player is away, as a guardian said: a first day and a last, whatever is on the schedule then.
db.exec(`
CREATE TABLE IF NOT EXISTS team_away (
  id INTEGER PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL,
  from_date TEXT NOT NULL, to_date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', user_id INTEGER, at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_team_away ON team_away(team_id, to_date);
`);
db.exec(`
CREATE TABLE IF NOT EXISTS team_posts (
  id INTEGER PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id INTEGER, author TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'coach',             -- 'coach' | 'parent' | 'family' | 'friend'
  kind TEXT NOT NULL DEFAULT 'board',             -- 'news' (from the coaches) | 'board' (anyone on the team's page)
  title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_team_posts ON team_posts(team_id, kind, id);
`);
// Who an announcement went out to: 'coach', 'parent', 'family', 'friend', with commas between. Empty for one from before this was asked.
addColumn('team_posts', 'audience', "TEXT NOT NULL DEFAULT ''");
// The message an announcement went out as, so taking the announcement down takes it out of people's Messages too.
addColumn('team_posts', 'message_id', 'INTEGER');
// When an announcement's words were last changed after it went out. Empty for one never changed.
addColumn('team_posts', 'edited_at', "TEXT NOT NULL DEFAULT ''");
// An announcement not yet sent: 'draft', or 'scheduled' to go out by itself at `send_at`. Empty once it has gone out.
addColumn('team_posts', 'status', "TEXT NOT NULL DEFAULT ''");
addColumn('team_posts', 'send_at', "TEXT NOT NULL DEFAULT ''");
// The pictures sent with an announcement: the ids of uploaded files, in the order they were added.
addColumn('team_posts', 'images_json', "TEXT NOT NULL DEFAULT '[]'");
// An emoji a person put on an announcement. One of each kind per person.
db.exec(`
CREATE TABLE IF NOT EXISTS post_reactions (
  id INTEGER PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES team_posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  UNIQUE (post_id, user_id, emoji)
);
CREATE INDEX IF NOT EXISTS idx_post_reactions_post ON post_reactions(post_id);
`);

export const FAMILY_KINDS = ['parent', 'family', 'friend'];
// There was a message board once ('board'). It is gone: people talk in the team's chat. What was written on it is kept.
// 'games' and 'practices' say how much of the schedule is told: when and where games are, and what a practice covers.
// 'film' is the Filmroom: the game videos, clips and cuts a coach has put on the team's page.
// 'live' is watching a game's live video, and 'broadcast' sending it; 'pbp' is following a game play by play while it is scored.
// 'availability' is saying whether their own player can make a practice or a game; 'contact' is changing their own name and phone number.
export const FAMILY_SECTIONS = ['schedule', 'games', 'practices', 'live', 'broadcast', 'pbp', 'news', 'homework', 'playbook', 'drills', 'resources', 'film', 'roster', 'availability', 'contact', 'team_stats', 'own_stats'];
// 'team_stats' is seeing the team's numbers: its scored games and each player's totals. 'own_stats' is
// keeping stats of their own for a player on this team. Taking their own is open until a coach closes
// it, as it always was; the team's numbers are closed until a coach opens them.
// A parent sees most things, family a little, and a friend the schedule, until a coach says otherwise.
const DEFAULTS = {
  parent: { schedule: true, games: true, practices: false, live: true, broadcast: false, pbp: true, news: true, homework: true, playbook: true, drills: true, resources: true, film: true, roster: true, availability: true, contact: true, team_stats: false, own_stats: true },
  family: { schedule: true, games: true, practices: false, live: true, broadcast: false, pbp: true, news: true, homework: false, playbook: false, drills: false, resources: true, film: false, roster: false, availability: false, contact: false, team_stats: false, own_stats: true },
  friend: { schedule: true, games: true, practices: false, live: true, broadcast: false, pbp: true, news: false, homework: false, playbook: false, drills: false, resources: false, film: false, roster: false, availability: false, contact: false, team_stats: false, own_stats: true },
};
/**
 * How much families can do, as an organization sets it for all its teams at once. Each level is the
 * parts above, on or off, for each kind of person:
 *   'messages'     nothing to sign in for: families hear from the team by email
 *   'view'         they sign in to see their team, its schedule and scores, and what was sent
 *   'interactive'  all of that, and they take part: the message board, homework and what is shared,
 *                  saying whether their player can come, and keeping their own details up to date
 */
export const PORTAL_LEVELS = ['messages', 'view', 'interactive'];
const LEVEL_ON = {
  messages: { parent: [], family: [], friend: [] },
  view: { parent: ['schedule', 'games', 'pbp', 'live', 'news', 'roster', 'own_stats'], family: ['schedule', 'games', 'pbp', 'live', 'news', 'own_stats'], friend: ['schedule', 'games', 'own_stats'] },
  interactive: { parent: ['schedule', 'games', 'pbp', 'live', 'news', 'roster', 'homework', 'resources', 'playbook', 'drills', 'film', 'availability', 'contact', 'own_stats'], family: ['schedule', 'games', 'pbp', 'live', 'news', 'resources', 'own_stats'], friend: ['schedule', 'games', 'own_stats'] },
};
/** The parts a level opens, in the shape a team keeps them. */
export const levelAccess = (level) => Object.fromEntries(FAMILY_KINDS.map((k) => [k, Object.fromEntries(FAMILY_SECTIONS.map((sec) => [sec, (LEVEL_ON[level] ?? LEVEL_ON.view)[k].includes(sec)]))]));
/**
 * Sets an organization's teams to a level. With `onlyNew`, only teams nobody has set anything for
 * yet: the ones just made. What a team has picked out to share (plays, drills, resources) is kept.
 */
export function applyPortalLevel(communityId, level, onlyNew = false) {
  if (!PORTAL_LEVELS.includes(level)) return 0;
  const teams = all(`SELECT * FROM teams WHERE community_id=?${onlyNew ? " AND COALESCE(family_json, '') IN ('', '{}')" : ''}`, communityId);
  for (const t of teams) run('UPDATE teams SET family_json=? WHERE id=?', JSON.stringify({ ...settingsOf(t), access: levelAccess(level) }), t.id);
  return teams.length;
}

const str = (v, max = 200) => String(v ?? '').slice(0, max);
const parse = (s, fallback) => {
  try {
    return JSON.parse(s) ?? fallback;
  } catch {
    return fallback;
  }
};
const nowIso = () => new Date().toISOString();
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** What a team shows its followers: who sees which part, and the plays, drills and resources picked out for them. */
export function settingsOf(team) {
  const saved = parse(team.family_json, {}) || {};
  const access = {};
  for (const k of FAMILY_KINDS) access[k] = Object.fromEntries(FAMILY_SECTIONS.map((s) => [s, typeof saved.access?.[k]?.[s] === 'boolean' ? saved.access[k][s] : DEFAULTS[k][s]]));
  return {
    access,
    plays: (Array.isArray(saved.plays) ? saved.plays : []).map(Number).filter(Number.isInteger),
    drills: (Array.isArray(saved.drills) ? saved.drills : []).map(Number).filter(Number.isInteger),
    resources: (Array.isArray(saved.resources) ? saved.resources : []).map((k) => str(k, 2100)),
  };
}
/** Replaces one of a team's lists of what is shared with its followers: 'plays', 'drills' or 'resources'. */
export function saveFamilyList(team, key, list) {
  const s = settingsOf(get('SELECT * FROM teams WHERE id=?', team.id));
  s[key] = [...new Set(list)].slice(0, 500);
  run('UPDATE teams SET family_json=? WHERE id=?', JSON.stringify(s), team.id);
}
/** The sport a team's games are scored as, which is what its followers' pages lay scores and stats out by. */
const sportOf = (team) => team.score_sport || get('SELECT name FROM sports WHERE id=?', team.sport_id)?.name || '';
/** The sport a team is shown as: its name and its ball. The same as its sport unless the system administrator changed only those. */
const sportShown = (team) => team.sport_label || get('SELECT name FROM sports WHERE id=?', team.sport_id)?.name || '';
const audienceOf = (p) => String(p.audience || '').split(',').filter(Boolean);
/** The pictures that went with a post, as file ids. */
export const postImages = (p) => {
  try {
    const ids = JSON.parse(p?.images_json || '[]');
    return Array.isArray(ids) ? ids.map(Number).filter(Number.isInteger) : [];
  } catch {
    return [];
  }
};
const MAX_POST_IMAGES = 6;
/** Nothing but emoji: pictures, flags, and the joiners and skin tones that go with them. */
const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u200d\ufe0f\u20e3\u{1f3fb}-\u{1f3ff}])+$/u;
const MAX_REACTION_KINDS = 20;
/** The emoji put on an announcement, in the order each was first used: who used it, and whether the reader did. */
export function postReactions(postId, userId) {
  const kinds = [];
  for (const r of all('SELECT r.emoji, r.user_id, u.name FROM post_reactions r JOIN users u ON u.id=r.user_id WHERE r.post_id=? ORDER BY r.id', postId)) {
    let kind = kinds.find((k) => k.emoji === r.emoji);
    if (!kind) kinds.push((kind = { emoji: r.emoji, names: [], mine: false }));
    if (r.user_id === userId) kind.mine = true;
    else kind.names.push(r.name);
  }
  return kinds;
}
/** The team of an announcement this person may read: whoever wrote it, everyone it was sent to, the team's coaches, and its followers of the kinds it went out to. */
function newsTeamFor(p, user) {
  const team = p && get('SELECT * FROM teams WHERE id=? AND deleted_at IS NULL', p.team_id);
  if (!team) return null;
  const me = user.id;
  const audience = audienceOf(p);
  const may =
    p.user_id === me ||
    (p.message_id && !!get('SELECT 1 AS ok FROM direct_recipients WHERE message_id=? AND user_id=?', p.message_id, me)) ||
    coachesOfTeam(team).some((c) => c.id === me) ||
    isSystemAdmin(user) ||
    followersOfTeam(team).some((f) => !p.status && f.id === me && (audience.length === 0 || audience.includes(f.kind)) && settingsOf(team).access?.[f.kind]?.news);
  return may ? team : null;
}
const postOut = (p, userId) => ({ reactions: p.kind === 'news' && !p.status ? postReactions(p.id, userId) : [], id: p.id, kind: p.kind, title: p.title, body: p.body, author: p.author, role: p.role, at: p.created_at, mine: p.user_id === userId, audience: audienceOf(p), images: postImages(p), edited: !!p.edited_at, status: p.status || '', send_at: p.send_at || '' });
/** A team's posts of one kind, newest first. With `as`, only the announcements that went out to that kind of follower; one from before audiences is for everyone. */
const postsOf = (teamId, kind, userId, as = '') =>
  all('SELECT * FROM team_posts WHERE team_id=? AND kind=? ORDER BY created_at DESC, id DESC LIMIT 200', teamId, kind)
    // A draft, or one waiting for its time, is for the coaches alone.
    .filter((p) => !as || (!p.status && (!p.audience || audienceOf(p).includes(as))))
    .map((p) => postOut(p, userId));
/** The groups an announcement can go out to. */
const AUDIENCES = ['coach', 'parent', 'family', 'friend'];

// Each person may post only so often, so the board cannot be flooded.
const posted = new Map();
const POST_LIMIT = 30;
function tooManyPosts(userId) {
  const recent = (posted.get(userId) || []).filter((t) => Date.now() - t < 60 * 60_000);
  posted.set(userId, [...recent, Date.now()]);
  return recent.length >= POST_LIMIT;
}
/** Who reads a team's board, and so can be named on it: its coaches, and the followers it is open to. */
function boardPeople(team) {
  const access = settingsOf(team).access;
  const coaches = coachesOfTeam(team).map((p) => ({ id: p.id, name: p.name, coach: true }));
  const seen = new Set(coaches.map((p) => p.id));
  return [...coaches, ...followersOfTeam(team).filter((p) => !seen.has(p.id) && access?.[p.kind]?.board).map((p) => ({ id: p.id, name: p.name, coach: false }))];
}
const boardNames = (team) => [...new Set(boardPeople(team).map((p) => p.name))];
/** Only pictures uploaded to the team's own account, and only so many. */
const cleanPostImages = (list, ownerId) =>
  Array.isArray(list) ? [...new Set(list.map(Number).filter(Number.isInteger))].filter((id) => get("SELECT 1 AS ok FROM images WHERE id=? AND owner_id=? AND mime LIKE 'image/%'", id, ownerId)).slice(0, MAX_POST_IMAGES) : [];
/** When a scheduled announcement goes out, as asked for: '' unless it is a time still to come, within a year. */
function sendTime(asked) {
  const t = new Date(String(asked || '')).getTime();
  return Number.isFinite(t) && t > Date.now() + 30_000 && t < Date.now() + 366 * 86_400_000 ? new Date(t).toISOString() : '';
}
/** Deletes uploaded pictures that an announcement has let go of, unless something else has come to use the same file. */
function dropUnusedPictures(ownerId, ids) {
  if (!ids.length) return;
  const used = new Set([
    ...attachments(ownerId).map((a) => a.file_id),
    ...all('SELECT file_id FROM resources WHERE owner_id=? AND file_id IS NOT NULL', ownerId).map((r) => r.file_id),
    ...all("SELECT p.images_json FROM team_posts p JOIN teams t ON t.id=p.team_id WHERE t.owner_id=? AND p.images_json<>'[]'", ownerId).flatMap(postImages),
  ]);
  for (const id of ids) if (!used.has(id)) deleteUpload(id, ownerId);
}
/**
 * Sends an announcement out: to the Messages of everyone in the groups picked for it, with a
 * notification. From here it is on the team's page, dated now.
 */
function goOut(team, user, postId) {
  run("UPDATE team_posts SET status='', send_at='', created_at=? WHERE id=?", nowIso(), postId);
  const p = get('SELECT * FROM team_posts WHERE id=?', postId);
  const audience = audienceOf(p);
  const to = new Set([...(audience.includes('coach') ? coachesOfTeam(team) : []), ...followersOfTeam(team).filter((f) => audience.includes(f.kind))].map((f) => f.id));
  to.delete(user.id);
  if (to.size) run('UPDATE team_posts SET message_id=? WHERE id=?', deliver(user, [...to], { subject: p.title || `${team.name} announcement`, body: p.body, title: (name) => `${team.name}: announcement from ${name}`, tag: 'news' }), p.id);
}
/** Sends every scheduled announcement whose time has come. One whose writer has gone is kept as a draft for the other coaches. */
function sendDue() {
  for (const p of all("SELECT p.* FROM team_posts p JOIN teams t ON t.id=p.team_id WHERE p.kind='news' AND p.status='scheduled' AND p.send_at<>'' AND p.send_at<=? AND t.deleted_at IS NULL", nowIso())) {
    try {
      const team = get('SELECT * FROM teams WHERE id=?', p.team_id);
      const user = get("SELECT * FROM users WHERE id=? AND status='active'", p.user_id);
      if (user && p.body && audienceOf(p).length) goOut(team, user, p.id);
      else run("UPDATE team_posts SET status='draft', send_at='' WHERE id=?", p.id);
    } catch (e) {
      console.error(`Could not send the scheduled announcement ${p.id}:`, e.message);
    }
  }
}
function addPost(team, user, role, kind, b, base = '') {
  const body = str(b.body, 4000).trim();
  const title = kind === 'news' ? str(b.title, 120).trim() : '';
  // An announcement can be kept as a draft, or set to go out later. Anything else goes out now.
  const status = kind === 'news' && (b.status === 'draft' || b.status === 'scheduled') ? b.status : '';
  if (!body && !(status === 'draft' && title)) return 'Write something first.';
  if (tooManyPosts(user.id)) return 'You have posted a lot in the last hour. Try again a little later.';
  // An announcement is a message to the team: it goes out to the groups picked for it, the coaches and the parents unless told otherwise.
  const audience = kind === 'news' ? (Array.isArray(b.to) ? AUDIENCES.filter((a) => b.to.includes(a)) : ['coach', 'parent']) : [];
  if (kind === 'news' && status !== 'draft' && audience.length === 0) return 'Choose who the announcement goes out to.';
  const sendAt = status === 'scheduled' ? sendTime(b.send_at) : '';
  if (status === 'scheduled' && !sendAt) return 'Choose a date and time that is still to come.';
  // Pictures go with an announcement only.
  const images = kind === 'news' ? cleanPostImages(b.images, team.owner_id) : [];
  const postId = run(
    'INSERT INTO team_posts (team_id, user_id, author, role, kind, title, body, created_at, audience, images_json, status, send_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    team.id, user.id, user.name, role, kind, title, body, nowIso(), audience.join(','), JSON.stringify(images), status, sendAt,
  ).lastInsertRowid;
  if (kind === 'news' && !status) goOut(team, user, postId);
  // Someone named with "@" on the board is told, with a link to the message that names them.
  if (kind === 'board')
    for (const p of mentionedIn(body, boardPeople(team).filter((x) => x.id !== user.id)))
      mention(p.id, {
        by: user.name, where: `on the ${team.name} message board`, body, ref: `team-post-${postId}`, base,
        link: p.coach ? `/go/board/${team.id}?post=${postId}` : `/portal/${slugOf(team)}?tab=messages&show=board&post=${postId}`,
      });
  return '';
}

/**
 * Changes an announcement. One that has gone out has its headline, words and pictures changed on the
 * team's page and in the Messages of everyone it was sent to, and with `notify` they are all told
 * again. A draft or a scheduled one can have anything changed, and be sent. Answers with what is wrong, or nothing.
 */
function editPost(team, user, postId, b) {
  const p = get("SELECT * FROM team_posts WHERE id=? AND team_id=? AND kind='news'", Number(postId) || 0, team.id);
  if (!p) return 'That announcement is no longer there.';
  const body = str(b.body, 4000).trim();
  const title = str(b.title, 120).trim();
  const before = postImages(p);
  const images = Array.isArray(b.images) ? cleanPostImages(b.images, team.owner_id) : before;
  const gone = before.filter((id) => !images.includes(id));
  if (!p.status) {
    // One that has gone out: its words and its pictures change where it is read. Who it went to stays.
    if (!body) return 'Write something first.';
    const changed = body !== p.body || title !== p.title || JSON.stringify(images) !== JSON.stringify(before);
    if (changed) run('UPDATE team_posts SET title=?, body=?, images_json=?, edited_at=? WHERE id=?', title, body, JSON.stringify(images), nowIso(), p.id);
    if (p.message_id && (changed || b.notify)) revise(p.message_id, { subject: title || `${team.name} announcement`, body, notify: !!b.notify, title: `${team.name}: announcement updated by ${user.name}` });
  } else {
    // A draft, or one waiting for its time: all of it can change, and it can be sent, kept, or given a time.
    const want = b.status === 'sent' ? '' : b.status === 'scheduled' ? 'scheduled' : 'draft';
    const audience = Array.isArray(b.to) ? AUDIENCES.filter((a) => b.to.includes(a)) : audienceOf(p);
    if (!body && !(want === 'draft' && title)) return 'Write something first.';
    if (want !== 'draft' && audience.length === 0) return 'Choose who the announcement goes out to.';
    const sendAt = want === 'scheduled' ? sendTime(b.send_at) : '';
    if (want === 'scheduled' && !sendAt) return 'Choose a date and time that is still to come.';
    run('UPDATE team_posts SET title=?, body=?, audience=?, images_json=?, status=?, send_at=? WHERE id=?', title, body, audience.join(','), JSON.stringify(images), want || 'draft', sendAt, p.id);
    // Whoever sends it is who it is from.
    if (!want) {
      run('UPDATE team_posts SET user_id=?, author=? WHERE id=?', user.id, user.name, p.id);
      goOut(team, user, p.id);
    }
  }
  dropUnusedPictures(team.owner_id, gone);
  return '';
}

/**
 * Takes down something on a team's page. An announcement also went to people's Messages: that
 * message is taken back from everyone, so nobody is left reading what the coaches removed.
 */
function removePost(teamId, postId) {
  const p = get('SELECT * FROM team_posts WHERE id=? AND team_id=?', Number(postId) || 0, teamId);
  if (!p) return;
  if (p.kind === 'news') {
    // One from before the message was kept with it is found by who sent it and what it says.
    const messages = p.message_id ? [{ id: p.message_id }] : all("SELECT id FROM direct_messages WHERE from_id=? AND tag='news' AND body=?", p.user_id, p.body);
    for (const m of messages) {
      const readers = all('SELECT user_id FROM direct_recipients WHERE message_id=?', m.id).map((r) => r.user_id);
      run('DELETE FROM direct_recipients WHERE message_id=?', m.id);
      run('DELETE FROM direct_messages WHERE id=?', m.id);
      if (readers.length) poke(readers);
    }
  }
  run('DELETE FROM post_reactions WHERE post_id=?', p.id);
  run('DELETE FROM team_posts WHERE id=?', p.id);
  // Its pictures were uploaded for it and go with it.
  const team = get('SELECT owner_id FROM teams WHERE id=?', teamId);
  if (team) dropUnusedPictures(team.owner_id, postImages(p));
}

/**
 * Tells the team about a game: its coaches, and each kind of follower who is told when and where
 * games are. It goes out as an announcement, so it is in their Messages and on the team's page.
 * Answers with what is wrong, or nothing.
 */
export const announceGame = (team, user, { title, body }) => addPost(team, user, 'coach', 'news', { title, body, to: gameAudience(team) });
/** Who is told about a game: the coaches, and each kind of follower the team tells when and where its games are. */
export function gameAudience(team) {
  const access = settingsOf(team).access;
  return ['coach', ...FAMILY_KINDS.filter((k) => access[k].schedule && access[k].games)];
}
/** What the coaches wrote for parents about a game, where there is anything: when to arrive, what to wear and bring, and their notes. */
function gameInfo(gameJson) {
  const g = parse(gameJson, {}) || {};
  const info = { arrive: str(g.arrive, 10), uniform: str(g.uniform, 300).trim(), bring: str(g.bring, 300).trim(), notes: str(g.parent_notes, 4000).trim() };
  return Object.values(info).some(Boolean) ? info : null;
}

/**
 * The teams a person follows, by id. A team they also coach is left out: coaching it already gives
 * them all of it, so it is not offered a second time as a team they follow.
 */
const followedIds = (userId) =>
  all(
    `SELECT DISTINCT c.team_id FROM team_contacts c JOIN teams t ON t.id=c.team_id
      WHERE c.user_id=?
        AND c.team_id NOT IN (SELECT team_id FROM team_staff WHERE user_id=?)
        AND t.owner_id NOT IN (SELECT owner_id FROM memberships WHERE user_id=? AND role='owner')`,
    userId, userId, userId,
  ).map((r) => r.team_id);
/** How many teams a person follows, for the menu. */
export const followingCount = (userId) => followedIds(userId).length;

// --- For the followers ------------------------------------------------------------
/** The team's code for the address of its page, made the first time it is needed. It always starts with a letter. */
function codeOf(team) {
  if (team.family_code) return team.family_code;
  const letters = 'abcdefghjkmnpqrstuvwxyz';
  const rest = 'abcdefghjkmnpqrstuvwxyz23456789';
  let code;
  do {
    const bytes = crypto.randomBytes(6);
    code = letters[bytes[0] % letters.length] + [...bytes.subarray(1)].map((b) => rest[b % rest.length]).join('');
  } while (get('SELECT 1 AS ok FROM teams WHERE family_code=?', code));
  run('UPDATE teams SET family_code=? WHERE id=?', code, team.id);
  team.family_code = code;
  return code;
}
/** How a team is named in the address of its page: its name, then its code. Only the code is looked up, so a renamed team keeps its old links. */
export const slugOf = (team) => {
  const name = String(team.name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `${name || 'team'}-${codeOf(team)}`;
};
/** The team an address names. A bare number is how the address used to be written, and still works. */
function teamIdOf(ref) {
  const text = String(ref ?? '');
  if (/^\d+$/.test(text)) return Number(text);
  const code = text.split('-').pop();
  return (code && get('SELECT id FROM teams WHERE family_code=?', code)?.id) || 0;
}
/** The team and how this person is on its list, or null when they are not. */
function follow(userId, ref) {
  const teamId = typeof ref === 'number' ? ref : teamIdOf(ref);
  const c = get('SELECT * FROM team_contacts WHERE user_id=? AND team_id=? ORDER BY id LIMIT 1', userId, Number(teamId));
  const team = c && get('SELECT * FROM teams WHERE id=?', c.team_id);
  if (!team) return null;
  const mine = new Set(parse(c.player_ids_json, []).map(Number));
  const players = all('SELECT id, name FROM players WHERE team_id=? AND active=1 ORDER BY name COLLATE NOCASE', team.id).filter((p) => mine.has(p.id));
  // A guest is on the list only to be shown video (film.js): no part of the team's page is open to them.
  if (c.kind === 'guest') return { team, kind: 'guest', players: [], settings: settingsOf(team), can: Object.fromEntries(FAMILY_SECTIONS.map((s) => [s, false])) };
  const kind = FAMILY_KINDS.includes(c.kind) ? c.kind : 'friend';
  return { team, kind, players, settings: settingsOf(team), can: settingsOf(team).access[kind] };
}
/** How a preview of a team's page is named in an address: who to be, then the team's number. */
const PREVIEW = /^preview__(parent|family|friend)__(\d+)$/;
/** The made-up player a preview's parent or relative is here for; a friend has none. No real player has this number, so nothing of a real family's shows. */
const SAMPLE_PLAYER = { id: 0, name: 'Sample Player' };
/**
 * A team's page as one kind of follower would find it, for someone who runs the team: its owner,
 * a coach on its staff, or an admin of its organization. They are nobody on the team's list, so
 * nothing a real family wrote is shown as theirs, and `enter` lets them change nothing.
 */
function previewOf(req, ref) {
  const { user } = req;
  const m = PREVIEW.exec(String(ref ?? ''));
  const team = m && get('SELECT * FROM teams WHERE id=?', Number(m[2]));
  if (!team) return null;
  const runs = team.owner_id === req.ownerId || get('SELECT 1 AS ok FROM team_staff WHERE team_id=? AND user_id=?', team.id, user.id) || orgAccess(user, team.id) || isSystemAdmin(user);
  if (!runs) return null;
  const settings = settingsOf(team);
  return { team, kind: m[1], players: m[1] === 'friend' ? [] : [SAMPLE_PLAYER], settings, can: settings.access[m[1]], preview: `preview__${m[1]}__${team.id}` };
}
/**
 * The days a team's players are away that have not all passed, soonest first. `own` is the players
 * the reader speaks for: theirs can be taken back by them. With `only`, nothing of anyone else's is told.
 */
const awayOf = (teamId, own, only = false) => {
  const mine = new Set(own.map((p) => p.id));
  return all(
    'SELECT a.*, p.name AS player, u.name AS by FROM team_away a JOIN players p ON p.id=a.player_id AND p.active=1 LEFT JOIN users u ON u.id=a.user_id WHERE a.team_id=? AND a.to_date>=? ORDER BY a.from_date, a.to_date, a.id',
    teamId, isoDay(new Date()),
  )
    .filter((a) => !only || mine.has(a.player_id))
    .map((a) => ({ id: a.id, player_id: a.player_id, player: a.player, from: a.from_date, to: a.to_date, note: a.note, by: a.by || '', mine: mine.has(a.player_id) }));
};
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Writes down days away for one of `own`. Answers with what is wrong, or nothing. */
const addAway = (teamId, own, b, userId) => {
  const player = own.find((p) => p.id === Number(b?.player_id));
  if (!player) return 'Choose one of your own players.';
  const from = String(b.from || '');
  const to = String(b.to || '') || from;
  if (!DAY.test(from) || !DAY.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) return 'Choose the first day.';
  if (to < from) return 'The last day is before the first.';
  if (to < isoDay(new Date())) return 'Those days have passed.';
  if (Date.parse(to) - Date.parse(from) > 366 * 86400000) return 'That is more than a year. Choose a shorter time.';
  if (get('SELECT COUNT(*) AS n FROM team_away WHERE team_id=? AND player_id=?', teamId, player.id).n >= 100) return 'There are too many of these for this player. Take some away first.';
  run('INSERT INTO team_away (team_id, player_id, from_date, to_date, note, user_id, at) VALUES (?,?,?,?,?,?,?)', teamId, player.id, from, to, str(b.note, 200).trim(), userId, nowIso());
  return '';
};
/** Takes back days away, where they are for one of `own`. */
const removeAway = (teamId, own, awayId) => {
  const a = get('SELECT player_id FROM team_away WHERE id=? AND team_id=?', Number(awayId), teamId);
  if (a && own.some((p) => p.id === a.player_id)) run('DELETE FROM team_away WHERE id=?', Number(awayId));
};
/** A coach's own children on a team: the players they are on its list as a parent of, by their account or their email address. */
const kidsOf = (user, teamId) => {
  const email = String(user.email || '').toLowerCase();
  const ids = new Set();
  for (const c of all("SELECT player_ids_json FROM team_contacts WHERE team_id=? AND kind='parent' AND (user_id=? OR (email<>'' AND lower(email)=?))", teamId, user.id, email)) for (const id of parse(c.player_ids_json, [])) ids.add(Number(id));
  return all('SELECT id, name, parent_email FROM players WHERE team_id=? AND active=1 ORDER BY name COLLATE NOCASE', teamId)
    .filter((p) => ids.has(p.id) || (!!email && String(p.parent_email || '').toLowerCase() === email))
    .map((p) => ({ id: p.id, name: p.name }));
};
/** A guardian's own line on a team's list: what they can change about themselves. */
const myContact = (userId, teamId) => {
  const c = get('SELECT name, email, phone FROM team_contacts WHERE user_id=? AND team_id=? ORDER BY id LIMIT 1', userId, teamId);
  return c ? { name: c.name, email: c.email, phone: c.phone || '' } : null;
};
const coachesOf = (team) => {
  const staff = all('SELECT u.name, s.title FROM team_staff s JOIN users u ON u.id=s.user_id WHERE s.team_id=? ORDER BY u.name COLLATE NOCASE', team.id);
  // A team in a coach's own workspace is coached by whoever the workspace belongs to.
  const owners = team.community_id ? [] : all("SELECT u.name, 'Coach' AS title FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.owner_id=? AND m.role='owner' AND u.status='active'", team.owner_id);
  return [...owners, ...staff].map((s) => ({ name: s.name, title: s.title || 'Coach' }));
};
/** What a practice covers, for a parent: its parts and how long each runs. None of the coach's notes. */
function practiceSummary(planId) {
  const items = all('SELECT kind, title, duration_min FROM plan_items WHERE plan_id=? ORDER BY position, id', planId).map((it) => ({
    title: it.title || (it.kind === 'break' ? 'Break' : 'Practice item'), minutes: Number(it.duration_min) || 0, rest: it.kind === 'break',
  }));
  return items.length ? { minutes: planLength(planId), items } : null;
}
/**
 * How long a plan runs on the clock, in minutes, counted the way the coach's own pages count it
 * (schedule and planMinutes in client/src/util.ts): parts set to run beside the one before them
 * share its time, which lasts as long as the longest of them. A break always stands alone.
 */
export function planLength(planId) {
  const items = all('SELECT kind, duration_min, extras_json FROM plan_items WHERE plan_id=? ORDER BY position, id', planId).map((it) => ({
    rest: it.kind === 'break', minutes: Number(it.duration_min) || 0, beside: parse(it.extras_json, {})?.beside === true,
  }));
  let total = 0;
  let slot = 0;
  items.forEach((it, i) => {
    const joins = i > 0 && it.beside && !it.rest && !items[i - 1].rest;
    if (!joins) {
      total += slot;
      slot = 0;
    }
    slot = Math.max(slot, it.minutes);
  });
  return total + slot;
}
/** The time of day some minutes after another, both as "17:30". Empty when there is no time to start from. */
const clockAfter = (start, minutes) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(start || ''));
  if (!m) return '';
  const at = (Number(m[1]) * 60 + Number(m[2]) + minutes) % 1440;
  return `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`;
};
/**
 * The team's days: what is on its calendar, and the practices and games planned for days the calendar does not have.
 * `can.games` says whether a game's time and place are told, and `can.practices` whether a practice comes with what it covers.
 */
function scheduleOf(team, can) {
  const since = new Date();
  since.setDate(since.getDate() - 60);
  const from = isoDay(since);
  const opening = sharedOpening(all("SELECT title FROM events WHERE team_id=? AND uid NOT LIKE 'league-%' AND uid NOT LIKE 'file-%'", team.id).map((r) => r.title));
  const today = isoDay(new Date());
  // Put together the way a coach's own calendar is (buildSchedule in client/src/schedule.ts), so a
  // parent is told the same day, time and place the coach sees. A calendar event that has a practice
  // written for it shows once, as that practice, with the practice's time.
  const list = all(
    "SELECT p.id, p.title, p.date, p.start_time, p.location, p.is_game, p.game_json, p.event_uid, (SELECT COUNT(*) FROM plan_items WHERE plan_id=p.id) AS items FROM plans p WHERE p.team_id=? AND p.kind='practice' AND p.is_template=0 AND p.date>=? AND p.date<>''",
    team.id, from,
  ).map((p) => ({
    // A practice the coach has planned ends when its last part does, as the coach's own schedule shows it.
    key: `p${p.id}`, kind: p.is_game ? 'game' : 'practice', title: p.title || 'Practice', date: p.date, start_time: p.start_time || '', end_time: !p.is_game && p.items > 0 && planLength(p.id) > 0 ? clockAfter(p.start_time, planLength(p.id)) : '', location: p.location || '',
    plan: p.id, uid: p.event_uid || '', filled: p.items > 0 || (!!p.is_game && String(p.game_json || '').length > 2), event: false, alt: '', info: p.is_game ? gameInfo(p.game_json) : null,
  }));
  const filledFirst = [...list].sort((x, y) => Number(y.filled) - Number(x.filled));
  for (const ev of all('SELECT * FROM events WHERE team_id=? AND gone=0 AND hidden=0 AND date>=? ORDER BY date, start_time, id', team.id, from)) {
    const short = withoutOpening(ev.title, opening);
    // A game only pairs with a plan made for it (same title), so a practice on game day stays separate.
    // A plan made for this event is its plan, whatever it has been renamed, unless it is a practice the coach moved to another day. One made before plans remembered that goes by day and title.
    // An event from an uploaded file stands by itself: only a plan made for it is its plan.
    const byDay = !String(ev.uid).startsWith('file-');
    const planned =
      list.find((e) => !e.event && keepsEvent({ event_uid: e.uid, date: e.date, is_game: e.kind === 'game' }, ev)) ||
      (byDay ? filledFirst.find((e) => !e.uid && e.date === ev.date && !e.event && (e.title === short || e.title === ev.title)) : undefined) ||
      // Last, a practice on the calendar and an unnamed practice plan of the same day are one practice. Anything else is a thing of its own.
      (byDay && ev.kind === 'practice' ? filledFirst.find((e) => !e.uid && e.kind === 'practice' && e.title === 'Practice' && e.date === ev.date && !e.event) : undefined);
    if (planned) {
      planned.event = true;
      planned.alt = `e${ev.id}`;
      // The coach's plan is what counts. Only what it leaves unsaid does the calendar fill in.
      // A plan with no start time was set to all day by the coach, so the calendar's time is not put back.
      if (planned.start_time) planned.end_time ||= ev.end_time || '';
      planned.location ||= ev.location || '';
    } else
      list.push({
        key: `e${ev.id}`, kind: ev.kind, title: short || (ev.kind === 'game' ? 'Game' : ev.kind === 'practice' ? 'Practice' : 'Event'),
        date: ev.date, start_time: ev.start_time || '', end_time: ev.end_time || '', location: ev.location || '', plan: 0, filled: true, event: true, alt: '', info: null,
      });
  }
  return list
    // A blank practice for today or earlier that is not on the calendar was started and left. It is not a real practice.
    .filter((e) => e.filled || e.event || e.date > today)
    .sort((x, y) => x.date.localeCompare(y.date) || x.start_time.localeCompare(y.start_time))
    .map(({ plan, filled: _filled, event: _event, uid: _uid, ...d }) => ({ ...d, plan }))
    .map((d) => {
      // Without the details, a game is only a game on its day.
      if (d.kind === 'game' && !can.games) return { key: d.key, alt: d.alt, kind: d.kind, title: 'Game', date: d.date, start_time: '', end_time: '', location: '', summary: null, info: null };
      const { plan, ...day } = d;
      // A game someone is scoring, or has scored, comes with its score.
      return { ...day, summary: plan && day.kind === 'practice' && can.practices ? practiceSummary(plan) : null, score: plan && day.kind === 'game' ? scoreOfPlan(plan) : null };
    });
}
// For the calendar a person subscribes to from their own calendar app (teamCalendar.js).
export { follow as followOf, scheduleOf as scheduleFor };
/** Homework for the whole team, and for this person's own players. */
/** A team's homework for one follower. With `namedOnly`, only the sheets set for their own players by name: what they are shown when homework as a whole is shut to their kind. */
function homeworkOf(team, players, namedOnly = false) {
  const mine = new Map(players.map((p) => [p.id, p.name]));
  return all("SELECT * FROM plans WHERE team_id=? AND kind='homework' AND is_template=0 ORDER BY date DESC, id DESC LIMIT 60", team.id)
    .map((p) => {
      const to = parse(p.assigned_json, []).map(Number);
      const names = to.filter((id) => mine.has(id)).map((id) => mine.get(id));
      if (to.length && !names.length) return null;
      if (namedOnly && !to.length) return null;
      return { id: p.id, title: p.title || 'Homework', date: p.date || '', due: p.due_date || '', for: to.length ? names : [], content: planView(p) };
    })
    .filter(Boolean);
}
const sharedDrills = (team, settings) => settings.drills.map((id) => get('SELECT * FROM drills WHERE id=? AND owner_id=?', id, team.owner_id)).filter(Boolean).map((d) => ({ id: d.id, ...drillView(d) }));
const sharedPlays = (team, settings) => settings.plays.map((id) => get('SELECT * FROM plays WHERE id=? AND owner_id=?', id, team.owner_id)).filter(Boolean).map(playView);
function sharedResources(team, settings) {
  if (!settings.resources.length) return [];
  const want = new Set(settings.resources);
  // Whether a small preview picture is kept for a link, so the page knows to ask for it.
  const kept = new Set(all("SELECT url FROM link_thumbs WHERE owner_id=? AND state='ok'", team.owner_id).map((t) => t.url));
  // The categories of the team's sport, by name, so the page can be narrowed by them as a coach's can.
  const names = new Map(all('SELECT id, name, color FROM tags WHERE owner_id=? AND sport_id=?', team.owner_id, team.sport_id).map((t) => [t.id, { name: t.name, color: t.color }]));
  return resourceList(team.owner_id)
    .filter((r) => want.has(r.key))
    .map((r) => ({ key: r.key, kind: r.kind, title: r.title, url: r.url, file_id: r.file_id, thumb: r.kind === 'link' && kept.has(r.url), tags: r.tag_ids.map((id) => names.get(id)).filter(Boolean) }));
}

export function mountFamily(app) {
  // Someone who only follows teams becomes a coach as well, and can then make a team of their own.
  // It is for accounts the system administrator has marked as paid.
  app.post('/api/family/start-coaching', (req, res) => {
    if (!req.user.paid) return res.status(402).json({ error: 'Coaching is not turned on for your account yet.' });
    run('UPDATE users SET follower=0 WHERE id=?', req.user.id);
    res.json({ ok: true });
  });
  // Someone who follows teams asks to coach. The system administrators are told, in their Messages and by email, and turn it on from there.
  app.post('/api/family/request-coaching', (req, res) => {
    const u = req.user;
    if (u.paid) return res.json({ ok: true, on: true });
    const last = get('SELECT coach_asked_at FROM users WHERE id=?', u.id)?.coach_asked_at || '';
    if (last && Date.now() - Date.parse(last) < 24 * 3600_000) return res.json({ ok: true, already: true });
    run('UPDATE users SET coach_asked_at=? WHERE id=?', nowIso(), u.id);
    const title = `${u.name} asked for a coach's account`;
    const body = `${u.name} (${u.email}) follows teams on Dime Coach and asked to start a team of their own. To let them, open their account in System admin and turn on a paid subscription for it.`;
    for (const admin of all("SELECT * FROM users WHERE status='active'").filter(isSystemAdmin)) {
      notify(admin.id, { kind: 'coach-ask', ref: `coach-ask-${u.id}`, title, body, link: '/system' });
      if (admin.email) sendMail({ to: admin.email, subject: title, text: `Hi ${String(admin.name || '').split(' ')[0] || 'there'},

${body}

Open System admin:

${publicBase(req)}/system`, automatic: true }).catch(() => {});
    }
    res.json({ ok: true });
  });
  app.get('/api/family/teams', (req, res) => {
    res.json(
      followedIds(req.user.id)
        .map((teamId) => follow(req.user.id, teamId))
        .filter(Boolean)
        .map((f) => ({ id: f.team.id, slug: slugOf(f.team), name: f.team.name, sport: sportOf(f.team), sport_label: sportShown(f.team), season: f.team.season || '', kind: f.kind, players: f.players.map((p) => p.name) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
  });
  const enter = (req, res) => {
    const f = PREVIEW.test(req.params.id) ? previewOf(req, req.params.id) : follow(req.user.id, req.params.id);
    // A preview is for looking: nothing done in it is kept.
    if (f?.preview && req.method !== 'GET') {
      res.status(403).json({ error: 'This is a preview. Nothing you do here is saved.' });
      return null;
    }
    if (!f) res.status(404).json({ error: 'You are not on this team’s list of parents, family and friends. Ask its coach to add you.' });
    return f;
  };
  /**
   * The game being scored for a team right now, if there is one: a scoresheet with plays on it,
   * not finished, and touched in the last three hours, so a game left open overnight is not "live".
   */
  const liveGame = (team) =>
    get(
      "SELECT s.*, p.title AS plan_title, p.game_json FROM scoresheets s JOIN plans p ON p.id=s.plan_id WHERE s.team_id=? AND s.scope='team' AND s.status='live' AND s.events_json<>'[]' AND s.updated_at >= datetime('now','-3 hours') ORDER BY s.updated_at DESC, s.id DESC LIMIT 1",
      team.id,
    ) || null;
  /** What a follower is told about the game itself: who it is against, the score, and where it has got to. */
  const liveBrief = (s) => {
    if (!s) return null;
    const game = parse(s.game_json, {});
    const state = parse(s.state_json, {});
    return { plan_id: s.plan_id, opponent: String(game.opponent || '').trim() || 'Opponent', home: game.side !== 'away', us: s.us, them: s.them, period: Math.max(1, Number(state.period) || 1), halves: !!state.halves };
  };
  app.get('/api/family/teams/:id', (req, res) => {
    const f = enter(req, res);
    if (!f) return;
    const { team, can, settings } = f;
    // In a preview the reader is nobody on the team's list.
    const me = f.preview ? 0 : req.user.id;
    res.json({
      ...(f.preview ? { preview: f.kind } : {}),
      team: { id: team.id, slug: f.preview || slugOf(team), name: team.name, sport: sportOf(team), sport_label: sportShown(team), season: team.season || '', logo: team.logo || '', organization: team.community_id ? get('SELECT name FROM communities WHERE id=?', team.community_id)?.name || '' : '', coaches: coachesOf(team) },
      me: { kind: f.kind, players: f.players.map((p) => p.name), ...(can.contact ? { contact: f.preview ? { name: 'Sample Parent', email: 'parent@example.com', phone: '' } : myContact(me, team.id) } : {}) },
      // What they have said about whether each of their players can come, by the schedule's name for the thing.
      availability: can.schedule && can.availability ? { players: f.players.map((p) => ({ id: p.id, name: p.name })), marks: all('SELECT player_id, key, status, note FROM availability WHERE team_id=? AND player_id IN (' + (f.players.map((p) => p.id).join(',') || 'NULL') + ')', team.id), away: awayOf(team.id, f.players, true) } : null,
      // How many videos from the Filmroom have been shared with this person.
      film: f.preview ? 0 : filmFor(me, team.id).length,
      // Live video: whether this person may watch or broadcast, and whether something is going out now.
      video: (() => {
        // A preview shows what their kind is given, with nothing set for one person alone.
        const mine = f.preview ? [{ can_watch: 1, can_broadcast: 0 }] : all('SELECT can_watch, can_broadcast FROM team_contacts WHERE team_id=? AND user_id=?', team.id, me);
        // Live video is open to their kind of follower, and has not been turned off for them alone.
        const watch = !!can.live && mine.some((c) => c.can_watch);
        // Broadcasting is open to their kind of follower, or was given to them alone.
        return { watch, broadcast: !!can.broadcast || mine.some((c) => c.can_broadcast), live: watch && liveNow(team.id) };
      })(),
      // A game being scored right now, for those who are told about games: the score and how far along it is.
      live_game: can.schedule && can.games && can.pbp ? liveBrief(liveGame(team)) : null,
      can,
      // The games it has finished, for its record of wins and losses, where they are told about games.
      record: can.schedule && can.games
        ? all("SELECT s.plan_id, s.us, s.them, p.title, p.date, p.game_json FROM scoresheets s JOIN plans p ON p.id=s.plan_id WHERE s.team_id=? AND s.scope='team' AND s.status='final' ORDER BY p.date, s.id", team.id).map((g) => ({
            plan_id: g.plan_id, date: g.date, opponent: String(parse(g.game_json, {}).opponent || ''), title: g.title, us: g.us, them: g.them,
          }))
        : [],
      schedule: can.schedule ? scheduleOf(team, can) : [],
      news: can.news ? postsOf(team.id, 'news', me, f.kind) : [],
      // The invitations this person asked for that a coach has not answered yet, and the players of theirs a new person can be tied to.
      invites: f.preview || f.kind === 'guest' ? [] : asksBy(team.id, me),
      my_players: f.players.map((p) => ({ id: p.id, name: p.name })),
      board: can.board ? postsOf(team.id, 'board', me) : [],
      // The names that can be written with "@" on the board.
      board_people: can.board ? boardNames(team) : [],
      // Shut to their kind, homework set for their own players by name still reaches them.
      homework: homeworkOf(team, f.players, !can.homework),
      plays: can.playbook ? sharedPlays(team, settings) : [],
      drills: can.drills ? sharedDrills(team, settings) : [],
      resources: can.resources ? sharedResources(team, settings) : [],
      // Videos their own players are tagged in, and only the ones a coach has switched on for the family.
      player_videos: f.preview ? [] : sharedPlayerVideos(team, f.players),
      // Names and numbers only: nothing about a player's family, none of the coach's notes, and not where each one plays.
      roster: can.roster ? all('SELECT name, number FROM players WHERE team_id=? AND active=1 ORDER BY name COLLATE NOCASE', team.id) : [],
    });
  });
  // The team's numbers, where the coaches have opened them: every game scored, play by play, for the
  // page to add up. A player is named only to those who may see the roster; to the rest each one is their number.
  app.get('/api/family/teams/:id/stats', (req, res) => {
    const f = enter(req, res);
    if (!f) return;
    if (!f.can.team_stats) return res.status(403).json({ error: 'The team’s stats are not open to you on this team.' });
    const players = all('SELECT id, name, number FROM players WHERE team_id=?', f.team.id).map((p) => ({ id: p.id, number: p.number || '', name: f.can.roster ? p.name : p.number ? `#${p.number}` : 'Player' }));
    res.json({ ...teamStatsOut(f.team), players });
  });
  // The game being scored right now, play by play, for followers who are told about games. A player is
  // named only to those who may see the roster; to the rest each one is their number.
  app.get('/api/family/teams/:id/live', (req, res) => {
    const f = enter(req, res);
    if (!f) return;
    if (!f.can.schedule || !f.can.games || !f.can.pbp) return res.status(403).json({ error: 'Games are not open to you on this team.' });
    const sheet = liveGame(f.team);
    if (!sheet) return res.json({ game: null, plays: [] });
    const players = new Map(all('SELECT id, name, number FROM players WHERE team_id=?', f.team.id).map((p) => [p.id, p]));
    const nameOf = (id) => {
      const p = players.get(id);
      if (!p) return 'A player';
      return f.can.roster ? p.name : p.number ? `#${p.number}` : 'A player';
    };
    const brief = liveBrief(sheet);
    const state = parse(sheet.state_json, {});
    res.json({ game: brief, plays: livePlays(parse(sheet.events_json, []), { nameOf, oppName: brief.opponent, oppPlayers: Array.isArray(state.opp_players) ? state.opp_players : [] }) });
  });
  // A guardian says whether one of their own players can make a practice or a game still to come. An empty status takes it back.
  app.put('/api/family/teams/:id/availability', (req, res) => {
    const f = enter(req, res);
    if (!f) return;
    if (!f.can.schedule || !f.can.availability) return res.status(403).json({ error: 'Saying who can come is not open to you on this team.' });
    const player = f.players.find((p) => p.id === Number(req.body.player_id));
    if (!player) return res.status(400).json({ error: 'Choose one of your own players.' });
    const key = String(req.body.key || '');
    const thing = /^p\d+$/.test(key)
      ? get("SELECT date FROM plans WHERE id=? AND team_id=? AND kind='practice' AND is_template=0", Number(key.slice(1)), f.team.id)
      : /^e\d+$/.test(key)
        ? get('SELECT date FROM events WHERE id=? AND team_id=?', Number(key.slice(1)), f.team.id)
        : null;
    if (!thing) return res.status(404).json({ error: 'That is not on the schedule any more.' });
    if (thing.date < isoDay(new Date())) return res.status(400).json({ error: 'That day has passed.' });
    const status = req.body.status === 'in' || req.body.status === 'out' ? req.body.status : '';
    if (!status) run('DELETE FROM availability WHERE team_id=? AND player_id=? AND key=?', f.team.id, player.id, key);
    else
      run(
        'INSERT INTO availability (team_id, player_id, key, status, note, user_id, at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(team_id, player_id, key) DO UPDATE SET status=excluded.status, note=excluded.note, user_id=excluded.user_id, at=excluded.at',
        f.team.id, player.id, key, status, str(req.body.note, 200).trim(), req.user.id, nowIso(),
      );
    res.json({ marks: all('SELECT player_id, key, status, note FROM availability WHERE team_id=? AND player_id IN (' + f.players.map((p) => p.id).join(',') + ')', f.team.id) });
  });
  // A guardian says their own player is away for some days, and takes it back.
  const awayOpen = (req, res) => {
    const f = enter(req, res);
    if (!f) return null;
    if (f.can.schedule && f.can.availability) return f;
    res.status(403).json({ error: 'Saying who can come is not open to you on this team.' });
    return null;
  };
  app.post('/api/family/teams/:id/away', (req, res) => {
    const f = awayOpen(req, res);
    if (!f) return;
    const problem = addAway(f.team.id, f.players, req.body, req.user.id);
    if (problem) return res.status(400).json({ error: problem });
    res.json({ away: awayOf(f.team.id, f.players, true) });
  });
  app.delete('/api/family/teams/:id/away/:awayId', (req, res) => {
    const f = awayOpen(req, res);
    if (!f) return;
    removeAway(f.team.id, f.players, req.params.awayId);
    res.json({ away: awayOf(f.team.id, f.players, true) });
  });
  // A guardian changes their own name and phone number. Their name on the coach's roster and on the organization's list follows, where the same email address is there.
  app.put('/api/family/teams/:id/contact', (req, res) => {
    const f = enter(req, res);
    if (!f) return;
    if (!f.can.contact) return res.status(403).json({ error: 'Changing your details is not open to you on this team. Ask the coach to change them.' });
    const name = str(req.body.name, 120).trim();
    const phone = str(req.body.phone, 40).trim();
    if (!name) return res.status(400).json({ error: 'Type your name.' });
    const mine = all('SELECT * FROM team_contacts WHERE team_id=? AND user_id=?', f.team.id, req.user.id);
    for (const c of mine) {
      run('UPDATE team_contacts SET name=?, phone=? WHERE id=?', name, phone, c.id);
      const email = String(c.email || '').toLowerCase();
      if (!email) continue;
      // The roster keeps no phone numbers for parents: the number stays on this list, where the guardian put it themselves.
      for (const p of f.players) run('UPDATE players SET parent_name=? WHERE id=? AND lower(parent_email)=?', name, p.id, email);
      if (f.team.community_id) {
        run('UPDATE org_signups SET parent_name=?, parent_phone=? WHERE community_id=? AND lower(parent_email)=?', name, phone, f.team.community_id, email);
        run('UPDATE org_signups SET parent2_name=?, parent2_phone=? WHERE community_id=? AND lower(parent2_email)=?', name, phone, f.team.community_id, email);
      }
    }
    res.json({ contact: myContact(req.user.id, f.team.id) });
  });
  // Anyone on the team's page can ask for someone to be invited. A coach of the team says yes or no.
  app.post('/api/family/teams/:id/invites', (req, res) => {
    const f = enter(req, res);
    if (!f) return;
    if (f.kind === 'guest') return res.status(403).json({ error: 'Inviting people is not open to you on this team.' });
    const problem = addAsk(f.team, req.user, f.players, req.body);
    if (problem) return res.status(400).json({ error: problem });
    res.json({ invites: asksBy(f.team.id, req.user.id) });
  });
  app.delete('/api/family/teams/:id/invites/:askId', (req, res) => {
    const f = enter(req, res);
    if (!f) return;
    cancelAsk(f.team.id, req.user.id, req.params.askId);
    res.json({ invites: asksBy(f.team.id, req.user.id) });
  });
  app.post('/api/family/teams/:id/board', (req, res) => {
    const f = enter(req, res);
    if (!f) return;
    if (!f.can.board) return res.status(403).json({ error: 'The message board is not open to you on this team.' });
    const problem = addPost(f.team, req.user, f.kind, 'board', req.body, publicBase(req));
    if (problem) return res.status(400).json({ error: problem });
    res.json(postsOf(f.team.id, 'board', req.user.id));
  });
  app.delete('/api/family/teams/:id/board/:postId', (req, res) => {
    const f = enter(req, res);
    if (!f) return;
    run("DELETE FROM team_posts WHERE id=? AND team_id=? AND user_id=? AND kind='board'", Number(req.params.postId), f.team.id, req.user.id);
    res.json(postsOf(f.team.id, 'board', req.user.id));
  });
  // The small preview picture kept for a link the coach shared.
  app.get('/api/family/teams/:id/thumb', (req, res) => {
    const f = enter(req, res);
    if (!f) return;
    const url = String(req.query.url ?? '');
    const shared = f.can.resources && sharedResources(f.team, f.settings).some((r) => r.kind === 'link' && r.url === url);
    const t = shared && get("SELECT data, mime FROM link_thumbs WHERE owner_id=? AND url=? AND state='ok'", f.team.owner_id, url);
    if (!t?.data) return res.status(404).end();
    res.set({ 'Content-Type': t.mime || 'image/jpeg', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=86400' }).send(Buffer.from(t.data));
  });
  // A picture sent with an announcement, for anyone the announcement is for: whoever wrote it, everyone it
  // was sent to, the team's coaches, and its followers of the kinds it went out to.
  app.get('/api/family/news/:postId/files/:fileId', (req, res) => {
    const p = get("SELECT * FROM team_posts WHERE id=? AND kind='news'", Number(req.params.postId));
    const fileId = Number(req.params.fileId);
    const team = p && postImages(p).includes(fileId) && newsTeamFor(p, req.user);
    const file = team && get("SELECT filename, mime, store FROM images WHERE id=? AND owner_id=? AND mime LIKE 'image/%'", fileId, team.owner_id);
    if (!file) return res.status(404).json({ error: 'Not found' });
    sendUpload(req, res, file, 'private, max-age=3600');
  });
  // Putting an emoji on an announcement, or taking your own off again. Anyone who may read it can. Nobody is notified.
  app.post('/api/family/news/:postId/react', (req, res) => {
    const p = get("SELECT * FROM team_posts WHERE id=? AND kind='news' AND status=''", Number(req.params.postId));
    if (!p || !newsTeamFor(p, req.user)) return res.status(404).json({ error: 'That announcement is no longer there.' });
    const emoji = str(req.body?.emoji, 24).trim();
    if (!EMOJI.test(emoji)) return res.status(400).json({ error: 'Pick an emoji.' });
    const mine = get('SELECT id FROM post_reactions WHERE post_id=? AND user_id=? AND emoji=?', p.id, req.user.id, emoji);
    if (mine) run('DELETE FROM post_reactions WHERE id=?', mine.id);
    else {
      const kinds = all('SELECT DISTINCT emoji FROM post_reactions WHERE post_id=?', p.id).map((r) => r.emoji);
      if (!kinds.includes(emoji) && kinds.length >= MAX_REACTION_KINDS) return res.status(400).json({ error: 'That has plenty of different emoji on it already. Pick one that is there.' });
      run('INSERT INTO post_reactions (post_id, user_id, emoji) VALUES (?,?,?)', p.id, req.user.id, emoji);
    }
    res.json({ reactions: postReactions(p.id, req.user.id) });
  });
  // A picture or video the coach shared with the team's followers. Files are private otherwise.
  app.get('/api/family/teams/:id/files/:fileId', (req, res) => {
    const f = enter(req, res);
    if (!f) return;
    const fileId = Number(req.params.fileId);
    const shared =
      (f.can.resources && sharedResources(f.team, f.settings).some((r) => r.file_id === fileId)) ||
      // Or a video one of their own players is tagged in, that a coach has let the family see.
      (!f.preview && sharedPlayerVideos(f.team, f.players).some((v) => v.file_id === fileId));
    const file = shared && get('SELECT filename, mime, store FROM images WHERE id=? AND owner_id=?', fileId, f.team.owner_id);
    if (!file) return res.status(404).json({ error: 'Not found' });
    // From the disk or from the bucket, wherever it is kept: the check above is what lets them have it.
    sendUpload(req, res, file, 'private, max-age=3600');
  });
}

// --- For the coaches --------------------------------------------------------------
export function mountFamilyCoach(app) {
  const enter = (req, res) => {
    const team = get('SELECT * FROM teams WHERE id=? AND owner_id=?', Number(req.params.id), req.ownerId);
    if (!team) res.status(404).json({ error: 'Not found' });
    return team;
  };
  const out = (req, team0) => {
    const team = get('SELECT * FROM teams WHERE id=?', team0.id);
    const s = settingsOf(team);
    const plays = all('SELECT id, name, category FROM plays WHERE owner_id=? AND sport_id=? ORDER BY name COLLATE NOCASE, id', team.owner_id, team.play_sport_id || team.sport_id);
    // What can be shared with this team's followers: its own resources, the ones that are every team's, and anything already shared.
    const resources = resourceList(team.owner_id).filter((r) => forTeam(r, team.id) || s.resources.includes(r.key)).map((r) => ({ key: r.key, kind: r.kind, title: r.title, url: r.url }));
    const drills = all('SELECT id, name FROM drills WHERE owner_id=? AND sport_id=? ORDER BY name COLLATE NOCASE, id', team.owner_id, team.sport_id);
    return {
      access: s.access,
      // Only what still exists counts as shared.
      plays: s.plays.filter((id) => plays.some((p) => p.id === id)),
      drills: s.drills.filter((id) => drills.some((d) => d.id === id)),
      all_drills: drills,
      resources: s.resources.filter((k) => resources.some((r) => r.key === k)),
      all_plays: plays,
      all_resources: resources,
      // How many people of each kind have made an account, and so can open the team's page.
      joined: Object.fromEntries(FAMILY_KINDS.map((k) => [k, get('SELECT COUNT(*) AS n FROM team_contacts WHERE team_id=? AND kind=? AND user_id IS NOT NULL', team.id, k).n])),
      news: postsOf(team.id, 'news', req.user.id),
      board: postsOf(team.id, 'board', req.user.id),
      board_people: boardNames(team),
    };
  };
  app.get('/api/teams/:id/family', (req, res) => {
    const team = enter(req, res);
    if (team) res.json(out(req, team));
  });
  // What guardians have said about who can come to what is still ahead, for the team's coaches.
  app.get('/api/teams/:id/availability', (req, res) => {
    const team = enter(req, res);
    if (!team) return;
    const players = new Map(all('SELECT id, name FROM players WHERE team_id=? AND active=1', team.id).map((p) => [p.id, p.name]));
    const kids = kidsOf(req.user, team.id);
    res.json({
      // Everyone's days away, and the coach's own children, whose days the coach can write down here.
      away: awayOf(team.id, kids),
      kids,
      players: players.size,
      marks: all('SELECT a.player_id, a.key, a.status, a.note, a.at, u.name AS by FROM availability a LEFT JOIN users u ON u.id=a.user_id WHERE a.team_id=? ORDER BY a.at', team.id)
        .filter((m) => players.has(m.player_id))
        .map((m) => ({ key: m.key, player_id: m.player_id, player: players.get(m.player_id), status: m.status, note: m.note, by: m.by || '', at: m.at })),
    });
  });
  // A coach with a child on the team says the child is away, as any parent does.
  app.post('/api/teams/:id/away', (req, res) => {
    const team = enter(req, res);
    if (!team) return;
    const kids = kidsOf(req.user, team.id);
    if (!kids.length) return res.status(403).json({ error: 'You are not on this team’s list as the parent of a player.' });
    const problem = addAway(team.id, kids, req.body, req.user.id);
    if (problem) return res.status(400).json({ error: problem });
    res.json({ away: awayOf(team.id, kids) });
  });
  app.delete('/api/teams/:id/away/:awayId', (req, res) => {
    const team = enter(req, res);
    if (!team) return;
    const kids = kidsOf(req.user, team.id);
    removeAway(team.id, kids, req.params.awayId);
    res.json({ away: awayOf(team.id, kids) });
  });
  app.put('/api/teams/:id/family', (req, res) => {
    const team = enter(req, res);
    if (!team) return;
    const s = settingsOf(team);
    const b = req.body || {};
    if (b.access && typeof b.access === 'object')
      for (const k of FAMILY_KINDS) for (const sec of FAMILY_SECTIONS) if (typeof b.access[k]?.[sec] === 'boolean') s.access[k][sec] = b.access[k][sec];
    if (Array.isArray(b.plays)) s.plays = [...new Set(b.plays.map(Number))].filter((id) => get('SELECT 1 AS ok FROM plays WHERE id=? AND owner_id=?', id, team.owner_id)).slice(0, 500);
    if (Array.isArray(b.drills)) s.drills = [...new Set(b.drills.map(Number))].filter((id) => get('SELECT 1 AS ok FROM drills WHERE id=? AND owner_id=?', id, team.owner_id)).slice(0, 500);
    if (Array.isArray(b.resources)) s.resources = [...new Set(b.resources.map((k) => str(k, 2100)))].slice(0, 500);
    run('UPDATE teams SET family_json=? WHERE id=?', JSON.stringify(s), team.id);
    res.json(out(req, team));
  });
  app.post('/api/teams/:id/family/posts', (req, res) => {
    const team = enter(req, res);
    if (!team) return;
    if (req.body.kind !== 'news') return res.status(400).json({ error: 'The message board is gone. Talk in the team’s chat.' });
    const problem = addPost(team, req.user, 'coach', 'news', req.body, publicBase(req));
    if (problem) return res.status(400).json({ error: problem });
    res.json(out(req, team));
  });
  // Scheduled announcements go out when their time comes, looked for twice a minute.
  setTimeout(sendDue, 5_000).unref();
  setInterval(sendDue, 30_000).unref();
  // A coach changes an announcement, and may have everyone told again.
  app.put('/api/teams/:id/family/posts/:postId', (req, res) => {
    const team = enter(req, res);
    if (!team) return;
    const problem = editPost(team, req.user, req.params.postId, req.body || {});
    if (problem) return res.status(400).json({ error: problem });
    res.json(out(req, team));
  });
  // A coach can take down anything on the team's page.
  app.delete('/api/teams/:id/family/posts/:postId', (req, res) => {
    const team = enter(req, res);
    if (!team) return;
    removePost(team.id, req.params.postId);
    res.json(out(req, team));
  });
}
