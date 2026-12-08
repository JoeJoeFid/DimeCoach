// The Filmroom: a team's saved game video, the clips its coaches cut from it, and the videos
// they put together out of clips.
//
// Nothing here makes video. A clip is two marks on a saved game video, with a title and notes.
// A video put together in the Filmroom (a "reel") is a list of clips and whole game videos, in
// an order, each with a choice of whether its notes show over the picture. Playing one plays
// the same pieces of game video that were always there, so a clip or a reel costs no room.
//
// A mark is a piece of the video and how far into that piece, in seconds: the pieces are a few
// seconds each but not all the same length, so "one minute in" would not find the same moment
// twice. Everything here is for the team's coaches, as saved video is.
import crypto from 'node:crypto';
import { all, db, get, run } from './db.js';
import { setSharedPieces, streamOut, videoRole } from './streams.js';
import { FAMILY_INVITE_DAYS } from './contacts.js';
import { publicBase } from './invites.js';
import { mailerStatus, sendMail } from './mailer.js';
import { notify } from './notices.js';
import { FAMILY_KINDS, settingsOf, slugOf } from './family.js';
import { isSystemAdmin } from './auth.js';
import { FILM_LINK_DAYS, dropFilmLink, filmLinksOf, makeFilmLink } from './filmLinks.js';

db.exec(`
CREATE TABLE IF NOT EXISTS film_clips (
  id INTEGER PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  stream_id INTEGER NOT NULL REFERENCES streams(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  start_n INTEGER NOT NULL, start_off REAL NOT NULL DEFAULT 0,
  end_n INTEGER NOT NULL, end_off REAL NOT NULL DEFAULT 0,
  seconds REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_film_clips_team ON film_clips(team_id);
CREATE TABLE IF NOT EXISTS film_reels (
  id INTEGER PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
-- What a reel is made of, in order: a clip, or a whole game video.
CREATE TABLE IF NOT EXISTS film_reel_items (
  id INTEGER PRIMARY KEY,
  reel_id INTEGER NOT NULL REFERENCES film_reels(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  clip_id INTEGER REFERENCES film_clips(id) ON DELETE CASCADE,
  stream_id INTEGER REFERENCES streams(id) ON DELETE CASCADE,
  show_notes INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_film_reel_items ON film_reel_items(reel_id, position);
`);

// Sharing: a game video, a clip or a reel shown to one person on the team's list. Someone who is
// not on it yet is put on it as a guest, who has an account like a parent's but is shown nothing
// of the team except what was shared with them. What a share is of is not tied down in the table,
// so one whose video has since been deleted is simply left out, and cleared away when next seen.
db.exec(`
CREATE TABLE IF NOT EXISTS film_shares (
  id INTEGER PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                             -- 'video' (a whole game video) | 'clip' | 'reel'
  ref_id INTEGER NOT NULL,
  contact_id INTEGER NOT NULL REFERENCES team_contacts(id) ON DELETE CASCADE,
  shared_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  watched_at TEXT,
  UNIQUE (kind, ref_id, contact_id)
);
CREATE INDEX IF NOT EXISTS idx_film_shares_team ON film_shares(team_id);
CREATE INDEX IF NOT EXISTS idx_film_shares_contact ON film_shares(contact_id);
-- Put on the team's page: shown to every kind of follower the Filmroom is open to ("Who sees what").
CREATE TABLE IF NOT EXISTS film_team_shares (
  id INTEGER PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  ref_id INTEGER NOT NULL,
  shared_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  UNIQUE (team_id, kind, ref_id)
);
`);
const SHARE_KINDS = ['video', 'clip', 'reel'];
const MAX_SHARE_PEOPLE = 25;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const savedVideo = (id, teamId) => get("SELECT * FROM streams WHERE id=? AND team_id=? AND status='ended' AND saved=1", Number(id), teamId) || null;

// A pause between one part of a reel and the next: how many seconds (none when 0), and whether the screen shown meanwhile says what is coming.
for (const column of ['pause_seconds', 'pause_notes']) if (!all('PRAGMA table_info(film_reels)').some((c) => c.name === column)) db.exec(`ALTER TABLE film_reels ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);

const MAX_ITEMS = 200;
const MAX_PAUSE_SECONDS = 60;
const str = (v, max) => String(v ?? '').slice(0, max);
const nowIso = () => new Date().toISOString();
const whole = (v) => (Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : null);
const part = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v) * 1000) / 1000 : 0);
/** A team's saved game videos, newest first. */
const videosOf = (teamId) => all("SELECT * FROM streams WHERE team_id=? AND status='ended' AND saved=1 ORDER BY id DESC", teamId);
/**
 * Says which players a clip shows. It is the same tag made from a player's own page (player_videos, in profiles.js), so a
 * clip tagged here shows on that player's page, and one tagged there shows here. Only players of the clip's team count.
 */
function tagClip(teamId, clipId, userId, ids) {
  if (!Array.isArray(ids)) return;
  const roster = new Set(all('SELECT id FROM players WHERE team_id=?', teamId).map((p) => p.id));
  const want = new Set(ids.map(Number).filter((n) => roster.has(n)));
  for (const row of all("SELECT id, player_id FROM player_videos WHERE team_id=? AND kind='clip' AND ref=?", teamId, String(clipId))) if (!want.has(row.player_id)) run('DELETE FROM player_videos WHERE id=?', row.id);
  for (const pid of want) run("INSERT OR IGNORE INTO player_videos (team_id, player_id, user_id, kind, ref, created_at) VALUES (?,?,?,'clip',?,?)", teamId, pid, userId, String(clipId), nowIso());
}
const clipOut = (c) => ({
  id: c.id, stream_id: c.stream_id, title: c.title, notes: c.notes,
  player_ids: all("SELECT player_id FROM player_videos WHERE team_id=? AND kind='clip' AND ref=? ORDER BY player_id", c.team_id, String(c.id)).map((r) => r.player_id),
  start: { n: c.start_n, off: c.start_off }, end: { n: c.end_n, off: c.end_off }, seconds: c.seconds,
  created_at: c.created_at, by: get('SELECT name FROM users WHERE id=?', c.user_id)?.name || '',
});
const reelOut = (r) => ({
  id: r.id, title: r.title, notes: r.notes, pause_seconds: r.pause_seconds || 0, pause_notes: !!r.pause_notes, created_at: r.created_at, updated_at: r.updated_at, by: get('SELECT name FROM users WHERE id=?', r.user_id)?.name || '',
  items: all('SELECT clip_id, stream_id, show_notes FROM film_reel_items WHERE reel_id=? ORDER BY position, id', r.id).map((i) => ({ clip_id: i.clip_id, stream_id: i.stream_id, show_notes: !!i.show_notes })),
});
/**
 * What a share is of, ready to be played: its title and notes, and the parts it plays in order,
 * each a game video and where in it to start and stop. Null when it has been deleted since.
 */
function sharedThing(share) {
  const part = (clip, show) => {
    const s = savedVideo(clip.stream_id, share.team_id);
    return s && { stream: streamOut(s), start: { n: clip.start_n, off: clip.start_off }, end: { n: clip.end_n, off: clip.end_off }, title: clip.title, notes: clip.notes, seconds: clip.seconds, show };
  };
  const whole = (s, show) => ({ stream: streamOut(s), title: s.title || 'Game video', notes: '', seconds: s.seconds, show });
  if (share.kind === 'video') {
    const s = savedVideo(share.ref_id, share.team_id);
    return s && { title: s.title || 'Game video', notes: '', pause_seconds: 0, pause_notes: false, parts: [whole(s, false)] };
  }
  if (share.kind === 'clip') {
    const c = get('SELECT * FROM film_clips WHERE id=? AND team_id=?', share.ref_id, share.team_id);
    const p = c && part(c, false);
    return p ? { title: c.title, notes: c.notes, pause_seconds: 0, pause_notes: false, parts: [p] } : null;
  }
  const r = get('SELECT * FROM film_reels WHERE id=? AND team_id=?', share.ref_id, share.team_id);
  if (!r) return null;
  const parts = all('SELECT clip_id, stream_id, show_notes FROM film_reel_items WHERE reel_id=? ORDER BY position, id', r.id)
    .map((i) => {
      const c = i.clip_id ? get('SELECT * FROM film_clips WHERE id=? AND team_id=?', i.clip_id, share.team_id) : null;
      const s = !c && i.stream_id ? savedVideo(i.stream_id, share.team_id) : null;
      return c ? part(c, !!i.show_notes) : s ? whole(s, !!i.show_notes) : null;
    })
    .filter(Boolean);
  return parts.length ? { title: r.title, notes: r.notes, pause_seconds: r.pause_seconds || 0, pause_notes: !!r.pause_notes, parts } : null;
}
/** A team's shares that are still of something, each with who it is with. The rest are cleared away. */
function sharesOf(teamId) {
  const out = [];
  for (const f of all('SELECT f.*, c.name, c.email, c.kind AS as_kind, c.user_id FROM film_shares f JOIN team_contacts c ON c.id=f.contact_id WHERE f.team_id=? ORDER BY f.id', teamId)) {
    const there = f.kind === 'video' ? savedVideo(f.ref_id, teamId) : get(`SELECT id FROM ${f.kind === 'clip' ? 'film_clips' : 'film_reels'} WHERE id=? AND team_id=?`, f.ref_id, teamId);
    if (!there) run('DELETE FROM film_shares WHERE id=?', f.id);
    // The name is enough to know them by. Addresses stay on the team's own list of people.
    else out.push({ id: f.id, kind: f.kind, ref_id: f.ref_id, contact_id: f.contact_id, name: f.name || f.email, guest: f.as_kind === 'guest', joined: !!f.user_id, created_at: f.created_at, watched_at: f.watched_at || null });
  }
  return out;
}
/** Whether something is still in the Filmroom. */
const stillThere = (teamId, kind, refId) => !!(kind === 'video' ? savedVideo(refId, teamId) : get(`SELECT id FROM ${kind === 'clip' ? 'film_clips' : 'film_reels'} WHERE id=? AND team_id=?`, refId, teamId));
/** What a team has put on its page for its followers, newest first. What has since been deleted is cleared away. */
function teamSharesOf(teamId) {
  const out = [];
  for (const f of all('SELECT * FROM film_team_shares WHERE team_id=? ORDER BY id DESC', teamId)) {
    if (stillThere(teamId, f.kind, f.ref_id)) out.push(f);
    else run('DELETE FROM film_team_shares WHERE id=?', f.id);
  }
  return out;
}
/** Whether the Filmroom on a team's page is open to this person: they follow the team, as a kind the coaches opened it to. */
function seesTeamFilm(userId, teamId) {
  const team = get('SELECT * FROM teams WHERE id=?', Number(teamId));
  if (!team) return false;
  const access = settingsOf(team).access;
  return all('SELECT kind FROM team_contacts WHERE user_id=? AND team_id=?', userId, team.id).some((c) => FAMILY_KINDS.includes(c.kind) && access[c.kind]?.film);
}
/** The shares one person has from a team, newest first. */
const sharesFor = (userId, teamId) => all('SELECT f.* FROM film_shares f JOIN team_contacts c ON c.id=f.contact_id WHERE c.user_id=? AND f.team_id=? ORDER BY f.id DESC', userId, teamId);
// Someone a video was shared with may fetch it: all of a game video shared whole, or put whole into a reel, and otherwise only the pieces their clips run over.
setSharedPieces((userId, stream) => {
  const ranges = [];
  // What was shared with them by name, and what is on the team's page when that is open to them.
  for (const f of [...sharesFor(userId, stream.team_id), ...(seesTeamFilm(userId, stream.team_id) ? teamSharesOf(stream.team_id) : [])]) {
    for (const p of sharedThing(f)?.parts ?? []) {
      if (p.stream.id !== stream.id) continue;
      if (!p.end) return 'all';
      ranges.push([p.start.n, p.end.n]);
    }
  }
  return ranges.length ? ranges : null;
});

/**
 * What one person is shown from a team's Filmroom, ready to play: what was shared with them by
 * name, and what is on the team's page when the Filmroom is open to their kind of follower.
 */
export function filmFor(userId, teamId) {
  const out = [];
  for (const f of sharesFor(userId, teamId)) {
    const thing = sharedThing(f);
    if (thing) out.push({ id: f.id, kind: f.kind, ref_id: f.ref_id, ...thing, by: get('SELECT name FROM users WHERE id=?', f.shared_by)?.name || 'A coach', at: f.created_at, watched: !!f.watched_at });
  }
  // What is on the team's page, left out where it was also shared with them by name.
  // These are numbered below zero, so they are never taken for a share made to one person.
  if (seesTeamFilm(userId, teamId))
    for (const f of teamSharesOf(Number(teamId))) {
      if (out.some((o) => o.kind === f.kind && o.ref_id === f.ref_id)) continue;
      const thing = sharedThing(f);
      if (thing) out.push({ id: -f.id, kind: f.kind, ...thing, by: get('SELECT name FROM users WHERE id=?', f.shared_by)?.name || 'A coach', at: f.created_at, watched: true, team: true });
    }
  return out.map(({ ref_id, ...rest }) => rest);
}

/** Everything in a team's Filmroom. */
const filmOf = (teamId) => ({
  videos: videosOf(teamId).map(streamOut),
  clips: all('SELECT * FROM film_clips WHERE team_id=? ORDER BY id DESC', teamId).map(clipOut),
  reels: all('SELECT * FROM film_reels WHERE team_id=? ORDER BY updated_at DESC, id DESC', teamId).map(reelOut),
  shares: sharesOf(teamId),
  // What is on the team's page, for every follower the Filmroom is open to.
  team_shares: teamSharesOf(teamId).map((f) => ({ kind: f.kind, ref_id: f.ref_id })),
});

export function mountFilm(app) {
  /** The team, when the person asking coaches it. Answers "not found" otherwise, as for anything of a team they have nothing to do with. */
  const coached = (req, res, teamId) => {
    const role = videoRole(req.user, teamId);
    if (!role?.coach) {
      res.status(404).json({ error: 'Not found' });
      return null;
    }
    return role.team;
  };
  app.get('/api/film', (req, res) => {
    const team = coached(req, res, req.query.team_id);
    if (team) res.json(filmOf(team.id));
  });
  // Everything that goes when a game video is deleted, so it can be spelled out before anyone agrees to it.
  app.get('/api/film/fallout', (req, res) => {
    const s = get('SELECT id, team_id FROM streams WHERE id=?', Number(req.query.stream_id));
    const team = coached(req, res, s?.team_id);
    if (!team) return;
    const clips = all('SELECT id, title FROM film_clips WHERE stream_id=? ORDER BY id', s.id);
    const ids = clips.map((c) => c.id);
    const marks = ids.map(() => '?').join(',') || 'NULL';
    // A share, a link or a spot on the team's page is of the video itself or of one of its clips.
    const ofIt = `((kind='video' AND ref_id=?) OR (kind='clip' AND ref_id IN (${marks})))`;
    const cuts = all(
      `SELECT r.id, r.title, COUNT(*) AS parts, SUM(CASE WHEN i.stream_id=? OR i.clip_id IN (${marks}) THEN 1 ELSE 0 END) AS gone
       FROM film_reels r JOIN film_reel_items i ON i.reel_id=r.id WHERE r.team_id=? GROUP BY r.id HAVING gone>0 ORDER BY r.title COLLATE NOCASE`,
      s.id, ...ids, team.id,
    );
    res.json({
      clips: clips.map((c) => ({ id: c.id, title: c.title || 'Clip' })),
      cuts: cuts.map((r) => ({ id: r.id, title: r.title || 'Cut', emptied: r.gone >= r.parts })),
      players: all(`SELECT DISTINCT p.name FROM player_videos v JOIN players p ON p.id=v.player_id WHERE v.team_id=? AND v.kind='clip' AND v.ref IN (${marks}) ORDER BY p.name COLLATE NOCASE`, team.id, ...ids.map(String)).map((p) => p.name),
      people: get(`SELECT COUNT(DISTINCT contact_id) AS n FROM film_shares WHERE team_id=? AND ${ofIt}`, team.id, s.id, ...ids).n,
      team_page: get(`SELECT COUNT(*) AS n FROM film_team_shares WHERE team_id=? AND ${ofIt}`, team.id, s.id, ...ids).n,
      links: get(`SELECT COUNT(*) AS n FROM film_links WHERE team_id=? AND expires_at>? AND ${ofIt}`, team.id, nowIso(), s.id, ...ids).n,
    });
  });

  // --- Sharing ---
  /** Whether the person asking is kept from seeing the team's list of parents, family and friends. */
  const listHidden = (req, team) => !!req.staff && req.staff.teamId === team.id && !req.staff.perms?.contacts;
  // The people a video can be shared with: everyone on the team's list who has an email address.
  app.get('/api/film/people', (req, res) => {
    const team = coached(req, res, req.query.team_id);
    if (!team) return;
    if (listHidden(req, team)) return res.json({ hidden: true, mail: mailerStatus().configured, people: [] });
    res.json({
      hidden: false,
      mail: mailerStatus().configured,
      people: all("SELECT id, name, email, kind, user_id FROM team_contacts WHERE team_id=? AND email<>'' ORDER BY name COLLATE NOCASE, id", team.id).map((c) => ({ id: c.id, name: c.name || c.email, email: c.email, kind: c.kind, joined: !!c.user_id })),
    });
  });
  /** Tells one person a video was shared with them: a message here when they have an account, and an email with the way in. */
  async function tell(req, team, contact, share, title, note) {
    const path = `/portal/${slugOf(team)}?tab=film&share=${share}`;
    if (contact.user_id) notify(contact.user_id, { kind: 'film', ref: String(share), title: `${req.user.name} shared a video with you`, body: `${title}, from ${team.name}.`, link: path });
    if (!contact.email) return { ok: !!contact.user_id, error: 'They have no email address.' };
    if (!mailerStatus().configured) return { ok: !!contact.user_id, error: 'Email is not set up on this site.' };
    // Someone without an account gets a link to make one, which also shows the address is theirs. It takes the place of any link sent before.
    const token = contact.user_id ? '' : crypto.randomBytes(32).toString('base64url');
    if (token) run('UPDATE team_contacts SET token_hash=?, token_expires=?, invited_at=?, invited_by=? WHERE id=?', sha256(token), new Date(Date.now() + FAMILY_INVITE_DAYS * 86400_000).toISOString(), nowIso(), req.user.id, contact.id);
    const base = publicBase(req);
    return sendMail({
      to: contact.email,
      subject: `${req.user.name} shared a video with you: ${title}`,
      text:
        `Hi${contact.name ? ` ${contact.name}` : ''},\n\n` +
        `${req.user.name} shared a video with you from ${team.name} on Dime Coach: "${title}".\n\n` +
        (note ? `${req.user.name} wrote:\n${note}\n\n` : '') +
        (token
          ? `Dime Coach is where the coaches of ${team.name} keep their game video. The video is for you alone, so it needs an account: choose a name and a password and it opens.\n\n${base}/join?token=${token}\n\nThe link works for ${FAMILY_INVITE_DAYS} days, and only for this address.\n\n`
          : `Sign in to Dime Coach with this address to watch it:\n\n${base}${path}\n\n`) +
        `If this was not meant for you, write to ${req.user.name} at ${req.user.email}.`,
      ...(token ? { secret: token } : {}),
    });
  }
  // Puts one thing on the team's page, or takes it off. Who sees it there is set under "Who sees what".
  app.put('/api/film/team-share', (req, res) => {
    const team = coached(req, res, req.body.team_id);
    if (!team) return;
    const kind = SHARE_KINDS.includes(req.body.kind) ? req.body.kind : '';
    const ref = Number(req.body.ref_id);
    if (!kind || !stillThere(team.id, kind, ref)) return res.status(404).json({ error: 'That video is no longer in the Filmroom.' });
    if (req.body.shared) run('INSERT OR IGNORE INTO film_team_shares (team_id, kind, ref_id, shared_by, created_at) VALUES (?,?,?,?,?)', team.id, kind, ref, req.user.id, nowIso());
    else run('DELETE FROM film_team_shares WHERE team_id=? AND kind=? AND ref_id=?', team.id, kind, ref);
    res.json(filmOf(team.id));
  });
  // Shares one thing with people: ones already on the team's list, and new ones by email, who join it as guests.
  app.post('/api/film/shares', async (req, res) => {
    const team = coached(req, res, req.body.team_id);
    if (!team) return;
    const kind = SHARE_KINDS.includes(req.body.kind) ? req.body.kind : '';
    const thing = kind && sharedThing({ team_id: team.id, kind, ref_id: Number(req.body.ref_id) });
    if (!thing) return res.status(404).json({ error: 'That video is no longer in the Filmroom.' });
    const contacts = [];
    for (const id of Array.isArray(req.body.contact_ids) ? req.body.contact_ids : []) {
      const c = get('SELECT * FROM team_contacts WHERE id=? AND team_id=?', Number(id), team.id);
      if (c) contacts.push(c);
    }
    for (const p of Array.isArray(req.body.people) ? req.body.people : []) {
      const email = str(p?.email, 200).trim().toLowerCase();
      if (!EMAIL.test(email)) return res.status(400).json({ error: `"${str(p?.email, 60)}" does not look like an email address.` });
      // Someone already on the team's list is shared with as who they are. Anyone else joins it as a guest, who is shown nothing but this.
      let c = get('SELECT * FROM team_contacts WHERE team_id=? AND lower(email)=?', team.id, email);
      if (!c) {
        const account = get("SELECT id FROM users WHERE lower(email)=? AND status='active'", email);
        const id = run("INSERT INTO team_contacts (team_id, name, email, kind, player_ids_json, user_id, can_watch, can_broadcast) VALUES (?,?,?,'guest','[]',?,0,0)", team.id, str(p?.name, 120).trim(), email, account?.id ?? null).lastInsertRowid;
        c = get('SELECT * FROM team_contacts WHERE id=?', id);
      }
      contacts.push(c);
    }
    const people = [...new Map(contacts.map((c) => [c.id, c])).values()];
    if (people.length === 0) return res.status(400).json({ error: 'Choose someone to share it with.' });
    if (people.length > MAX_SHARE_PEOPLE) return res.status(400).json({ error: `Share with up to ${MAX_SHARE_PEOPLE} people at a time.` });
    const note = str(req.body.note, 1000).trim();
    const untold = [];
    for (const c of people) {
      const made = run('INSERT OR IGNORE INTO film_shares (team_id, kind, ref_id, contact_id, shared_by, created_at) VALUES (?,?,?,?,?,?)', team.id, kind, Number(req.body.ref_id), c.id, req.user.id, nowIso());
      // Shared with them already: nothing more to say.
      if (!made.changes) continue;
      const r = await tell(req, team, c, Number(made.lastInsertRowid), thing.title, note);
      if (!r.ok) untold.push(`${c.name || c.email} (${r.error})`);
    }
    res.json({ ...filmOf(team.id), warning: untold.length ? `It was shared, but these people could not be told: ${untold.join('; ')}. They will see it the next time they open the team's page, if they have an account.` : '' });
  });
  app.delete('/api/film/shares/:id', (req, res) => {
    const f = get('SELECT * FROM film_shares WHERE id=?', Number(req.params.id));
    const team = coached(req, res, f?.team_id);
    if (!team) return;
    run('DELETE FROM film_shares WHERE id=?', f.id);
    res.json(filmOf(team.id));
  });
  // --- Links that can be passed around (filmLinks.js): the system administrator's alone, since anyone holding one can make an account ---
  const linkTeam = (req, res, teamId) => {
    if (!isSystemAdmin(req.user)) return void res.status(403).json({ error: 'Only the system administrator can make links to video.' });
    return coached(req, res, teamId);
  };
  app.get('/api/film/links', (req, res) => {
    const team = linkTeam(req, res, req.query.team_id);
    if (team) res.json(filmLinksOf(team.id));
  });
  app.post('/api/film/links', (req, res) => {
    const team = linkTeam(req, res, req.body.team_id);
    if (!team) return;
    const kind = SHARE_KINDS.includes(req.body.kind) ? req.body.kind : '';
    if (!kind || !sharedThing({ team_id: team.id, kind, ref_id: Number(req.body.ref_id) })) return res.status(404).json({ error: 'That video is no longer in the Filmroom.' });
    const made = makeFilmLink(team.id, kind, Number(req.body.ref_id), req.user.id);
    // The address is given this once: only a hash of its code is kept.
    res.json({ id: made.id, url: `${publicBase(req)}/watch/${made.token}`, days: FILM_LINK_DAYS, links: filmLinksOf(team.id) });
  });
  app.delete('/api/film/links/:id', (req, res) => {
    const team = linkTeam(req, res, req.query.team_id);
    if (!team) return;
    dropFilmLink(req.params.id, team.id);
    res.json(filmLinksOf(team.id));
  });

  // What has been shared with the person asking, from one team, ready to play. Under /family so an account that only follows teams can ask.
  app.get('/api/family/film', (req, res) => res.json(filmFor(req.user.id, Number(req.query.team_id))));
  app.post('/api/family/film/:id/watched', (req, res) => {
    run('UPDATE film_shares SET watched_at=? WHERE id=? AND watched_at IS NULL AND contact_id IN (SELECT id FROM team_contacts WHERE user_id=?)', nowIso(), Number(req.params.id), req.user.id);
    res.json({ ok: true });
  });

  // --- Clips ---
  app.post('/api/film/clips', (req, res) => {
    const s = get("SELECT * FROM streams WHERE id=? AND status='ended' AND saved=1", Number(req.body.stream_id));
    const team = coached(req, res, s?.team_id);
    if (!team) return;
    const [sn, en] = [whole(req.body.start?.n), whole(req.body.end?.n)];
    const [so, eo] = [part(req.body.start?.off), part(req.body.end?.off)];
    // The end has to come after the start, and both have to be in the video.
    if (sn === null || en === null || en >= s.segments || en < sn || (en === sn && eo <= so)) return res.status(400).json({ error: 'A clip ends after it starts, inside the video.' });
    const title = str(req.body.title, 120).trim();
    if (!title) return res.status(400).json({ error: 'Give the clip a title.' });
    const made = run(
      'INSERT INTO film_clips (team_id, stream_id, user_id, title, notes, start_n, start_off, end_n, end_off, seconds, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      team.id, s.id, req.user.id, title, str(req.body.notes, 2000).trim(), sn, so, en, eo, Math.max(0, Math.min(part(req.body.seconds), s.seconds + 60)), nowIso(),
    );
    tagClip(team.id, Number(made.lastInsertRowid), req.user.id, req.body.player_ids);
    res.json(filmOf(team.id));
  });
  const clipOf = (req, res) => {
    const c = get('SELECT * FROM film_clips WHERE id=?', Number(req.params.id));
    return coached(req, res, c?.team_id) ? c : null;
  };
  app.put('/api/film/clips/:id', (req, res) => {
    const c = clipOf(req, res);
    if (!c) return;
    const title = str(req.body.title, 120).trim();
    if (!title) return res.status(400).json({ error: 'Give the clip a title.' });
    run('UPDATE film_clips SET title=?, notes=? WHERE id=?', title, str(req.body.notes, 2000).trim(), c.id);
    // Left as they are when a save does not say.
    tagClip(c.team_id, c.id, req.user.id, req.body.player_ids);
    res.json(filmOf(c.team_id));
  });
  app.delete('/api/film/clips/:id', (req, res) => {
    const c = clipOf(req, res);
    if (!c) return;
    run('DELETE FROM film_clips WHERE id=?', c.id);
    run("DELETE FROM player_videos WHERE team_id=? AND kind='clip' AND ref=?", c.team_id, String(c.id));
    res.json(filmOf(c.team_id));
  });

  // --- Videos put together from clips and game videos ---
  /** What a reel is to be made of, checked: each thing has to be this team's own. */
  const itemsFrom = (teamId, list) => {
    const out = [];
    for (const i of Array.isArray(list) ? list.slice(0, MAX_ITEMS) : []) {
      const clip = i?.clip_id ? get('SELECT id FROM film_clips WHERE id=? AND team_id=?', Number(i.clip_id), teamId) : null;
      const video = !clip && i?.stream_id ? get("SELECT id FROM streams WHERE id=? AND team_id=? AND status='ended' AND saved=1", Number(i.stream_id), teamId) : null;
      if (clip || video) out.push({ clip_id: clip?.id ?? null, stream_id: video?.id ?? null, show_notes: i.show_notes ? 1 : 0 });
    }
    return out;
  };
  const putItems = (reelId, items) => {
    run('DELETE FROM film_reel_items WHERE reel_id=?', reelId);
    items.forEach((i, at) => run('INSERT INTO film_reel_items (reel_id, position, clip_id, stream_id, show_notes) VALUES (?,?,?,?,?)', reelId, at, i.clip_id, i.stream_id, i.show_notes));
  };
  const reelFrom = (req, res, teamId) => {
    const title = str(req.body.title, 120).trim();
    const items = itemsFrom(teamId, req.body.items);
    if (!title) return void res.status(400).json({ error: 'Give the cut a title.' });
    if (items.length === 0) return void res.status(400).json({ error: 'Add at least one clip or game video.' });
    const pause = Math.max(0, Math.min(MAX_PAUSE_SECONDS, Math.round(Number(req.body.pause_seconds)) || 0));
    return { title, notes: str(req.body.notes, 2000).trim(), items, pause, pauseNotes: pause > 0 && req.body.pause_notes === true ? 1 : 0 };
  };
  app.post('/api/film/reels', (req, res) => {
    const team = coached(req, res, req.body.team_id);
    if (!team) return;
    const r = reelFrom(req, res, team.id);
    if (!r) return;
    const id = Number(run('INSERT INTO film_reels (team_id, user_id, title, notes, pause_seconds, pause_notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', team.id, req.user.id, r.title, r.notes, r.pause, r.pauseNotes, nowIso(), nowIso()).lastInsertRowid);
    putItems(id, r.items);
    res.json({ id, ...filmOf(team.id) });
  });
  const reelOf = (req, res) => {
    const r = get('SELECT * FROM film_reels WHERE id=?', Number(req.params.id));
    return coached(req, res, r?.team_id) ? r : null;
  };
  app.put('/api/film/reels/:id', (req, res) => {
    const was = reelOf(req, res);
    if (!was) return;
    const r = reelFrom(req, res, was.team_id);
    if (!r) return;
    run('UPDATE film_reels SET title=?, notes=?, pause_seconds=?, pause_notes=?, updated_at=? WHERE id=?', r.title, r.notes, r.pause, r.pauseNotes, nowIso(), was.id);
    putItems(was.id, r.items);
    res.json({ id: was.id, ...filmOf(was.team_id) });
  });
  app.delete('/api/film/reels/:id', (req, res) => {
    const r = reelOf(req, res);
    if (!r) return;
    run('DELETE FROM film_reels WHERE id=?', r.id);
    res.json(filmOf(r.team_id));
  });
}
