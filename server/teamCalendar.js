// A team's schedule as a calendar anyone on the team can subscribe to from their own calendar app
// (Google, Apple, Outlook). A calendar app cannot sign in, so each person's link carries a long
// secret of its own in place of a sign-in. What the link gives is worked out afresh each time it
// is read: what that person may see of the team's schedule today, and nothing once they have left.
import crypto from 'node:crypto';
import { db, get, run } from './db.js';
import { validZone } from './calendar.js';
import { followOf, scheduleFor, slugOf } from './family.js';
import { coachesOfTeam } from './inbox.js';
import { orgAccess } from './orgs.js';
import { publicBase } from './invites.js';

db.exec(`CREATE TABLE IF NOT EXISTS team_calendar_links (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  team_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, team_id)
)`);

const PREVIEW = /^preview__/;
const newToken = () => crypto.randomBytes(24).toString('base64url');
/** The person's link to a team's calendar, made the first time it is asked for. */
function tokenFor(userId, teamId, fresh = false) {
  if (fresh) run('DELETE FROM team_calendar_links WHERE user_id=? AND team_id=?', userId, teamId);
  const have = get('SELECT token FROM team_calendar_links WHERE user_id=? AND team_id=?', userId, teamId);
  if (have) return have.token;
  const token = newToken();
  run('INSERT INTO team_calendar_links (token, user_id, team_id, created_at) VALUES (?,?,?,?)', token, userId, teamId, new Date().toISOString());
  return token;
}
const linkOut = (req, token) => ({ url: `${publicBase(req)}/api/public/calendar/${token}.ics` });
/** The team's time zone is what makes "5:30" the same moment in every calendar app. Whoever asks for a link first tells it, where the team has none. */
function keepZone(req, team) {
  const zone = validZone(req.query?.tz || req.body?.tz);
  if (zone && !team.time_zone) run('UPDATE teams SET time_zone=? WHERE id=?', zone, team.id);
}

// --- The calendar itself ----------------------------------------------------------
const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
/** A line of a calendar file is at most 75 bytes: a longer one carries on, on lines that begin with a space. */
function fold(line) {
  const out = [];
  let part = '';
  let size = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (size + n > 73) {
      out.push(part);
      part = ' ';
      size = 1;
    }
    part += ch;
    size += n;
  }
  out.push(part);
  return out.join('\r\n');
}
const minutesOf = (clock) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(clock || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const pad = (n) => String(n).padStart(2, '0');
/** "5:15 PM", from "17:15". */
const sayClock = (clock) => {
  const m = minutesOf(clock);
  if (m === null) return '';
  const h = Math.floor(m / 60);
  return `${h % 12 || 12}:${pad(m % 60)} ${h < 12 ? 'AM' : 'PM'}`;
};
/** A day some days after another, as "20261201". */
const dayAfter = (date, days) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10).replace(/-/g, '');
};
/** A moment on the team's clock: a day, and minutes into it, which may run past midnight. */
const stamp = (date, minutes) => `${dayAfter(date, Math.floor(minutes / 1440))}T${pad(Math.floor((minutes % 1440) / 60))}${pad(minutes % 60)}00`;

/** The team's days as the text of a calendar file. `page` is where to read more: it closes each day's notes. */
export function calendarText(team, days, page) {
  const zone = validZone(team.time_zone);
  const at = zone ? `;TZID=${zone}` : '';
  const now = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dime Coach//Team schedule//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${esc(team.name)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  if (zone) lines.push(`X-WR-TIMEZONE:${zone}`);
  for (const d of days) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) continue;
    lines.push('BEGIN:VEVENT', `UID:${d.key}-team${team.id}@dimecoach`, `DTSTAMP:${now}`);
    const start = minutesOf(d.start_time);
    if (start === null) lines.push(`DTSTART;VALUE=DATE:${dayAfter(d.date, 0)}`, `DTEND;VALUE=DATE:${dayAfter(d.date, 1)}`);
    else {
      let end = minutesOf(d.end_time);
      // With no end written down, a game is given an hour and a half and anything else an hour.
      if (end === null) end = start + (d.kind === 'game' ? 90 : 60);
      else if (end <= start) end += 1440;
      lines.push(`DTSTART${at}:${stamp(d.date, start)}`, `DTEND${at}:${stamp(d.date, end)}`);
    }
    // In a calendar that holds a family's whole life, a bare "Practice" does not say whose.
    lines.push(`SUMMARY:${esc(String(d.title).toLowerCase().includes(String(team.name).toLowerCase()) ? d.title : `${team.name}: ${d.title}`)}`);
    if (d.location) lines.push(`LOCATION:${esc(d.location)}`);
    const about = [
      d.info?.arrive && `Arrive by ${sayClock(d.info.arrive) || d.info.arrive}`,
      d.info?.uniform && `Uniform: ${d.info.uniform}`,
      d.info?.bring && `Bring: ${d.info.bring}`,
      d.info?.notes && `\n${d.info.notes}`,
      `\n${page}`,
    ].filter(Boolean).join('\n').trim();
    lines.push(`DESCRIPTION:${esc(about)}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/**
 * What the holder of a link may see of the team's schedule right now. A coach of the team sees all
 * of it. A parent, relative or friend sees what the coaches have opened to their kind, which is
 * nothing at all when the schedule is shut to them. Someone no longer with the team sees nothing.
 */
function daysFor(link) {
  const team = get('SELECT * FROM teams WHERE id=?', link.team_id);
  const user = get("SELECT * FROM users WHERE id=? AND status='active'", link.user_id);
  if (!team || !user) return null;
  if (coachesOfTeam(team).some((c) => c.id === user.id) || orgAccess(user, team.id)) return { team, coach: true, days: scheduleFor(team, { games: true, practices: false }) };
  const f = followOf(user.id, team.id);
  if (!f || f.kind === 'guest') return { team, days: [] };
  return { team, days: f.can.schedule ? scheduleFor(team, f.can) : [] };
}

/** The calendar itself, read by calendar apps with no sign-in: so it is mounted ahead of sign-in. */
export function mountTeamCalendarPublic(app) {
  app.get('/api/public/calendar/:file', (req, res) => {
    const token = String(req.params.file || '').replace(/\.ics$/i, '');
    const link = /^[\w-]{20,}$/.test(token) ? get('SELECT * FROM team_calendar_links WHERE token=?', token) : null;
    const found = link && daysFor(link);
    if (!found) return res.status(404).type('text/plain').send('This calendar link is no longer in use.');
    res.set('Cache-Control', 'private, max-age=600');
    // Not for search engines, should a link ever be left where one can read it.
    res.set('X-Robots-Tag', 'noindex');
    res.type('text/calendar; charset=utf-8').send(calendarText(found.team, found.days, found.coach ? `${publicBase(req)}/practices` : `${publicBase(req)}/portal/${slugOf(found.team)}`));
  });
}

/** Getting a link, and swapping it for a new one: for a team's coaches, and for its parents, family and friends. */
export function mountTeamCalendar(app) {
  // A coach. The team is one they run: mountStaff has already put a shared team's workspace in place.
  const coached = (req, res) => {
    const team = get('SELECT * FROM teams WHERE id=? AND owner_id=?', Number(req.params.id), req.ownerId);
    if (!team) res.status(404).json({ error: 'Not found' });
    return team;
  };
  app.get('/api/teams/:id/calendar-link', (req, res) => {
    const team = coached(req, res);
    if (!team) return;
    keepZone(req, team);
    res.json(linkOut(req, tokenFor(req.user.id, team.id)));
  });
  app.post('/api/teams/:id/calendar-link/reset', (req, res) => {
    const team = coached(req, res);
    if (team) res.json(linkOut(req, tokenFor(req.user.id, team.id, true)));
  });
  // A parent, relative or friend. A coach looking at a preview of the team's page is shown a link that leads nowhere.
  const followed = (req, res) => {
    if (PREVIEW.test(req.params.id)) {
      res.json({ url: `${publicBase(req)}/api/public/calendar/sample.ics`, preview: true });
      return null;
    }
    const f = followOf(req.user.id, req.params.id);
    if (!f || f.kind === 'guest' || !f.can.schedule) {
      res.status(404).json({ error: 'The schedule of this team is not open to you.' });
      return null;
    }
    return f;
  };
  app.get('/api/family/teams/:id/calendar-link', (req, res) => {
    const f = followed(req, res);
    if (!f) return;
    keepZone(req, f.team);
    res.json(linkOut(req, tokenFor(req.user.id, f.team.id)));
  });
  app.post('/api/family/teams/:id/calendar-link/reset', (req, res) => {
    const f = followed(req, res);
    if (f) res.json(linkOut(req, tokenFor(req.user.id, f.team.id, true)));
  });
}
