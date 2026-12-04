// Player profiles: what a coach keeps about each player as the season goes on.
//
//  - Check-ins: a dated note, with or without ratings of the team's skills. There are no
//    "sessions": one is written whenever it makes sense, after a practice or at any point in the season.
//  - Skills and the scale they are rated on are the team's own. The scale is numbers up to a top
//    of the coach's choosing, or named levels ("Insufficient", "Passable", "Excellent").
//  - Videos a player is tagged in: something from Resources (an uploaded video or a link), or a
//    clip cut in the Filmroom.
// All of it is for the coaches. The one thing a family can be shown is a tagged video from
// Resources, and only once a coach has switched that video on for that player's family.
import { all, db, get, run, tx } from './db.js';
import { resourceList } from './resources.js';

db.exec(`
CREATE TABLE IF NOT EXISTS team_skills (
  id INTEGER PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_team_skills_team ON team_skills(team_id);
CREATE TABLE IF NOT EXISTS team_profile_settings (
  team_id INTEGER PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
  scale_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS player_checkins (
  id INTEGER PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  ratings_json TEXT NOT NULL DEFAULT '{}',        -- {skill id: level}, levels counted from 1
  scale_top INTEGER NOT NULL DEFAULT 5,           -- how many levels the scale had when this was written
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_player_checkins_player ON player_checkins(player_id);
CREATE TABLE IF NOT EXISTS player_videos (
  id INTEGER PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,                             -- 'resource' | 'clip'
  ref TEXT NOT NULL,                              -- a resource's key, or a Filmroom clip's id
  shared INTEGER NOT NULL DEFAULT 0,              -- 1 once a coach has let this player's family see it
  created_at TEXT NOT NULL,
  UNIQUE (player_id, kind, ref)
);
CREATE INDEX IF NOT EXISTS idx_player_videos_player ON player_videos(player_id);
`);

const parse = (s, d) => {
  try {
    return JSON.parse(s) ?? d;
  } catch {
    return d;
  }
};
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const list = (v) => (Array.isArray(v) ? v : []);
const now = () => new Date().toISOString();
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s));

// A note can have a subject, and can be written with bold, italics and lists. `note` stays the
// same words as plain text, which is what a one-line preview and the roster read.
for (const [column, ddl] of [['subject', "TEXT NOT NULL DEFAULT ''"], ['note_html', "TEXT NOT NULL DEFAULT ''"]])
  if (!db.prepare('PRAGMA table_info(player_checkins)').all().some((c) => c.name === column)) db.exec(`ALTER TABLE player_checkins ADD COLUMN ${column} ${ddl}`);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };
/** The words of a formatted note, a line for each paragraph and list item. */
const plainOf = (html) =>
  String(html || '')
    .replace(/<\/(p|li|div|h\d)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e) => ENTITIES[e])
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
/** What was sent as a note: its subject, its formatted text when it has any, and its plain words. */
function noteOf(body) {
  const html = str(body.note_html, 20000);
  const fromHtml = plainOf(html).slice(0, 4000);
  // An older page sends only plain words.
  return fromHtml ? { subject: str(body.subject, 120), note: fromHtml, note_html: html } : { subject: str(body.subject, 120), note: str(body.note, 4000), note_html: '' };
}

// What a team starts with, by its sport. The coach changes the list from there.
const STARTER_SKILLS = [
  [/basketball/i, ['Ball handling', 'Shooting', 'Passing', 'Defense', 'Footwork', 'Confidence']],
  [/baseball|softball/i, ['Hitting', 'Fielding', 'Throwing', 'Baserunning', 'Game sense', 'Confidence']],
  [/football/i, ['Blocking', 'Tackling', 'Catching', 'Footwork', 'Game sense', 'Confidence']],
  [/soccer/i, ['Dribbling', 'Passing', 'Shooting', 'Defending', 'Game sense', 'Confidence']],
  [/volleyball/i, ['Serving', 'Passing', 'Setting', 'Hitting', 'Game sense', 'Confidence']],
];
const OTHER_SKILLS = ['Fundamentals', 'Game sense', 'Effort', 'Teamwork', 'Confidence'];
const MAX_SKILLS = 12;
const MAX_LEVELS = 10;

/** A scale as it is kept: numbers 1 to a top, or named levels from the lowest up. */
function cleanScale(s) {
  if (s?.kind === 'words') {
    const words = list(s.words).map((w) => str(w, 30)).filter(Boolean).slice(0, MAX_LEVELS);
    if (words.length >= 2) return { kind: 'words', words };
  }
  const top = Math.round(Number(s?.top));
  return { kind: 'number', top: top >= 2 && top <= MAX_LEVELS ? top : 5 };
}
const levelsOf = (scale) => (scale.kind === 'words' ? scale.words.length : scale.top);

/** The team's scale and skills. A team that has never had any is given the starter list for its sport. */
function settingsOf(team) {
  const row = get('SELECT scale_json FROM team_profile_settings WHERE team_id=?', team.id);
  if (!row) {
    const sport = get('SELECT name FROM sports WHERE id=?', team.sport_id)?.name || '';
    const names = STARTER_SKILLS.find(([re]) => re.test(sport))?.[1] ?? OTHER_SKILLS;
    tx(() => {
      run("INSERT INTO team_profile_settings (team_id, scale_json) VALUES (?, '{}')", team.id);
      names.forEach((name, i) => run('INSERT INTO team_skills (team_id, name, position) VALUES (?,?,?)', team.id, name, i));
    });
  }
  return {
    scale: cleanScale(parse(row?.scale_json, {})),
    skills: all('SELECT id, name FROM team_skills WHERE team_id=? ORDER BY position, id', team.id),
  };
}

const checkinOut = (c) => ({ id: c.id, date: c.date, subject: c.subject || '', note: c.note, note_html: c.note_html || '', ratings: parse(c.ratings_json, {}), top: c.scale_top, by: c.by || '' });
const checkinsOf = (playerId) =>
  all('SELECT c.*, u.name AS by FROM player_checkins c LEFT JOIN users u ON u.id=c.user_id WHERE c.player_id=? ORDER BY c.date DESC, c.id DESC', playerId).map(checkinOut);

/** The videos a player is tagged in, each with what it is now. One whose resource or clip has gone is left out. */
function videosOf(team, playerId, resources = resourceList(team.owner_id)) {
  const out = [];
  for (const v of all('SELECT * FROM player_videos WHERE player_id=? ORDER BY id DESC', playerId)) {
    if (v.kind === 'clip') {
      const c = get('SELECT id, title, seconds FROM film_clips WHERE id=? AND team_id=?', Number(v.ref), team.id);
      if (c) out.push({ id: v.id, kind: 'clip', ref: v.ref, title: c.title || 'Clip', seconds: c.seconds, shared: false, created_at: v.created_at });
    } else {
      const r = resources.find((x) => x.key === v.ref);
      if (r && r.kind !== 'image') out.push({ id: v.id, kind: 'resource', ref: v.ref, title: r.title, resource: r.kind, url: r.url, file_id: r.file_id, shared: !!v.shared, created_at: v.created_at });
    }
  }
  return out;
}

/**
 * For the team's page as a family sees it: the videos a coach has switched on for these players'
 * families. Only what is in Resources, since that is what the page can play.
 */
export function sharedPlayerVideos(team, players) {
  if (!players.length) return [];
  const resources = resourceList(team.owner_id);
  const out = [];
  for (const p of players)
    for (const v of all("SELECT * FROM player_videos WHERE player_id=? AND team_id=? AND kind='resource' AND shared=1 ORDER BY id DESC", p.id, team.id)) {
      const r = resources.find((x) => x.key === v.ref);
      if (r && r.kind !== 'image') out.push({ id: v.id, player: p.name, title: r.title, kind: r.kind, url: r.url, file_id: r.file_id });
    }
  return out;
}

/** Each player's latest word and latest level in each skill, and the team's average of those levels as a share of the scale. */
function summaryOf(team) {
  const { scale, skills } = settingsOf(team);
  const players = all('SELECT id FROM players WHERE team_id=?', team.id);
  const rows = all('SELECT * FROM player_checkins WHERE team_id=? ORDER BY date DESC, id DESC', team.id);
  const known = new Set(skills.map((s) => String(s.id)));
  const by = new Map(players.map((p) => [p.id, { player_id: p.id, last: null, latest: {} }]));
  for (const c of rows) {
    const e = by.get(c.player_id);
    if (!e) continue;
    if (!e.last && (c.note || c.subject)) e.last = { date: c.date, note: (c.subject || c.note).slice(0, 160) };
    for (const [skill, level] of Object.entries(parse(c.ratings_json, {}))) if (known.has(skill) && !(skill in e.latest)) e.latest[skill] = { level, top: c.scale_top };
  }
  const average = {};
  for (const s of skills) {
    const shares = [...by.values()].map((e) => e.latest[s.id]).filter(Boolean).map((r) => r.level / r.top);
    if (shares.length) average[s.id] = shares.reduce((a, b) => a + b, 0) / shares.length;
  }
  return { scale, skills, players: [...by.values()], average };
}

export function mountProfiles(app) {
  const teamOf = (req, res) => {
    const team = get('SELECT * FROM teams WHERE id=? AND owner_id=?', Number(req.params.id), req.ownerId);
    if (!team) res.status(404).json({ error: 'Not found' });
    return team;
  };
  const playerOf = (req, res, team) => {
    const p = get('SELECT id, name FROM players WHERE id=? AND team_id=?', Number(req.params.pid), team.id);
    if (!p) res.status(404).json({ error: 'That player was not found.' });
    return p;
  };
  const profile = (team, p) => ({ player_id: p.id, checkins: checkinsOf(p.id), videos: videosOf(team, p.id) });
  /** The ratings sent, kept to the team's skills and to levels the scale has. */
  const cleanRatings = (team, input) => {
    const { scale, skills } = settingsOf(team);
    const top = levelsOf(scale);
    const out = {};
    for (const s of skills) {
      const level = Math.round(Number(input?.[s.id]));
      if (level >= 1 && level <= top) out[s.id] = level;
    }
    return { ratings: out, top };
  };

  app.get('/api/teams/:id/profiles', (req, res) => {
    const team = teamOf(req, res);
    if (team) res.json(summaryOf(team));
  });

  // The skills and the scale. A skill left out of the list is removed; what was rated on it stays in the old check-ins, unseen.
  app.put('/api/teams/:id/profiles/settings', (req, res) => {
    const team = teamOf(req, res);
    if (!team) return;
    const was = settingsOf(team);
    const wanted = list(req.body.skills).map((s) => ({ id: Number(s?.id) || 0, name: str(s?.name, 40) })).filter((s) => s.name).slice(0, MAX_SKILLS);
    if (!wanted.length) return res.status(400).json({ error: 'Keep at least one skill.' });
    const scale = cleanScale(req.body.scale);
    tx(() => {
      run('UPDATE team_profile_settings SET scale_json=? WHERE team_id=?', JSON.stringify(scale), team.id);
      const kept = new Set();
      wanted.forEach((s, i) => {
        if (was.skills.some((x) => x.id === s.id) && !kept.has(s.id)) {
          run('UPDATE team_skills SET name=?, position=? WHERE id=?', s.name, i, s.id);
          kept.add(s.id);
        } else kept.add(Number(run('INSERT INTO team_skills (team_id, name, position) VALUES (?,?,?)', team.id, s.name, i).lastInsertRowid));
      });
      for (const s of was.skills) if (!kept.has(s.id)) run('DELETE FROM team_skills WHERE id=?', s.id);
    });
    res.json(summaryOf(team));
  });

  app.get('/api/teams/:id/profiles/:pid', (req, res) => {
    const team = teamOf(req, res);
    const p = team && playerOf(req, res, team);
    if (p) res.json(profile(team, p));
  });

  // A check-in: a note, ratings, or both, for a day.
  app.post('/api/teams/:id/profiles/:pid/checkins', (req, res) => {
    const team = teamOf(req, res);
    const p = team && playerOf(req, res, team);
    if (!p) return;
    const { subject, note, note_html } = noteOf(req.body);
    const { ratings, top } = cleanRatings(team, req.body.ratings);
    if (!note && !subject && !Object.keys(ratings).length) return res.status(400).json({ error: 'Write a note, or rate at least one skill.' });
    const date = isDate(req.body.date) ? req.body.date : now().slice(0, 10);
    run('INSERT INTO player_checkins (team_id, player_id, user_id, date, subject, note, note_html, ratings_json, scale_top, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', team.id, p.id, req.user.id, date, subject, note, note_html, JSON.stringify(ratings), top, now());
    res.json(profile(team, p));
  });
  app.put('/api/teams/:id/profiles/:pid/checkins/:cid', (req, res) => {
    const team = teamOf(req, res);
    const p = team && playerOf(req, res, team);
    if (!p) return;
    const c = get('SELECT id, date FROM player_checkins WHERE id=? AND player_id=?', Number(req.params.cid), p.id);
    if (!c) return res.status(404).json({ error: 'That note was not found.' });
    const { subject, note, note_html } = noteOf(req.body);
    const { ratings, top } = cleanRatings(team, req.body.ratings);
    if (!note && !subject && !Object.keys(ratings).length) return res.status(400).json({ error: 'Write a note, or rate at least one skill.' });
    run('UPDATE player_checkins SET date=?, subject=?, note=?, note_html=?, ratings_json=?, scale_top=? WHERE id=?', isDate(req.body.date) ? req.body.date : c.date, subject, note, note_html, JSON.stringify(ratings), top, c.id);
    res.json(profile(team, p));
  });
  app.delete('/api/teams/:id/profiles/:pid/checkins/:cid', (req, res) => {
    const team = teamOf(req, res);
    const p = team && playerOf(req, res, team);
    if (!p) return;
    run('DELETE FROM player_checkins WHERE id=? AND player_id=?', Number(req.params.cid), p.id);
    res.json(profile(team, p));
  });

  // Tagging a player in a video: one from Resources, or a clip from the Filmroom.
  app.post('/api/teams/:id/profiles/:pid/videos', (req, res) => {
    const team = teamOf(req, res);
    const p = team && playerOf(req, res, team);
    if (!p) return;
    const kind = req.body.kind === 'clip' ? 'clip' : 'resource';
    const ref = str(req.body.ref, 2100);
    const there =
      kind === 'clip' ? !!get('SELECT id FROM film_clips WHERE id=? AND team_id=?', Number(ref), team.id) : resourceList(team.owner_id).some((r) => r.key === ref && r.kind !== 'image');
    if (!there) return res.status(404).json({ error: 'That video was not found.' });
    run('INSERT OR IGNORE INTO player_videos (team_id, player_id, user_id, kind, ref, created_at) VALUES (?,?,?,?,?,?)', team.id, p.id, req.user.id, kind, kind === 'clip' ? String(Number(ref)) : ref, now());
    res.json(profile(team, p));
  });
  // Whether this player's family can see it. Only for something in Resources.
  app.put('/api/teams/:id/profiles/:pid/videos/:vid', (req, res) => {
    const team = teamOf(req, res);
    const p = team && playerOf(req, res, team);
    if (!p) return;
    run("UPDATE player_videos SET shared=? WHERE id=? AND player_id=? AND kind='resource'", req.body.shared ? 1 : 0, Number(req.params.vid), p.id);
    res.json(profile(team, p));
  });
  app.delete('/api/teams/:id/profiles/:pid/videos/:vid', (req, res) => {
    const team = teamOf(req, res);
    const p = team && playerOf(req, res, team);
    if (!p) return;
    run('DELETE FROM player_videos WHERE id=? AND player_id=?', Number(req.params.vid), p.id);
    res.json(profile(team, p));
  });
}
