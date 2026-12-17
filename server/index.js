import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { all, get, hideDeletedTeams, run, tx } from './db.js';
import { seedIfEmpty, seedSport } from './seed.js';
import { ImportError, analyzePlan, claudeStatus, manualPrompt, parseDraft } from './ai.js';
import { findRepeats, readScheduleFile, sameDetails } from './scheduleFile.js';
import { CalendarError, fetchCalendar, normalizeCalendarUrl, sharedOpening, validZone, withoutOpening } from './calendar.js';
import { calendarNow, keepsEvent } from './eventPlans.js';
import { coachLibraryShown, mountAuth, requireImport, isSystemAdmin, startQuick } from './auth.js';
import { mountCoachLibrary } from './coachLibrary.js';
import { mountCommunities } from './communities.js';
import { mountOrgPublic, mountOrgs } from './orgs.js';
import { featureGate } from './tiers.js';
import { leagueGameFor } from './orgScores.js';
import { mountPlanSends, mountPlanSendsPublic } from './planSends.js';
import { mountItemShares, mountItemSharesPublic } from './itemShares.js';
import { announceGame, followingCount, gameAudience, mountFamily, mountFamilyCoach } from './family.js';
import { mountContacts } from './contacts.js';
import { mountInviteAsks } from './inviteAsks.js';
import { mountTeamCalendar, mountTeamCalendarPublic } from './teamCalendar.js';
import { mountLive } from './live.js';
import { mention, mentionedIn, notify } from './notices.js';
import { publicBase } from './invites.js';
import { cleanImages, cleanLinks, cleanVideos, mountImages } from './images.js';
import { canImportPlays, cleanPlayIds, mountPlays } from './plays.js';
import { mountResources } from './resources.js';
import { mountProfiles } from './profiles.js';
import { mountMailRules } from './mailRules.js';
import { mountLinkThumbs } from './linkThumbs.js';
import { mountStaff, staffBootstrap } from './staff.js';
import { mountGames } from './games.js';
import { mountStreams } from './streams.js';
import { deletedTeams, deletionSummary, restoreTeam, softDelete, watchDeletedTeams } from './teamTrash.js';
import { mountFilm } from './film.js';
import { mountPush } from './push.js';
import { mountChat, peopleNear } from './chat.js';
import { mountPresence } from './presence.js';
import { mountOpponents } from './opponents.js';
import { mountFolders } from './folders.js';

seedIfEmpty();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = express();
// Plan imports carry a whole file as base64, so that one route gets a larger body limit.
const jsonSmall = express.json({ limit: '5mb' });
const jsonLarge = express.json({ limit: '45mb' });
const LARGE_BODY = ['/api/ai/import-plan', '/api/images', '/api/plays/import-pdf'];
app.use((req, res, next) => (LARGE_BODY.includes(req.path) ? jsonLarge : jsonSmall)(req, res, next));
app.use((req, _res, next) => {
  req.body ??= {};
  next();
});
// Behind a hosting provider's proxy, this makes req.ip and req.secure reflect the real visitor.
if (process.env.PP_TRUST_PROXY === '1') app.set('trust proxy', 1);
app.disable('x-powered-by');

// --- Identity -------------------------------------------------------------
// Sign-in routes come first. After mountAuth, every /api request has req.user and
// req.ownerId (that user's workspace), and every query below scopes by req.ownerId. mountStaff
// swaps in the owner's workspace when someone is working in a team shared with them.
// An organization's public schedule page is open to anyone, so it comes before sign-in.
mountOrgPublic(app);
// So is a team's calendar, read by a calendar app that holds a person's own link to it.
mountTeamCalendarPublic(app);
// So is a practice opened from a link a coach sent.
mountPlanSendsPublic(app);
mountItemSharesPublic(app);
mountAuth(app);
// What a coach's plan does not include is held back here, before any of the routes below.
app.use(featureGate(isSystemAdmin));
mountFamily(app);
mountStaff(app);
mountFamilyCoach(app);
mountGames(app);
mountStreams(app);
mountFilm(app);
mountPush(app);
mountChat(app);
mountPresence(app, peopleNear);
mountImages(app);
mountCommunities(app);
mountOrgs(app);
mountPlanSends(app);
mountItemShares(app);
mountContacts(app);
mountInviteAsks(app);
mountTeamCalendar(app);
mountProfiles(app);
mountCoachLibrary(app);
mountLive(app);
mountPlays(app);
mountLinkThumbs(app);
mountResources(app);
mountMailRules(app);

const id = (v) => Number(v);
const str = (v, d = '') => (v == null ? d : String(v));
const int = (v, d = 0) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : d);
const parse = (s, d) => {
  try {
    return JSON.parse(s);
  } catch {
    return d;
  }
};
const notFound = (res) => res.status(404).json({ error: 'Not found' });

const TARGET_SCOPES = ['practice', 'week', 'month', 'season'];
const tagOut = (t) => {
  const stored = parse(t.targets_json, {});
  const targets = {};
  for (const s of TARGET_SCOPES) if (Number.isFinite(stored?.[s])) targets[s] = stored[s];
  return { id: t.id, sport_id: t.sport_id, name: t.name, color: t.color, target_pct: t.target_pct, targets };
};
/** Links and videos travel together in one column on items and drills. */
const extrasOut = (row) => {
  const e = parse(row.extras_json, {});
  return { links: Array.isArray(e?.links) ? e.links : [], videos: Array.isArray(e?.videos) ? e.videos : [] };
};
const extrasJson = (b, ownerId) => JSON.stringify({ links: cleanLinks(b.links), videos: cleanVideos(b.videos, ownerId) });
const TEAM_COLS = 'id, sport_id, name, season, notes, calendar_url, calendar_synced_at, positions, position_prefs, community_id, logo, sport_label, play_sport_id, score_sport, game_sport, file_events';

// --- Bootstrap ------------------------------------------------------------
app.get('/api/bootstrap', (req, res) => {
  res.json({
    sports: all('SELECT id, name FROM sports WHERE owner_id=? ORDER BY name', req.ownerId).filter((s) => !req.sportIds || req.sportIds.has(s.id)),
    teams: all(`SELECT ${TEAM_COLS} FROM teams WHERE owner_id=? ORDER BY id DESC`, req.ownerId).filter((t) => !req.staff || t.id === req.staff.teamId),
    tags: all('SELECT * FROM tags WHERE owner_id=? ORDER BY name', req.ownerId).filter((t) => !req.sportIds || req.sportIds.has(t.sport_id)).map(tagOut),
    // Turned on by an administrator for sites where people work without a mouse: adds buttons for
    // things that are otherwise done by dragging.
    keyboard_access: get("SELECT value FROM system_settings WHERE key='keyboard_access'")?.value === '1',
    // Whether this person may bring a play in from another designer's PDF.
    play_import: canImportPlays(req.user),
    // Whether the coach library is in the menu. Put away, a system administrator still has it, to keep it up.
    coach_library: coachLibraryShown() || isSystemAdmin(req.user),
    // The teams this person follows as a parent, family or a friend.
    following: followingCount(req.user.id),
    // The organizations this person belongs to, to choose from beside their teams. Anyone but a plain member helps run it.
    orgs: all("SELECT c.id, c.name, m.role FROM community_members m JOIN communities c ON c.id=m.community_id WHERE m.user_id=? AND m.status='active' AND c.plan='organization' ORDER BY c.name COLLATE NOCASE", req.user.id),
    ...staffBootstrap(req),
  });
});

// --- Sports ---------------------------------------------------------------
app.post('/api/sports', (req, res) => {
  const name = str(req.body.name).trim();
  if (!name) return res.status(400).json({ error: 'Name is required' });
  const existing = get('SELECT id, name FROM sports WHERE owner_id=? AND lower(name)=lower(?)', req.ownerId, name);
  if (existing) return res.json(existing);
  // Baseball, softball, football and volleyball arrive with starter categories and drills. Other sports start empty.
  const sportId = tx(() => seedSport(req.ownerId, name.slice(0, 40)).sport);
  res.json(get('SELECT id, name FROM sports WHERE id=?', sportId));
});

// --- Teams ----------------------------------------------------------------
const ownTeam = (req, teamId) => get('SELECT * FROM teams WHERE id=? AND owner_id=?', id(teamId), req.ownerId);
mountOpponents(app, { ownTeam, notFound });
mountFolders(app, { ownTeam, notFound });

app.post('/api/teams', (req, res) => {
  const b = req.body;
  if (!str(b.name).trim()) return res.status(400).json({ error: 'Name is required' });
  if (!get('SELECT id FROM sports WHERE id=? AND owner_id=?', id(b.sport_id), req.ownerId))
    return res.status(400).json({ error: 'Unknown sport' });
  const r = run(
    'INSERT INTO teams (owner_id, sport_id, name, season, notes) VALUES (?,?,?,?,?)',
    req.ownerId, id(b.sport_id), str(b.name).trim(), str(b.season), str(b.notes),
  );
  // Whoever made it gets the setup checklist for it.
  if (req.user?.id) startQuick(req.user.id, Number(r.lastInsertRowid));
  res.json(get(`SELECT ${TEAM_COLS} FROM teams WHERE id=?`, Number(r.lastInsertRowid)));
});
app.put('/api/teams/:id', (req, res) => {
  if (!ownTeam(req, req.params.id)) return notFound(res);
  const b = req.body;
  run('UPDATE teams SET name=?, season=?, notes=? WHERE id=?', str(b.name).trim(), str(b.season), str(b.notes), id(req.params.id));
  res.json(get(`SELECT ${TEAM_COLS} FROM teams WHERE id=?`, id(req.params.id)));
});
/**
 * The system administrator changes a team's sport, part by part. `parts` names what moves to the
 * new sport, and everything left out stays exactly where it is:
 *   name      the sport's name and ball, wherever the team is shown
 *   library   the categories and drills the team works from
 *   playbook  the playbook, and the court or field its plays are drawn on
 *   scoring   the scoring pad and the stats it keeps
 *   game      positions and how a game plan is laid out
 * A sport the account does not have yet is added when the library or playbook moves to it, with
 * its starter categories and drills. The roster, practices, games and notes are never touched.
 */
const SPORT_PARTS = ['name', 'library', 'playbook', 'scoring', 'game'];
app.put('/api/teams/:id/sport', (req, res) => {
  if (!isSystemAdmin(req.user)) return res.status(403).json({ error: 'Only the system administrator can change a team\'s sport.' });
  const team = ownTeam(req, req.params.id);
  if (!team) return notFound(res);
  const name = str(req.body.name).trim().slice(0, 40);
  if (!name) return res.status(400).json({ error: 'Name the sport.' });
  const parts = new Set((Array.isArray(req.body.parts) ? req.body.parts : []).filter((p) => SPORT_PARTS.includes(p)));
  if (!parts.size) return res.status(400).json({ error: 'Choose at least one thing to change.' });
  tx(() => {
    const nameOf = (sid) => get('SELECT name FROM sports WHERE id=?', sid)?.name || '';
    const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
    // Where each part stands now, written out, so moving one cannot drag another along.
    const base = nameOf(team.sport_id);
    const now = { library: team.sport_id, playbook: team.play_sport_id || team.sport_id, name: team.sport_label || base, scoring: team.score_sport || base, game: team.game_sport || base };
    let made = null;
    const sportId = () => (made ??= get('SELECT id FROM sports WHERE owner_id=? AND lower(name)=lower(?)', req.ownerId, name)?.id ?? seedSport(req.ownerId, name).sport);
    if (parts.has('library')) now.library = sportId();
    if (parts.has('playbook')) now.playbook = sportId();
    for (const p of ['name', 'scoring', 'game']) if (parts.has(p)) now[p] = name;
    // Anything that matches the sport the team works from is kept as "the same", not as a copy of its name.
    const root = nameOf(now.library);
    const own = (v) => (same(v, root) ? '' : v);
    run('UPDATE teams SET sport_id=?, play_sport_id=?, sport_label=?, score_sport=?, game_sport=? WHERE id=?', now.library, now.playbook === now.library ? null : now.playbook, own(now.name), own(now.scoring), own(now.game), team.id);
  });
  res.json(get(`SELECT ${TEAM_COLS} FROM teams WHERE id=?`, team.id));
});
/** Sets or clears the team's logo. The browser has already shrunk it: anything large or not a picture is turned away. */
app.put('/api/teams/:id/logo', (req, res) => {
  if (!ownTeam(req, req.params.id)) return notFound(res);
  const logo = str(req.body.logo);
  if (logo && !/^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/=]+$/.test(logo)) return res.status(400).json({ error: 'That is not a picture that can be used as a logo.' });
  if (logo.length > 200000) return res.status(400).json({ error: 'That logo is too large.' });
  run('UPDATE teams SET logo=? WHERE id=?', logo, id(req.params.id));
  res.json(get(`SELECT ${TEAM_COLS} FROM teams WHERE id=?`, id(req.params.id)));
});
/** The names this team uses for its positions, in order. Anyone who can change plans can set them. */
app.put('/api/teams/:id/positions', (req, res) => {
  if (!ownTeam(req, req.params.id)) return notFound(res);
  if (Array.isArray(req.body.positions)) {
    const names = req.body.positions.map((n) => str(n).trim().slice(0, 12)).filter(Boolean).slice(0, 30);
    run('UPDATE teams SET positions=? WHERE id=?', names.join(','), id(req.params.id));
  }
  // Each player's choices, first to last: { "12": ["PG", "SG"] }.
  if (req.body.prefs && typeof req.body.prefs === 'object' && !Array.isArray(req.body.prefs)) {
    const prefs = {};
    for (const [pid, list] of Object.entries(req.body.prefs).slice(0, 200))
      if (Array.isArray(list)) prefs[String(Number(pid) || 0)] = list.map((n) => str(n).trim().slice(0, 12)).slice(0, 5);
    run('UPDATE teams SET position_prefs=? WHERE id=?', JSON.stringify(prefs), id(req.params.id));
  }
  res.json(get(`SELECT ${TEAM_COLS} FROM teams WHERE id=?`, id(req.params.id)));
});
// What deleting the team would take with it, for the question asked before it is deleted.
app.get('/api/teams/:id/deletion', (req, res) => {
  const team = ownTeam(req, req.params.id);
  if (!team) return notFound(res);
  res.json(deletionSummary(team));
});
// Deleting a team takes it out of sight for everyone at once. It is really removed thirty days
// later, and until then the system administrator can bring it back. See teamTrash.js.
app.delete('/api/teams/:id', (req, res) => {
  const team = ownTeam(req, req.params.id);
  if (!team) return notFound(res);
  softDelete(team, req.user.id);
  res.json({ ok: true });
});
// The system administrator's: the teams that were deleted and can still be brought back.
app.get('/api/system/deleted-teams', (req, res) => {
  if (!isSystemAdmin(req.user)) return res.status(403).json({ error: 'Only the system administrator can do this.' });
  res.json(deletedTeams());
});
app.post('/api/system/deleted-teams/:id/restore', (req, res) => {
  if (!isSystemAdmin(req.user)) return res.status(403).json({ error: 'Only the system administrator can do this.' });
  if (!restoreTeam(id(req.params.id))) return res.status(404).json({ error: 'That team is not there to bring back. It may already have been removed for good.' });
  res.json(deletedTeams());
});

// --- Schedule calendar (GameChanger and other iCalendar feeds) ------------
const calendarFail = (res, e) => {
  if (e instanceof CalendarError) return res.status(400).json({ error: e.message });
  console.error(e);
  return res.status(500).json({ error: 'The schedule sync failed unexpectedly.' });
};
/**
 * Someone has worked on this event in Dime Coach: said what it is, or made a plan for it. A plan
 * belongs to an event the way the schedule pairs them: same day, and for a game the same title.
 */
const eventTouched = (ev, opening = '') =>
  !!ev.touched ||
  all('SELECT event_uid, date, is_game FROM plans WHERE team_id=? AND event_uid=? AND is_template=0', ev.team_id, ev.uid).some((p) => keepsEvent(p, ev)) ||
  !!get(
    "SELECT 1 FROM plans WHERE team_id=? AND date=? AND is_template=0 AND kind='practice' AND (title=? OR title=? OR ?<>'game') LIMIT 1",
    ev.team_id, ev.date, ev.title, withoutOpening(ev.title, opening), ev.kind,
  );
/** The team's name as its calendar writes it in front of every event, to be left off when showing them. */
const teamOpening = (teamId) => sharedOpening(all("SELECT title FROM events WHERE team_id=? AND uid NOT LIKE 'league-%' AND uid NOT LIKE 'file-%'", teamId).map((r) => r.title));
const EVENT_FIELDS = ['title', 'date', 'start_time', 'end_time', 'location', 'notes'];
const eventSource = (ev) => JSON.stringify(Object.fromEntries(EVENT_FIELDS.map((k) => [k, ev[k] ?? ''])));
/**
 * Reads the team calendar again. An event nobody has touched here follows the calendar: it
 * changes when the calendar changes and goes when the calendar drops it. An event someone has
 * worked on here is kept exactly as it is, and only remembers what the calendar says now.
 */
/**
 * The team's time zone: the one the coach's browser is in when they link or read the calendar,
 * remembered for next time. A coach is almost always where their team is.
 */
function zoneFrom(req, team) {
  const zone = validZone(req.body?.tz);
  if (zone && zone !== team.time_zone) run('UPDATE teams SET time_zone=? WHERE id=?', zone, team.id);
  return zone || team.time_zone || '';
}
async function syncCalendar(team) {
  const events = await fetchCalendar(team.calendar_url, team.time_zone);
  const opening = sharedOpening(events.map((e) => e.title));
  tx(() => {
    // Games set by the team's league are not from this calendar, and stay. So do events from files a coach uploaded.
    const old = new Map();
    for (const row of all("SELECT * FROM events WHERE team_id=? AND uid NOT LIKE 'league-%' AND uid NOT LIKE 'file-%' ORDER BY id", team.id)) old.set(row.uid, [...(old.get(row.uid) || []), row]);
    for (const ev of events) {
      let row = old.get(ev.uid)?.shift();
      // The calendar moved this one before, and its practice has since been moved to the same day here. The event goes
      // there too, so a second move on the calendar is measured from where the practice is now.
      const moved = row && calendarNow(row);
      if (moved && moved.date !== row.date && get("SELECT 1 AS ok FROM plans WHERE team_id=? AND event_uid=? AND date=? AND is_game=0 AND is_template=0 LIMIT 1", team.id, row.uid, moved.date)) {
        run("UPDATE events SET title=?, date=?, start_time=?, end_time=?, location=?, notes=?, src_json='' WHERE id=?", ...EVENT_FIELDS.map((k) => moved[k] ?? ''), row.id);
        row = get('SELECT * FROM events WHERE id=?', row.id);
      }
      if (!row)
        run(
          'INSERT INTO events (owner_id, team_id, uid, kind, title, date, start_time, end_time, location, notes) VALUES (?,?,?,?,?,?,?,?,?,?)',
          team.owner_id, team.id, ev.uid, ev.kind, ev.title, ev.date, ev.start_time, ev.end_time, ev.location, ev.notes,
        );
      // An event that was only planned, not changed itself, shows its plan's own time and place. Its
      // calendar details can follow the calendar as long as it stays on the same day, so the plan still belongs to it.
      else if (eventTouched(row, opening) && (row.touched || ev.date !== row.date || (row.kind === 'game' && ev.title !== row.title)))
        run('UPDATE events SET gone=0, src_json=? WHERE id=?', eventSource(ev), row.id);
      else
        run(
          "UPDATE events SET kind=?, title=?, date=?, start_time=?, end_time=?, location=?, notes=?, gone=0, src_json='' WHERE id=?",
          ev.kind, ev.title, ev.date, ev.start_time, ev.end_time, ev.location, ev.notes, row.id,
        );
    }
    // What the calendar no longer has: gone here too, unless someone has worked on it here.
    for (const rows of old.values())
      for (const row of rows) {
        if (eventTouched(row, opening)) run("UPDATE events SET gone=1, src_json='' WHERE id=?", row.id);
        else run('DELETE FROM events WHERE id=?', row.id);
      }
    // Where the coach has said what an event really is, that wins over the guess made from its title.
    run(
      `UPDATE events SET kind=(SELECT k.kind FROM event_kinds k WHERE k.team_id=events.team_id AND k.uid=events.uid)
        WHERE team_id=? AND EXISTS (SELECT 1 FROM event_kinds k WHERE k.team_id=events.team_id AND k.uid=events.uid)`,
      team.id,
    );
    run('UPDATE teams SET calendar_synced_at=? WHERE id=?', new Date().toISOString(), team.id);
  });
  return events.length;
}
// Done once: plans made before a plan remembered its calendar event are tied to the one the schedule showed them with,
// the same day and the same title, or for a practice the only plan that day. After this a plan keeps its event however it is edited.
if (!get("SELECT 1 AS ok FROM system_settings WHERE key='plans_tied_to_events'")) {
  tx(() => {
    const openings = new Map();
    for (const ev of all('SELECT * FROM events WHERE hidden=0 ORDER BY team_id, date, start_time, id')) {
      if (get("SELECT 1 FROM plans WHERE team_id=? AND event_uid=? LIMIT 1", ev.team_id, ev.uid)) continue;
      if (!openings.has(ev.team_id)) openings.set(ev.team_id, teamOpening(ev.team_id));
      const free = all("SELECT id, title, is_game FROM plans WHERE team_id=? AND date=? AND is_template=0 AND kind='practice' AND COALESCE(event_uid, '')='' ORDER BY id", ev.team_id, ev.date);
      const loose = free.filter((p) => !p.is_game);
      const plan = free.find((p) => p.title === ev.title || p.title === withoutOpening(ev.title, openings.get(ev.team_id))) || (ev.kind !== 'game' && loose.length === 1 ? loose[0] : null);
      if (plan) run('UPDATE plans SET event_uid=? WHERE id=?', ev.uid, plan.id);
    }
    run("INSERT INTO system_settings (key, value) VALUES ('plans_tied_to_events', '1')");
  });
}
/** An event as the schedule shows it, with what the team calendar now says when that differs from what is kept here. */
function eventOut(ev, opening = teamOpening(ev.team_id)) {
  let now = null;
  try {
    const src = ev.src_json ? JSON.parse(ev.src_json) : null;
    if (src && ['title', 'date', 'start_time', 'location'].some((k) => (src[k] ?? '') !== (ev[k] ?? ''))) now = { title: withoutOpening(src.title, opening), date: src.date, start_time: src.start_time, location: src.location };
  } catch {
    /* nothing remembered */
  }
  return {
    // The title is shown without the team's name in front. The full one is kept for matching plans made before.
    id: ev.id, uid: ev.uid, kind: ev.kind, title: withoutOpening(ev.title, opening), full_title: ev.title, date: ev.date, start_time: ev.start_time, end_time: ev.end_time, location: ev.location, notes: ev.notes,
    official: String(ev.uid).startsWith('league-') ? 1 : 0, gone: !!ev.gone, calendar_now: now,
    // A game set by the team's organization: its score so far, and whether this team's coaches can submit one.
    league: String(ev.uid).startsWith('league-') ? leagueGameFor(Number(String(ev.uid).slice(7)), ev.team_id) : null,
  };
}
/** Stops keeping an event as it is here: it takes the team calendar's version, or goes if the calendar dropped it. */
app.post('/api/teams/:id/events/:eventId/follow', (req, res) => {
  if (!ownTeam(req, req.params.id)) return notFound(res);
  const ev = get("SELECT * FROM events WHERE id=? AND team_id=? AND uid NOT LIKE 'league-%'", id(req.params.eventId), id(req.params.id));
  if (!ev) return notFound(res);
  tx(() => {
    run('DELETE FROM event_kinds WHERE team_id=? AND uid=?', ev.team_id, ev.uid);
    if (ev.gone) return run('DELETE FROM events WHERE id=?', ev.id);
    let src = null;
    try {
      src = ev.src_json ? JSON.parse(ev.src_json) : null;
    } catch {
      /* nothing remembered */
    }
    if (src) run('UPDATE events SET title=?, date=?, start_time=?, end_time=?, location=?, notes=? WHERE id=?', src.title, src.date, src.start_time, src.end_time, src.location, src.notes, ev.id);
    run("UPDATE events SET touched=0, src_json='' WHERE id=?", ev.id);
  });
  res.json({ ok: true });
});
// Changes what a calendar event counts as. That is an edit made here, so from now on the event is kept as it is.
app.put('/api/teams/:id/events/:eventId', (req, res) => {
  if (!ownTeam(req, req.params.id)) return notFound(res);
  const ev = get('SELECT * FROM events WHERE id=? AND team_id=?', id(req.params.eventId), id(req.params.id));
  if (!ev) return notFound(res);
  const kind = str(req.body.kind);
  if (!['practice', 'game', 'other'].includes(kind)) return res.status(400).json({ error: 'Choose practice, game or other event.' });
  tx(() => {
    run('UPDATE events SET kind=?, touched=1 WHERE id=?', kind, ev.id);
    run('INSERT INTO event_kinds (team_id, uid, kind) VALUES (?,?,?) ON CONFLICT(team_id, uid) DO UPDATE SET kind=excluded.kind', ev.team_id, ev.uid, kind);
  });
  res.json(eventOut(get('SELECT * FROM events WHERE id=?', ev.id)));
});
// Deletes a calendar event from the schedule here. It stays on the calendar it came from, so the row is kept, out of
// sight: taken away, the next reading of the calendar would only bring it back. A game set by the organization is not the team's to delete.
app.delete('/api/teams/:id/events/:eventId', (req, res) => {
  if (!ownTeam(req, req.params.id)) return notFound(res);
  const ev = get('SELECT * FROM events WHERE id=? AND team_id=?', id(req.params.eventId), id(req.params.id));
  if (!ev) return notFound(res);
  if (String(ev.uid).startsWith('league-')) return res.status(400).json({ error: 'This game is set by your organization. It is changed or removed there.' });
  // An uploaded event is nowhere else, so it is simply removed. One from the linked calendar is kept, out of sight.
  if (String(ev.uid).startsWith('file-')) run('DELETE FROM events WHERE id=?', ev.id);
  else run('UPDATE events SET hidden=1 WHERE id=?', ev.id);
  countFileEvents(ev.team_id);
  res.json({ ok: true });
});
/** The linked calendar's events that were taken off the schedule here. One that an uploaded event stands in for is not missing, so it is left out. */
const hiddenEvents = (teamId) =>
  all(
    `SELECT * FROM events e WHERE team_id=? AND hidden<>0 AND gone=0 AND uid NOT LIKE 'league-%' AND uid NOT LIKE 'file-%'
       AND NOT (hidden=2 AND EXISTS (SELECT 1 FROM events f WHERE f.team_id=e.team_id AND f.date=e.date AND f.hidden=0 AND f.uid LIKE 'file-%'))
     ORDER BY date, start_time, id`,
    teamId,
  );
app.get('/api/teams/:id/events/hidden', (req, res) => {
  if (!ownTeam(req, req.params.id)) return notFound(res);
  const opening = teamOpening(id(req.params.id));
  res.json(hiddenEvents(id(req.params.id)).map((ev) => eventOut(ev, opening)));
});
// Puts events that were taken off the schedule back on it.
app.post('/api/teams/:id/events/restore', (req, res) => {
  if (!ownTeam(req, req.params.id)) return notFound(res);
  const ids = new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(Number));
  const back = hiddenEvents(id(req.params.id)).filter((ev) => ids.has(ev.id));
  tx(() => back.forEach((ev) => run('UPDATE events SET hidden=0 WHERE id=?', ev.id)));
  res.json({ restored: back.length });
});
// Saves (or clears) the calendar link, then syncs it.
app.put('/api/teams/:id/calendar', async (req, res) => {
  const team = ownTeam(req, req.params.id);
  if (!team) return notFound(res);
  try {
    const url = normalizeCalendarUrl(req.body.url);
    if (!url) {
      tx(() => {
        run("UPDATE teams SET calendar_url='', calendar_synced_at='' WHERE id=?", team.id);
        run("DELETE FROM events WHERE team_id=? AND uid NOT LIKE 'league-%' AND uid NOT LIKE 'file-%'", team.id);
      });
      return res.json({ count: 0, team: get(`SELECT ${TEAM_COLS} FROM teams WHERE id=?`, team.id) });
    }
    // Only keep the link if it actually works.
    const count = await syncCalendar({ ...team, calendar_url: url, time_zone: zoneFrom(req, team) });
    run('UPDATE teams SET calendar_url=? WHERE id=?', url, team.id);
    res.json({ count, team: get(`SELECT ${TEAM_COLS} FROM teams WHERE id=?`, team.id) });
  } catch (e) {
    calendarFail(res, e);
  }
});
app.post('/api/teams/:id/calendar/sync', async (req, res) => {
  const team = ownTeam(req, req.params.id);
  if (!team) return notFound(res);
  if (!team.calendar_url) return res.status(400).json({ error: 'This team has no calendar link yet.' });
  try {
    const count = await syncCalendar({ ...team, time_zone: zoneFrom(req, team) });
    res.json({ count, team: get(`SELECT ${TEAM_COLS} FROM teams WHERE id=?`, team.id) });
  } catch (e) {
    calendarFail(res, e);
  }
});
// --- Schedule files (an .ics or CSV file a coach uploads) ---------------------
// Their events sit on the schedule beside the linked calendar's and the team's own practices and games. Reading
// the linked calendar again never touches them.
const countFileEvents = (teamId) => run("UPDATE teams SET file_events=(SELECT COUNT(*) FROM events WHERE team_id=? AND hidden=0 AND uid LIKE 'file-%') WHERE id=?", teamId, teamId);
/** What a file's events are compared with: everything showing on the team's schedule, and the practices and games made here that no event stands for. */
function scheduleNow(teamId) {
  const opening = teamOpening(teamId);
  const events = all('SELECT * FROM events WHERE team_id=? AND hidden=0 AND gone=0 ORDER BY date, start_time, id', teamId).map((ev) => ({
    ref: `e${ev.id}`, row: ev, uid: ev.uid, kind: ev.kind, title: withoutOpening(ev.title, opening), date: ev.date, start_time: ev.start_time || '', end_time: ev.end_time || '', location: ev.location || '',
    source: String(ev.uid).startsWith('league-') ? 'league' : String(ev.uid).startsWith('file-') ? 'upload' : 'calendar',
  }));
  const byUid = new Map(events.map((e) => [e.uid, e.row]));
  const loose = all("SELECT id, title, date, start_time, location, is_game, event_uid FROM plans WHERE team_id=? AND is_template=0 AND kind='practice' AND date<>'' ORDER BY id", teamId).filter((p) => !byUid.has(p.event_uid) || !keepsEvent(p, byUid.get(p.event_uid)));
  // A plan with no event of its own that the schedule shows as one with a calendar event (the same day and title, or for anything but a game
  // the same day) is that event's plan: the event stands for both, and the plan goes wherever the event does.
  const shown = new Set();
  for (const e of events) {
    if (e.source === 'upload') continue;
    const free = loose.filter((p) => !p.event_uid && p.date === e.date && !shown.has(p.id));
    e.paired = free.find((p) => p.title === e.title || p.title === e.row.title) || (e.kind !== 'game' ? free[0] : undefined);
    if (e.paired) shown.add(e.paired.id);
  }
  const plans = loose
    .filter((p) => !shown.has(p.id))
    .map((p) => ({ ref: `p${p.id}`, plan: p, uid: '', kind: p.is_game ? 'game' : 'practice', title: p.title || 'Practice', date: p.date, start_time: p.start_time || '', end_time: '', location: p.location || '', source: 'plan' }));
  return [...events, ...plans];
}
const readUpload = (req, team) => {
  const text = str(req.body.text);
  if (text.length > 3_000_000) throw new CalendarError('That file is too large to read.');
  const incoming = readScheduleFile(text, zoneFrom(req, team));
  return { incoming, repeats: findRepeats(incoming, scheduleNow(team.id)) };
};
// Reads an uploaded file and says, for each event in it, what on the schedule it looks like, if anything. Nothing is kept yet.
app.post('/api/teams/:id/calendar/file/read', (req, res) => {
  const team = ownTeam(req, req.params.id);
  if (!team) return notFound(res);
  try {
    const { incoming, repeats } = readUpload(req, team);
    const today = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    res.json({
      items: incoming.map((ev) => {
        const m = repeats.get(ev);
        return {
          key: ev.uid, kind: ev.kind, title: ev.title, date: ev.date, start_time: ev.start_time, end_time: ev.end_time, location: ev.location, past: ev.date < today,
          match: m
            ? {
                source: m.source, kind: m.kind, title: m.title, date: m.date, start_time: m.start_time, end_time: m.end_time, location: m.location, same: sameDetails(ev, m),
                // A game set by the organization is not the team's to replace.
                can_replace: m.source !== 'league', can_both: true,
              }
            : null,
        };
      }),
    });
  } catch (e) {
    calendarFail(res, e);
  }
});
// Adds the file's events, doing for each one that looks like something already there what the coach chose:
// 'replace' it, 'skip' the file's, or keep 'both'. One that matches nothing is added unless it is skipped.
app.post('/api/teams/:id/calendar/file/import', (req, res) => {
  const team = ownTeam(req, req.params.id);
  if (!team) return notFound(res);
  try {
    const { incoming, repeats } = readUpload(req, team);
    const choices = req.body.choices && typeof req.body.choices === 'object' ? req.body.choices : {};
    const done = { added: 0, replaced: 0, skipped: 0 };
    tx(() => {
      const insert = (ev) => {
        // One taken off the schedule earlier makes way for the same one uploaded again.
        run('DELETE FROM events WHERE team_id=? AND uid=? AND hidden=1', team.id, ev.uid);
        let uid = ev.uid;
        for (let n = 2; get('SELECT 1 AS ok FROM events WHERE team_id=? AND uid=?', team.id, uid); n++) uid = `${ev.uid}+${n}`;
        run(
          'INSERT INTO events (owner_id, team_id, uid, kind, title, date, start_time, end_time, location, notes) VALUES (?,?,?,?,?,?,?,?,?,?)',
          team.owner_id, team.id, uid, ev.kind, ev.title, ev.date, ev.start_time, ev.end_time, ev.location, ev.notes,
        );
        return uid;
      };
      for (const ev of incoming) {
        const m = repeats.get(ev);
        const choice = str(choices[ev.uid]);
        if (!m) {
          if (choice === 'skip') done.skipped++;
          else {
            insert(ev);
            done.added++;
          }
        } else if (choice === 'both') {
          insert(ev);
          done.added++;
        } else if (choice !== 'replace' || m.source === 'league') done.skipped++;
        else if (m.source === 'plan') {
          // The practice or game made here keeps everything in it, takes the file's time and place, and is the event's plan from now on.
          const uid = insert(ev);
          run('UPDATE plans SET event_uid=?, start_time=?, location=?, title=? WHERE id=?', uid, ev.start_time || m.plan.start_time, ev.location || m.plan.location, m.plan.is_game ? ev.title : m.plan.title, m.plan.id);
          done.replaced++;
        } else if (m.source === 'upload' && m.uid === ev.uid) {
          run('UPDATE events SET kind=?, title=?, date=?, start_time=?, end_time=?, location=?, notes=? WHERE id=?', ev.kind, ev.title, ev.date, ev.start_time, ev.end_time, ev.location, ev.notes, m.row.id);
          done.replaced++;
        } else {
          // What was there goes: removed if it was uploaded, kept out of sight if the linked calendar would only bring it back. Its plan moves to the new one.
          if (m.source === 'upload') run('DELETE FROM events WHERE id=?', m.row.id);
          else run('UPDATE events SET hidden=2 WHERE id=?', m.row.id);
          const uid = insert(ev);
          for (const p of all('SELECT id, event_uid, date, is_game FROM plans WHERE team_id=? AND event_uid=?', team.id, m.uid)) if (keepsEvent(p, m.row)) run('UPDATE plans SET event_uid=? WHERE id=?', uid, p.id);
          if (m.paired) run('UPDATE plans SET event_uid=? WHERE id=?', uid, m.paired.id);
          done.replaced++;
        }
      }
      countFileEvents(team.id);
    });
    res.json({ ...done, team: get(`SELECT ${TEAM_COLS} FROM teams WHERE id=?`, team.id) });
  } catch (e) {
    calendarFail(res, e);
  }
});
// Takes every uploaded event off the schedule. Practices and games planned for them stay, as the team's own.
app.delete('/api/teams/:id/calendar/file', (req, res) => {
  const team = ownTeam(req, req.params.id);
  if (!team) return notFound(res);
  tx(() => {
    run("UPDATE plans SET event_uid='' WHERE team_id=? AND event_uid LIKE 'file-%'", team.id);
    run("DELETE FROM events WHERE team_id=? AND uid LIKE 'file-%'", team.id);
    countFileEvents(team.id);
  });
  res.json({ team: get(`SELECT ${TEAM_COLS} FROM teams WHERE id=?`, team.id) });
});
app.get('/api/teams/:id/events', (req, res) => {
  if (!ownTeam(req, req.params.id)) return notFound(res);
  const from = /^\d{4}-\d{2}-\d{2}$/.test(str(req.query.from)) ? str(req.query.from) : '0000-00-00';
  const opening = teamOpening(id(req.params.id));
  res.json(all('SELECT * FROM events WHERE team_id=? AND hidden=0 AND date>=? ORDER BY date, start_time, id', id(req.params.id), from).map((ev) => eventOut(ev, opening)));
});

// --- Players --------------------------------------------------------------
const PLAYER_FIELDS = ['name', 'number', 'position', 'grade', 'parent_name', 'parent_email', 'notes'];
const insertPlayer = (ownerId, teamId, p) =>
  run(
    `INSERT INTO players (owner_id, team_id, ${PLAYER_FIELDS.join(',')}) VALUES (?,?,${PLAYER_FIELDS.map(() => '?').join(',')})`,
    ownerId, teamId, ...PLAYER_FIELDS.map((f) => str(p[f]).trim()),
  );

app.get('/api/teams/:id/players', (req, res) => {
  if (!ownTeam(req, req.params.id)) return notFound(res);
  const players = all('SELECT * FROM players WHERE team_id=? ORDER BY name COLLATE NOCASE', id(req.params.id));
  // A helper who was not given the contact details gets names, numbers and positions only.
  // Parent phone numbers are no longer kept. Any saved before stay out of what is sent.
  for (const p of players) delete p.parent_phone;
  if (req.staff && !req.staff.perms.contacts) for (const p of players) p.parent_name = p.parent_email = p.notes = '';
  res.json(players);
});
app.post('/api/teams/:id/players', (req, res) => {
  if (!ownTeam(req, req.params.id)) return notFound(res);
  if (!str(req.body.name).trim()) return res.status(400).json({ error: 'Name is required' });
  const r = insertPlayer(req.ownerId, id(req.params.id), req.body);
  res.json(get('SELECT * FROM players WHERE id=?', Number(r.lastInsertRowid)));
});
app.post('/api/teams/:id/players/import', (req, res) => {
  if (!ownTeam(req, req.params.id)) return notFound(res);
  const rows = (Array.isArray(req.body.players) ? req.body.players : []).filter((p) => str(p?.name).trim());
  tx(() => {
    if (req.body.replace) run('DELETE FROM players WHERE team_id=?', id(req.params.id));
    for (const p of rows) insertPlayer(req.ownerId, id(req.params.id), p);
  });
  res.json({ imported: rows.length });
});
app.put('/api/players/:id', (req, res) => {
  const p = get('SELECT id FROM players WHERE id=? AND owner_id=?', id(req.params.id), req.ownerId);
  if (!p) return notFound(res);
  if (!str(req.body.name).trim()) return res.status(400).json({ error: 'Name is required' });
  run(
    `UPDATE players SET ${PLAYER_FIELDS.map((f) => f + '=?').join(', ')}, active=? WHERE id=?`,
    ...PLAYER_FIELDS.map((f) => str(req.body[f]).trim()), req.body.active === 0 || req.body.active === false ? 0 : 1, p.id,
  );
  res.json(get('SELECT * FROM players WHERE id=?', p.id));
});
app.delete('/api/players/:id', (req, res) => {
  run('DELETE FROM players WHERE id=? AND owner_id=?', id(req.params.id), req.ownerId);
  res.json({ ok: true });
});

// --- Tags -----------------------------------------------------------------
const pct = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Math.min(100, Math.max(0, Number(v))));
const targetsJson = (input) => {
  const out = {};
  for (const s of TARGET_SCOPES) {
    const v = pct(input?.[s]);
    if (v != null) out[s] = v;
  }
  return JSON.stringify(out);
};
app.post('/api/tags', (req, res) => {
  const b = req.body;
  if (!str(b.name).trim()) return res.status(400).json({ error: 'Name is required' });
  if (!get('SELECT id FROM sports WHERE id=? AND owner_id=?', id(b.sport_id), req.ownerId))
    return res.status(400).json({ error: 'Unknown sport' });
  const r = run(
    'INSERT INTO tags (owner_id, sport_id, name, color, target_pct, targets_json) VALUES (?,?,?,?,?,?)',
    req.ownerId, id(b.sport_id), str(b.name).trim(), str(b.color, '#2a78d6'), pct(b.target_pct), targetsJson(b.targets),
  );
  res.json(tagOut(get('SELECT * FROM tags WHERE id=?', Number(r.lastInsertRowid))));
});
app.put('/api/tags/:id', (req, res) => {
  const t = get('SELECT id FROM tags WHERE id=? AND owner_id=?', id(req.params.id), req.ownerId);
  if (!t) return notFound(res);
  const b = req.body;
  if (!str(b.name).trim()) return res.status(400).json({ error: 'Name is required' });
  run('UPDATE tags SET name=?, color=?, target_pct=?, targets_json=? WHERE id=?', str(b.name).trim(), str(b.color, '#2a78d6'), pct(b.target_pct), targetsJson(b.targets), t.id);
  res.json(tagOut(get('SELECT * FROM tags WHERE id=?', t.id)));
});
app.delete('/api/tags/:id', (req, res) => {
  run('DELETE FROM tags WHERE id=? AND owner_id=?', id(req.params.id), req.ownerId);
  res.json({ ok: true });
});

const linkTags = (table, col, rowId, tagIds, ownerId) => {
  run(`DELETE FROM ${table} WHERE ${col}=?`, rowId);
  for (const t of new Set((tagIds || []).map(Number))) {
    // The SELECT drops tag ids that do not belong to this owner.
    run(`INSERT OR IGNORE INTO ${table} (${col}, tag_id) SELECT ?, id FROM tags WHERE id=? AND owner_id=?`, rowId, t, ownerId);
  }
};

// --- Drill library --------------------------------------------------------
const drillOut = (d) => ({
  id: d.id, sport_id: d.sport_id, name: d.name, duration_min: d.duration_min,
  notes_html: d.notes_html, coach_notes_html: d.coach_notes_html, callout: d.callout,
  groups: parse(d.groups_json, []),
  images: parse(d.images_json, []),
  play_ids: parse(d.plays_json, []),
  ...extrasOut(d),
  tag_ids: all('SELECT tag_id FROM drill_tags WHERE drill_id=?', d.id).map((r) => r.tag_id),
});
// Library drills never carry player assignments, only the station layout.
const stripMembers = (groups) =>
  (Array.isArray(groups) ? groups : []).map((g) => ({ name: str(g.name), notes_html: str(g.notes_html), members: [] }));

app.get('/api/drills', (req, res) => {
  // Favorites are each person's own: two coaches of one team can mark different drills.
  const mine = new Set(all('SELECT drill_id FROM drill_favorites WHERE user_id=?', req.user.id).map((r) => r.drill_id));
  res.json(all('SELECT * FROM drills WHERE owner_id=? ORDER BY name COLLATE NOCASE', req.ownerId).filter((d) => !req.sportIds || req.sportIds.has(d.sport_id)).map((d) => ({ ...drillOut(d), favorite: mine.has(d.id) })));
});
app.put('/api/drills/:id/favorite', (req, res) => {
  const d = get('SELECT id FROM drills WHERE id=? AND owner_id=?', id(req.params.id), req.ownerId);
  if (!d) return notFound(res);
  if (req.body.on) run('INSERT OR IGNORE INTO drill_favorites (user_id, drill_id) VALUES (?,?)', req.user.id, d.id);
  else run('DELETE FROM drill_favorites WHERE user_id=? AND drill_id=?', req.user.id, d.id);
  res.json({ ok: true, favorite: !!req.body.on });
});
app.post('/api/drills', (req, res) => {
  const b = req.body;
  if (!str(b.name).trim()) return res.status(400).json({ error: 'Name is required' });
  if (!get('SELECT id FROM sports WHERE id=? AND owner_id=?', id(b.sport_id), req.ownerId))
    return res.status(400).json({ error: 'Unknown sport' });
  const newId = tx(() => {
    const r = run(
      'INSERT INTO drills (owner_id, sport_id, name, duration_min, notes_html, coach_notes_html, callout, groups_json) VALUES (?,?,?,?,?,?,?,?)',
      req.ownerId, id(b.sport_id), str(b.name).trim(), int(b.duration_min, 10), str(b.notes_html), str(b.coach_notes_html),
      str(b.callout), JSON.stringify(stripMembers(b.groups)),
    );
    linkTags('drill_tags', 'drill_id', Number(r.lastInsertRowid), b.tag_ids, req.ownerId);
    run('UPDATE drills SET images_json=?, plays_json=?, extras_json=? WHERE id=?', JSON.stringify(cleanImages(b.images, req.ownerId)), JSON.stringify(cleanPlayIds(b.play_ids, req.ownerId)), extrasJson(b, req.ownerId), Number(r.lastInsertRowid));
    return Number(r.lastInsertRowid);
  });
  res.json(drillOut(get('SELECT * FROM drills WHERE id=?', newId)));
});
app.put('/api/drills/:id', (req, res) => {
  const d = get('SELECT id FROM drills WHERE id=? AND owner_id=?', id(req.params.id), req.ownerId);
  if (!d) return notFound(res);
  const b = req.body;
  if (!str(b.name).trim()) return res.status(400).json({ error: 'Name is required' });
  tx(() => {
    run(
      'UPDATE drills SET name=?, duration_min=?, notes_html=?, coach_notes_html=?, callout=?, groups_json=? WHERE id=?',
      str(b.name).trim(), int(b.duration_min, 10), str(b.notes_html), str(b.coach_notes_html), str(b.callout),
      JSON.stringify(stripMembers(b.groups)), d.id,
    );
    linkTags('drill_tags', 'drill_id', d.id, b.tag_ids, req.ownerId);
    run('UPDATE drills SET images_json=?, plays_json=?, extras_json=? WHERE id=?', JSON.stringify(cleanImages(b.images, req.ownerId)), JSON.stringify(cleanPlayIds(b.play_ids, req.ownerId)), extrasJson(b, req.ownerId), d.id);
  });
  res.json(drillOut(get('SELECT * FROM drills WHERE id=?', d.id)));
});
app.delete('/api/drills/:id', (req, res) => {
  run('DELETE FROM drill_favorites WHERE drill_id IN (SELECT id FROM drills WHERE id=? AND owner_id=?)', id(req.params.id), req.ownerId);
  run('DELETE FROM drills WHERE id=? AND owner_id=?', id(req.params.id), req.ownerId);
  res.json({ ok: true });
});

// --- Plans (practices, homework, templates) -------------------------------
const itemOut = (it) => ({
  id: it.id, kind: it.kind, title: it.title, duration_min: it.duration_min,
  notes_html: it.notes_html, coach_notes_html: it.coach_notes_html, callout: it.callout, reps: it.reps,
  groups: parse(it.groups_json, []), player_notes: parse(it.player_notes_json, []), drill_id: it.drill_id,
  images: parse(it.images_json, []),
  play_ids: parse(it.plays_json, []),
  ...extrasOut(it),
  // Runs at the same time as the item before it, sharing that item's time slot.
  beside: parse(it.extras_json, {})?.beside === true,
  tag_ids: all('SELECT tag_id FROM plan_item_tags WHERE item_id=?', it.id).map((r) => r.tag_id),
});
const planOut = (p, withItems = true) => ({
  id: p.id, team_id: p.team_id, kind: p.kind, title: p.title, date: p.date, start_time: p.start_time,
  location: p.location, intro_html: p.intro_html, is_template: !!p.is_template, is_game: !!p.is_game, event_uid: p.event_uid || '',
  notes: p.notes ?? '', notes_html: p.notes_html ?? '', print_notes: p.print_notes !== 0, due_date: p.due_date ?? '',
  game: parse(p.game_json, {}) || {},
  assigned: parse(p.assigned_json, []), updated_at: p.updated_at,
  ...(withItems
    ? {
        // What the calendar or schedule file says about the event this was made for: shown with the plan, and not the coach's to change here.
        event_notes: p.event_uid && p.team_id ? all('SELECT * FROM events WHERE team_id=? AND uid=?', p.team_id, p.event_uid).find((ev) => keepsEvent(p, ev))?.notes || '' : '',
        items: all('SELECT * FROM plan_items WHERE plan_id=? ORDER BY position, id', p.id).map(itemOut),
      }
    : {}),
});
const ownPlan = (req, planId) => get('SELECT * FROM plans WHERE id=? AND owner_id=?', id(planId), req.ownerId);

function writeItems(planId, items, ownerId) {
  run('DELETE FROM plan_items WHERE plan_id=?', planId);
  (Array.isArray(items) ? items : []).forEach((it, i) => {
    const groups = (Array.isArray(it.groups) ? it.groups : []).map((g) => ({
      name: str(g.name),
      notes_html: str(g.notes_html),
      members: (Array.isArray(g.members) ? g.members : []).map((m) => ({ player_id: id(m.player_id), role: str(m.role) })),
    }));
    const playerNotes = (Array.isArray(it.player_notes) ? it.player_notes : []).map((n) => ({
      player_id: id(n.player_id),
      note: str(n.note),
    }));
    const drillId = it.drill_id && get('SELECT id FROM drills WHERE id=? AND owner_id=?', id(it.drill_id), ownerId) ? id(it.drill_id) : null;
    const r = run(
      `INSERT INTO plan_items (plan_id, position, kind, title, duration_min, notes_html, coach_notes_html, callout, reps,
         groups_json, player_notes_json, drill_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      planId, i, it.kind === 'break' ? 'break' : 'item', str(it.title), int(it.duration_min, 0), str(it.notes_html),
      str(it.coach_notes_html), str(it.callout), str(it.reps), JSON.stringify(groups), JSON.stringify(playerNotes), drillId,
    );
    linkTags('plan_item_tags', 'item_id', Number(r.lastInsertRowid), it.kind === 'break' ? [] : it.tag_ids, ownerId);
    const images = it.kind === 'break' ? [] : cleanImages(it.images, ownerId);
    if (images.length) run('UPDATE plan_items SET images_json=? WHERE id=?', JSON.stringify(images), Number(r.lastInsertRowid));
    const playIds = it.kind === 'break' ? [] : cleanPlayIds(it.play_ids, ownerId);
    if (playIds.length) run('UPDATE plan_items SET plays_json=? WHERE id=?', JSON.stringify(playIds), Number(r.lastInsertRowid));
    if (it.kind !== 'break' && ((it.links || []).length || (it.videos || []).length || it.beside === true))
      run('UPDATE plan_items SET extras_json=? WHERE id=?', JSON.stringify({ ...JSON.parse(extrasJson(it, ownerId)), ...(it.beside === true ? { beside: true } : {}) }), Number(r.lastInsertRowid));
  });
}

app.get('/api/plans', (req, res) => {
  const q = req.query;
  if (!ownTeam(req, q.team_id)) return notFound(res);
  const where = ['team_id=?', 'is_template=?'];
  const params = [id(q.team_id), q.templates === '1' ? 1 : 0];
  if (q.kind === 'practice' || q.kind === 'homework') {
    where.push('kind=?');
    params.push(q.kind);
  }
  const rows = all(`SELECT * FROM plans WHERE ${where.join(' AND ')} ORDER BY date DESC, id DESC`, ...params);
  res.json(rows.map((p) => planOut(p, q.full === '1')));
});
app.get('/api/plans/:id', (req, res) => {
  const p = ownPlan(req, req.params.id);
  if (!p) return notFound(res);
  res.json(planOut(p));
});
app.post('/api/plans', (req, res) => {
  const b = req.body;
  if (!ownTeam(req, b.team_id)) return res.status(400).json({ error: 'Unknown team' });
  const src = b.from_plan_id ? ownPlan(req, b.from_plan_id) : null;
  if (b.from_plan_id && !src) return res.status(400).json({ error: 'Unknown source plan' });
  // Asking for a practice on a day that already has a blank one uses that one, so a double click,
  // a second "Plan this practice", or starting from a template never leaves two for the same day.
  // The calendar event it is being made for, when it is: the two stay together from here on, whatever the plan is renamed or moved to.
  const forEvent = b.event_id && !b.is_template ? get('SELECT uid FROM events WHERE id=? AND team_id=?', id(b.event_id), id(b.team_id)) : null;
  const uid = forEvent?.uid || '';
  if (!b.is_template && str(b.date ?? '')) {
    // A blank one made for another event is not this one's: two games on one day each get their own.
    const blank = get(
      `SELECT * FROM plans p WHERE owner_id=? AND team_id=? AND kind=? AND date=? AND is_game=? AND is_template=0
         AND COALESCE(p.game_json, '{}') IN ('{}', '') AND NOT EXISTS (SELECT 1 FROM plan_items i WHERE i.plan_id=p.id)
         AND (COALESCE(p.event_uid, '')=? OR (COALESCE(p.event_uid, '')='' AND (?='' OR p.is_game=0 OR p.title=?)) OR (?='' AND p.is_game=0))
       ORDER BY (COALESCE(p.event_uid, '')=?) DESC, id LIMIT 1`,
      req.ownerId, id(b.team_id), b.kind ?? src?.kind ?? 'practice', str(b.date), (b.is_game ?? src?.is_game) ? 1 : 0, uid, uid, str(b.title), uid, uid,
    );
    if (blank && uid && !blank.event_uid) run('UPDATE plans SET event_uid=? WHERE id=?', uid, blank.id);
    if (blank && !src) return res.json(planOut(blank));
    if (blank && src.id !== blank.id) {
      // Started from a template or an earlier practice: its items go into the blank one already there.
      tx(() => {
        let items = planOut(src).items;
        if (src.is_template || src.team_id !== blank.team_id) items = items.map((it) => ({ ...it, player_notes: [], groups: it.groups.map((g) => ({ ...g, members: [] })) }));
        writeItems(blank.id, items, req.ownerId);
        run('UPDATE plans SET updated_at=CURRENT_TIMESTAMP WHERE id=?', blank.id);
      });
      return res.json(planOut(get('SELECT * FROM plans WHERE id=?', blank.id)));
    }
  }
  const newId = tx(() => {
    const r = run(
      `INSERT INTO plans (owner_id, team_id, kind, title, date, start_time, location, intro_html, is_template, assigned_json, is_game, notes, print_notes, event_uid, notes_html)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      req.ownerId, id(b.team_id), b.kind ?? src?.kind ?? 'practice', str(b.title ?? src?.title),
      str(b.date ?? ''), str(b.start_time ?? src?.start_time ?? '17:30'), str(b.location ?? src?.location),
      str(src?.intro_html), b.is_template ? 1 : 0, '[]', (b.is_game ?? src?.is_game) ? 1 : 0,
      str(src?.notes), src?.print_notes === 0 ? 0 : 1, uid, str(src?.notes_html),
    );
    const planId = Number(r.lastInsertRowid);
    if (src) {
      let items = planOut(src).items;
      // A template or a copy for another team must not carry player assignments over.
      if (b.is_template || src.team_id !== id(b.team_id)) {
        items = items.map((it) => ({ ...it, player_notes: [], groups: it.groups.map((g) => ({ ...g, members: [] })) }));
      }
      writeItems(planId, items, req.ownerId);
    }
    return planId;
  });
  res.json(planOut(get('SELECT * FROM plans WHERE id=?', newId)));
});
// Whether a plan's notes go on its printed sheet: chosen on the print page, and remembered for the plan.
app.put('/api/plans/:id/print-notes', (req, res) => {
  const p = ownPlan(req, req.params.id);
  if (!p) return notFound(res);
  run('UPDATE plans SET print_notes=? WHERE id=?', req.body.on === false ? 0 : 1, p.id);
  res.json({ ok: true });
});
app.put('/api/plans/:id', (req, res) => {
  const p = ownPlan(req, req.params.id);
  if (!p) return notFound(res);
  const b = req.body;
  tx(() => {
    run(
      `UPDATE plans SET title=?, date=?, start_time=?, location=?, intro_html=?, assigned_json=?, is_game=?, notes=?, notes_html=?, print_notes=?, due_date=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`,
      str(b.title), str(b.date), str(b.start_time, '17:30'), str(b.location), str(b.intro_html),
      JSON.stringify((Array.isArray(b.assigned) ? b.assigned : []).map(Number)), b.is_game ? 1 : 0,
      str(b.notes).slice(0, 20000),
      // Kept as it was when a save does not send it: a page opened before this was added knows nothing of it.
      b.notes_html === undefined ? (p.notes_html ?? '') : str(b.notes_html).slice(0, 60000),
      b.print_notes === false ? 0 : 1,
      // Kept as it was when a save does not send it, and only ever a date.
      b.due_date === undefined ? (p.due_date ?? '') : /^\d{4}-\d{2}-\d{2}$/.test(String(b.due_date)) ? String(b.due_date) : '', p.id,
    );
    // The game side is only touched when it is sent. Anything that saves a plan without it (changing
    // the date from the dashboard, say) leaves it exactly as it was.
    if (b.game && typeof b.game === 'object' && !Array.isArray(b.game)) {
      const json = JSON.stringify(b.game);
      if (json.length <= 200000) run('UPDATE plans SET game_json=? WHERE id=?', json, p.id);
    }
    writeItems(p.id, b.items, req.ownerId);
    // A practice with something in it makes an empty one for the same day, time and team redundant:
    // it is usually a blank that was started and left. Removing it stops the day showing twice.
    if (!p.is_template && str(b.date) && Array.isArray(b.items) && b.items.length > 0)
      run(
        `DELETE FROM plans WHERE owner_id=? AND team_id=? AND kind=? AND date=? AND start_time=? AND is_game=? AND is_template=0 AND id<>?
           AND COALESCE(notes, '')='' AND COALESCE(game_json, '{}') IN ('{}', '') AND NOT EXISTS (SELECT 1 FROM plan_items i WHERE i.plan_id=plans.id)
           AND COALESCE(event_uid, '') IN ('', ?)`,
        req.ownerId, p.team_id, p.kind, str(b.date), str(b.start_time, '17:30'), b.is_game ? 1 : 0, p.id, p.event_uid || '',
      );
  });
  res.json(planOut(get('SELECT * FROM plans WHERE id=?', p.id)));
});
// Tells the team about a game as it now stands: who it is against, when and where, and what the coaches wrote for parents.
app.post('/api/plans/:id/notify', (req, res) => {
  const p = ownPlan(req, req.params.id);
  const team = p && get('SELECT * FROM teams WHERE id=?', p.team_id);
  if (!team || !p.is_game || p.is_template) return notFound(res);
  const g = parse(p.game_json, {}) || {};
  const clock = (t) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
    return m ? `${Number(m[1]) % 12 || 12}:${m[2]} ${Number(m[1]) < 12 ? 'AM' : 'PM'}` : '';
  };
  const day = /^\d{4}-\d{2}-\d{2}$/.test(p.date || '') ? new Date(`${p.date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) : '';
  const opponent = str(g.opponent).trim();
  const versus = opponent ? `${g.side === 'away' ? 'at' : 'vs.'} ${opponent}` : '';
  const side = { home: 'Home game', away: 'Away game', neutral: 'Neutral site' }[g.side] || '';
  const lines = [
    [versus || str(p.title).trim(), side].filter(Boolean).join(' · '),
    [day, clock(g.arrive) && `arrive by ${clock(g.arrive)}`, clock(p.start_time) ? `starts ${clock(p.start_time)}` : 'all day'].filter(Boolean).join(', '),
    str(p.location).trim() && `Where: ${str(p.location).trim()}`,
    str(g.uniform).trim() && `Uniform: ${str(g.uniform).trim()}`,
    str(g.bring).trim() && `Bring: ${str(g.bring).trim()}`,
    str(g.parent_notes).trim() && `\n${str(g.parent_notes).trim()}`,
  ].filter(Boolean);
  const message = { title: `Game update: ${str(p.title).trim() || versus || 'game'}`.slice(0, 120), body: lines.join('\n') };
  // Asked only what would be sent, and to whom: nothing goes out.
  if (req.body.preview === true) return res.json({ ...message, to: gameAudience(team) });
  const problem = announceGame(team, req.user, message);
  if (problem) return res.status(400).json({ error: problem });
  res.json({ ok: true });
});

app.delete('/api/plans/:id', (req, res) => {
  // With `event`, the calendar event the plan was made for comes off the schedule with it, or it would only show again as something not planned yet.
  // Only that one: anything else on the calendar that day, or the day a practice was moved from, is not this plan's to take away.
  const plan = str(req.query.event) === '1' ? get("SELECT * FROM plans WHERE id=? AND owner_id=? AND is_template=0 AND kind='practice'", id(req.params.id), req.ownerId) : null;
  if (plan?.team_id && plan.event_uid) {
    const ev = all("SELECT * FROM events WHERE team_id=? AND uid=? AND hidden=0 AND uid NOT LIKE 'league-%'", plan.team_id, plan.event_uid).find((e) => keepsEvent(plan, e));
    if (ev) {
      run('UPDATE events SET hidden=1 WHERE id=?', ev.id);
      countFileEvents(plan.team_id);
    }
  }
  run('DELETE FROM plans WHERE id=? AND owner_id=?', id(req.params.id), req.ownerId);
  res.json({ ok: true });
});

// --- Discussion on a plan ---------------------------------------------------
// The team's owner and everyone the team is shared with can talk about one practice. Reading and
// writing here needs no permission to change the plan itself: see the gate in server/staff.js.
const planPostsOut = (req, plan) => {
  const rows = all('SELECT p.*, u.name FROM plan_posts p JOIN users u ON u.id=p.user_id WHERE p.plan_id=? ORDER BY p.id', plan.id);
  // The owner, or a helper who manages the team, can remove anyone's message.
  const moderator = !req.staff || req.staff.perms.manage;
  const under = new Map();
  for (const r of rows) if (r.parent_id) under.set(r.parent_id, [...(under.get(r.parent_id) ?? []), r]);
  const tree = (r) => ({
    id: r.id, body: r.body, created_at: r.created_at, by: r.name, by_id: r.user_id, mine: r.user_id === req.user.id,
    can_delete: r.user_id === req.user.id || moderator, parent_id: r.parent_id ?? null, edited_at: r.edited_at ?? null, replies: (under.get(r.id) ?? []).map(tree),
  });
  // Newest conversation first; inside one, replies in the order they were written.
  return rows.filter((r) => !r.parent_id).reverse().map(tree);
};
/** Everyone who works on a plan's team: the owner of its workspace, and the people the team is shared with. */
const coachesOf = (plan) => [
  ...all("SELECT user_id FROM memberships WHERE owner_id=? AND role='owner'", plan.owner_id),
  ...all('SELECT user_id FROM team_staff WHERE team_id=?', plan.team_id),
].map((r) => r.user_id);
/** Who works on a plan: the team's owner, then everyone the team is shared with, and whether each may change plans. */
app.get('/api/plans/:id/collaborators', (req, res) => {
  const plan = ownPlan(req, req.params.id);
  if (!plan) return notFound(res);
  const owners = all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.owner_id=? AND m.role='owner' ORDER BY u.id", plan.owner_id);
  const staff = all('SELECT u.id, u.name, s.title, s.perms_json FROM team_staff s JOIN users u ON u.id=s.user_id WHERE s.team_id=? ORDER BY u.name COLLATE NOCASE', plan.team_id);
  const perms = (json) => {
    try {
      return JSON.parse(json) || {};
    } catch {
      return {};
    }
  };
  res.json([
    ...owners.map((u) => ({ id: u.id, name: u.name, role: 'Owner', owner: true, can_edit: true, you: u.id === req.user.id })),
    ...staff.map((u) => ({ id: u.id, name: u.name, role: u.title || 'Coach', owner: false, can_edit: !!perms(u.perms_json).plans, you: u.id === req.user.id })),
  ]);
});
app.get('/api/plans/:id/posts', (req, res) => {
  const plan = ownPlan(req, req.params.id);
  if (!plan) return notFound(res);
  res.json(planPostsOut(req, plan));
});
app.post('/api/plans/:id/posts', (req, res) => {
  const plan = ownPlan(req, req.params.id);
  if (!plan) return notFound(res);
  const body = str(req.body.body).slice(0, 4000).trim();
  if (!body) return res.status(400).json({ error: 'Write something first.' });
  const parent = req.body.parent_id ? get('SELECT id FROM plan_posts WHERE id=? AND plan_id=?', id(req.body.parent_id), plan.id) : null;
  if (req.body.parent_id && !parent) return res.status(404).json({ error: 'The message you are replying to has been deleted.' });
  const postId = run('INSERT INTO plan_posts (plan_id, user_id, parent_id, body) VALUES (?,?,?,?)', plan.id, req.user.id, parent?.id ?? null, body).lastInsertRowid;
  // Every other coach on the team hears about it in their Messages.
  const team = get('SELECT name FROM teams WHERE id=?', plan.team_id);
  const what = plan.kind === 'homework' ? 'homework' : 'practice';
  const label = [plan.title || (what === 'homework' ? 'Homework' : 'Practice'), plan.date].filter(Boolean).join(', ');
  const coaches = [...new Set(coachesOf(plan))].filter((u) => u !== req.user.id);
  // Someone named with "@" is told they were mentioned, not just that there is something new.
  const named = new Set(mentionedIn(body, coaches.map((u) => ({ id: u, name: get('SELECT name FROM users WHERE id=?', u)?.name }))).map((p) => p.id));
  const link = `/go/plan/${plan.team_id}/${plan.id}?post=${postId}`;
  for (const userId of coaches)
    if (named.has(userId)) mention(userId, { by: req.user.name, where: `about a ${what} for ${team?.name ?? 'your team'}`, body: `${label}: ${body}`, ref: `plan-${plan.id}`, link, base: publicBase(req) });
    else
      notify(userId, {
        kind: 'plan-post', ref: `plan-${plan.id}`, link,
        title: `${req.user.name} ${parent ? 'replied' : 'wrote'} about a ${what} for ${team?.name ?? 'your team'}`,
        body: `${label}: ${body.length > 140 ? `${body.slice(0, 140)}…` : body}`,
      });
  res.json(planPostsOut(req, plan));
});
/** The writer changes what their own message says. */
app.put('/api/plans/:id/posts/:postId', (req, res) => {
  const plan = ownPlan(req, req.params.id);
  const post = plan && get('SELECT * FROM plan_posts WHERE id=? AND plan_id=?', id(req.params.postId), plan.id);
  if (!post) return notFound(res);
  if (post.user_id !== req.user.id) return res.status(403).json({ error: 'Only the person who wrote a message can change it.' });
  const body = str(req.body.body).slice(0, 4000).trim();
  if (!body) return res.status(400).json({ error: 'Write something first.' });
  if (body !== post.body) {
    run("UPDATE plan_posts SET body=?, edited_at=datetime('now') WHERE id=?", body, post.id);
    // Someone named for the first time in the new words is told.
    const coaches = [...new Set(coachesOf(plan))].filter((u) => u !== req.user.id).map((u) => ({ id: u, name: get('SELECT name FROM users WHERE id=?', u)?.name }));
    const before = new Set(mentionedIn(post.body, coaches).map((p) => p.id));
    const team = get('SELECT name FROM teams WHERE id=?', plan.team_id);
    const what = plan.kind === 'homework' ? 'homework' : 'practice';
    for (const p of mentionedIn(body, coaches))
      if (!before.has(p.id))
        mention(p.id, { by: req.user.name, where: `about a ${what} for ${team?.name ?? 'your team'}`, body, ref: `plan-${plan.id}`, link: `/go/plan/${plan.team_id}/${plan.id}?post=${post.id}`, base: publicBase(req) });
  }
  res.json(planPostsOut(req, plan));
});
app.delete('/api/plans/:id/posts/:postId', (req, res) => {
  const plan = ownPlan(req, req.params.id);
  const post = plan && get('SELECT * FROM plan_posts WHERE id=? AND plan_id=?', id(req.params.postId), plan.id);
  if (!post) return notFound(res);
  if (post.user_id !== req.user.id && req.staff && !req.staff.perms.manage) return res.status(403).json({ error: 'Only the person who wrote it, or someone who manages this team, can delete a message.' });
  // Its replies go with it, and the replies to those.
  run(
    `WITH RECURSIVE thread(id) AS (SELECT ? UNION ALL SELECT c.id FROM plan_posts c JOIN thread t ON c.parent_id=t.id)
     DELETE FROM plan_posts WHERE id IN (SELECT id FROM thread)`,
    post.id,
  );
  res.json(planPostsOut(req, plan));
});

// --- Plan import ----------------------------------------------------------
// No API key: analysis runs through the Claude Code program on this computer, or the coach
// pastes a reply from claude.ai. An API key saved by an earlier version is no longer used, so remove it.
run("DELETE FROM settings WHERE key='anthropic_api_key'");

const importContext = (req, teamId) => {
  const team = ownTeam(req, teamId);
  if (!team) return null;
  return {
    sport: get('SELECT name FROM sports WHERE id=?', team.sport_id)?.name || 'Unknown',
    tagNames: all('SELECT name FROM tags WHERE owner_id=? AND sport_id=? ORDER BY name', req.ownerId, team.sport_id).map((t) => t.name),
  };
};
const importFail = (res, e) => {
  if (e instanceof ImportError) return res.status(e.status).json({ error: e.message });
  console.error(e);
  return res.status(500).json({ error: 'The import failed unexpectedly. Check the Dime Coach console window for details.' });
};

// Plan import is granted per user by the system administrator.
app.use('/api/ai', requireImport);
app.get('/api/ai/status', async (_req, res) => res.json(await claudeStatus()));
// Automatic: Claude Code on this computer reads the upload.
app.post('/api/ai/import-plan', async (req, res) => {
  const ctx = importContext(req, req.body.team_id);
  if (!ctx) return res.status(400).json({ error: 'Unknown team' });
  try {
    res.json(await analyzePlan({ source: req.body.source, ...ctx }));
  } catch (e) {
    importFail(res, e);
  }
});
// Manual: the prompt to paste into claude.ai, and a check of the reply pasted back.
app.get('/api/ai/prompt', (req, res) => {
  const ctx = importContext(req, req.query.team_id);
  if (!ctx) return res.status(400).json({ error: 'Unknown team' });
  res.json({ prompt: manualPrompt(ctx.sport, ctx.tagNames) });
});
app.post('/api/ai/parse-draft', (req, res) => {
  try {
    res.json(parseDraft(req.body.reply));
  } catch (e) {
    importFail(res, e);
  }
});

app.use('/api', (_req, res) => notFound(res));
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

// --- Static client --------------------------------------------------------
const dist = path.join(root, 'dist');
if (fs.existsSync(dist)) {
  // The page itself is sent from here, not as a plain file: the picture a pasted link shows needs its full address.
  app.use(express.static(dist, { index: false }));
  const shell = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  app.use((req, res) => {
    const base = String(process.env.PP_PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || publicBase(req)).replace(/\/+$/, '');
    // An address that is not plainly one is left out, and the picture's address stays as written.
    const page = /^https?:\/\/[a-z0-9.:[\]-]+$/i.test(base) ? shell.replace('content="/media/', `content="${base}/media/`) : shell;
    res.type('html').set('Cache-Control', 'no-cache').send(page);
  });
}

const port = Number(process.env.PORT) || 4780;
const host = process.env.HOST || '127.0.0.1';
// Everything has added its columns by now: from here a deleted team is out of sight everywhere.
hideDeletedTeams();
watchDeletedTeams();
app.listen(port, host, () => console.log(`Dime Coach is running at http://localhost:${port}`));
