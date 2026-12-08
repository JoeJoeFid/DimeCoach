// Resources: one searchable place for every link, picture and video in a workspace.
//
// Two things feed the list:
//   1. Resources saved directly (the resources table): a link, or an uploaded picture or video, with a title.
//   2. Everything already attached to drills, plays and practice items, gathered on the fly.
// The same link (by address) or file (by id) appears once, with a note of everywhere it is used.
import { all, db, get, run, tx } from './db.js';
import { cleanLinks, deleteUpload } from './images.js';
import { thumbStates } from './linkThumbs.js';
import { mailerStatus, sendMail } from './mailer.js';
import { notify } from './notices.js';

// Which teams a resource belongs to. A coach of three sports keeps each team's material apart:
// a resource filed under teams shows for those teams, and one filed under none shows for every
// team in the account. It is named by its key, since one that is only attached to a drill has no
// row of its own. A row with team 0 says "every team", for one that would otherwise follow where it is used.
db.exec(`CREATE TABLE IF NOT EXISTS resource_teams (
  owner_id INTEGER NOT NULL, res_key TEXT NOT NULL, team_id INTEGER NOT NULL,
  PRIMARY KEY (owner_id, res_key, team_id)
);`);

const parse = (s, d) => {
  try {
    const v = JSON.parse(s);
    return v ?? d;
  } catch {
    return d;
  }
};
const list = (v) => (Array.isArray(v) ? v : []);
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

/** Everything attached somewhere in this workspace, as flat rows of {kind, url | file_id, label, use}. */
export function attachments(ownerId) {
  const found = [];
  // `teams` is who the thing it is attached to belongs to: the teams of a drill's or a play's sport, or a practice's own team.
  const take = (use, { images, videos, links }, teams = []) => {
    for (const im of list(images)) found.push({ kind: 'image', file_id: Number(im.id), label: str(im.caption, 200), use, teams });
    for (const v of list(videos)) found.push({ kind: 'video', file_id: Number(v.id), label: str(v.caption, 200), use, teams });
    for (const l of list(links)) found.push({ kind: 'link', url: String(l.url), label: str(l.label, 200), use, teams });
  };
  const teams = all('SELECT id, sport_id, play_sport_id FROM teams WHERE owner_id=?', ownerId);
  const ofSport = (sportId) => teams.filter((t) => t.sport_id === sportId).map((t) => t.id);
  const ofPlaySport = (sportId) => teams.filter((t) => (t.play_sport_id || t.sport_id) === sportId).map((t) => t.id);
  for (const d of all('SELECT id, name, sport_id, images_json, extras_json FROM drills WHERE owner_id=?', ownerId)) {
    const extras = parse(d.extras_json, {});
    take({ type: 'drill', id: d.id, name: d.name }, { images: parse(d.images_json, []), videos: extras.videos, links: extras.links }, ofSport(d.sport_id));
  }
  for (const p of all('SELECT id, name, sport_id, attachments_json FROM plays WHERE owner_id=?', ownerId)) {
    take({ type: 'play', id: p.id, name: p.name }, parse(p.attachments_json, {}), ofPlaySport(p.sport_id));
  }
  const items = all(
    `SELECT i.title, i.images_json, i.extras_json, p.id AS plan_id, p.team_id, p.title AS plan_title, p.date, p.kind, p.is_template
     FROM plan_items i JOIN plans p ON p.id = i.plan_id
     WHERE p.owner_id=? AND (i.images_json <> '[]' OR i.extras_json <> '{}')`,
    ownerId,
  );
  for (const it of items) {
    const extras = parse(it.extras_json, {});
    const where = it.is_template ? `template "${it.plan_title}"` : `${it.kind === 'homework' ? 'homework' : 'practice'} ${it.date}`;
    take({ type: 'practice', id: it.plan_id, name: `${it.title || 'Untitled item'} (${where})` }, { images: parse(it.images_json, []), videos: extras.videos, links: extras.links }, it.team_id ? [it.team_id] : []);
  }
  return found;
}

/** The merged list the Resources page and the pickers show. */
export function resourceList(ownerId) {
  const byKey = new Map();
  const entry = (kind, key, init) => {
    if (!byKey.has(key)) byKey.set(key, { key, kind, title: '', url: '', file_id: null, resource_id: null, created_at: '', uses: [], tag_ids: [], team_ids: [], ...init });
    return byKey.get(key);
  };
  /** For each one, the teams of the things it is attached to. */
  const used = new Map();
  // Saved resources first, so their titles win.
  for (const r of all('SELECT * FROM resources WHERE owner_id=? ORDER BY id DESC', ownerId)) {
    const key = r.kind === 'link' ? `link:${r.url}` : `file:${r.file_id}`;
    const e = entry(r.kind, key, { url: r.url, file_id: r.file_id });
    if (e.resource_id === null) Object.assign(e, { resource_id: r.id, title: r.title, created_at: r.created_at });
  }
  for (const a of attachments(ownerId)) {
    const key = a.kind === 'link' ? `link:${a.url}` : `file:${a.file_id}`;
    const e = entry(a.kind, key, { url: a.url || '', file_id: a.file_id ?? null });
    if (!e.title && a.label) e.title = a.label;
    if (!e.uses.some((u) => u.type === a.use.type && u.id === a.use.id && u.name === a.use.name)) e.uses.push(a.use);
    for (const t of a.teams) (used.get(key) || used.set(key, new Set()).get(key)).add(t);
  }
  // The teams each one belongs to. Filed by a coach, that is the answer: team 0 there means every
  // team. One saved here and never filed is every team's, which is how all of them began. One that
  // is only attached to something belongs with the teams of what it is attached to.
  const filed = new Map();
  for (const t of all('SELECT res_key, team_id FROM resource_teams WHERE owner_id=? ORDER BY team_id', ownerId)) (filed.get(t.res_key) || filed.set(t.res_key, []).get(t.res_key)).push(t.team_id);
  const live = new Set(all('SELECT id FROM teams WHERE owner_id=?', ownerId).map((t) => t.id));
  for (const e of byKey.values()) {
    const mine = filed.get(e.key);
    if (mine) e.team_ids = mine.includes(0) ? [] : mine.filter((id) => live.has(id));
    else if (e.resource_id === null) e.team_ids = [...(used.get(e.key) || [])].filter((id) => live.has(id)).sort((a, b) => a - b);
  }
  // The categories each one is filed under.
  for (const t of all('SELECT res_key, tag_id FROM resource_tags WHERE owner_id=? ORDER BY tag_id', ownerId)) byKey.get(t.res_key)?.tag_ids.push(t.tag_id);
  const out = [];
  const thumbs = thumbStates(ownerId);
  for (const e of byKey.values()) {
    // Whether a small preview picture is kept for this link: 'ok', 'none', or null when nobody has looked yet.
    if (e.kind === 'link') e.thumb = thumbs.get(e.url) ?? null;
    if (e.kind !== 'link') {
      // Skip references to files that no longer exist or belong to someone else.
      const f = get('SELECT mime, created_at FROM images WHERE id=? AND owner_id=?', e.file_id, ownerId);
      if (!f || !f.mime.startsWith(e.kind + '/')) continue;
      if (!e.created_at) e.created_at = f.created_at;
    }
    if (!e.title) e.title = e.kind === 'link' ? hostOf(e.url) : e.uses[0] ? `${e.kind === 'image' ? 'Picture' : 'Video'} from ${e.uses[0].name}` : e.kind === 'image' ? 'Picture' : 'Video';
    out.push(e);
  }
  return out.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
}

/** Whether a resource shows for a team: it is filed under that team, or under none. */
export const forTeam = (r, teamId) => r.team_ids.length === 0 || r.team_ids.includes(teamId);
/**
 * The list as the caller may see it. The account's own coach gets all of it, and the page shows
 * one team's at a time. Someone a single team was shared with gets that team's and no other's.
 */
const listFor = (req) => (req.staff ? resourceList(req.ownerId).filter((r) => forTeam(r, req.staff.teamId)) : resourceList(req.ownerId));
/** Files a resource under teams: the whole set for it. None means every team. */
function fileUnder(ownerId, key, teamIds) {
  run('DELETE FROM resource_teams WHERE owner_id=? AND res_key=?', ownerId, key);
  for (const id of teamIds.length ? teamIds : [0]) run('INSERT INTO resource_teams (owner_id, res_key, team_id) VALUES (?,?,?)', ownerId, key, id);
}
/** The team a new resource is filed under: the one the page it was added from is about. None when it is not one of this account's. */
const teamFor = (req) => {
  const id = req.staff ? req.staff.teamId : Number(req.body.team_id);
  return id && get('SELECT id FROM teams WHERE id=? AND owner_id=?', id, req.ownerId) ? id : 0;
};

/** Writes a link's name onto every drill, play and practice item that carries the link, so it has one name everywhere. */
function relabel(ownerId, url, title) {
  // The links of one row, renamed: null when none of them is this link, or all already say so.
  const renamed = (links) => {
    let changed = false;
    const out = list(links).map((l) => {
      if (String(l?.url) !== url || l.label === title) return l;
      changed = true;
      return { ...l, label: title };
    });
    return changed ? out : null;
  };
  for (const d of all("SELECT id, extras_json FROM drills WHERE owner_id=? AND extras_json <> '{}'", ownerId)) {
    const extras = parse(d.extras_json, {});
    const links = renamed(extras.links);
    if (links) run('UPDATE drills SET extras_json=? WHERE id=?', JSON.stringify({ ...extras, links }), d.id);
  }
  for (const p of all('SELECT id, attachments_json FROM plays WHERE owner_id=?', ownerId)) {
    const a = parse(p.attachments_json, {});
    const links = renamed(a.links);
    if (links) run('UPDATE plays SET attachments_json=? WHERE id=?', JSON.stringify({ ...a, links }), p.id);
  }
  for (const it of all("SELECT i.id, i.extras_json FROM plan_items i JOIN plans p ON p.id = i.plan_id WHERE p.owner_id=? AND i.extras_json <> '{}'", ownerId)) {
    const extras = parse(it.extras_json, {});
    const links = renamed(extras.links);
    if (links) run('UPDATE plan_items SET extras_json=? WHERE id=?', JSON.stringify({ ...extras, links }), it.id);
  }
}

/**
 * Names a resource, however it came to be in the list. One that is only attached to a drill has
 * no row of its own, so it is given one to keep the name in. A link's name also goes onto the
 * drills, plays and practice items that carry it. A picture's or a video's caption there is left
 * alone: it is printed on the sheet, and says what that drill wants said.
 * Gives back the id of its row.
 */
function nameResource(ownerId, r, title) {
  let id = r.resource_id;
  if (id) run('UPDATE resources SET title=? WHERE id=?', title, id);
  else if (r.kind === 'link') id = Number(run("INSERT INTO resources (owner_id, kind, title, url) VALUES (?,'link',?,?)", ownerId, title, r.url).lastInsertRowid);
  else id = Number(run('INSERT INTO resources (owner_id, kind, title, file_id) VALUES (?,?,?,?)', ownerId, r.kind, title, r.file_id).lastInsertRowid);
  if (r.kind === 'link' && title) relabel(ownerId, r.url, title);
  return id;
}

// How many links one import can bring in.
const MAX_IMPORT = 500;

// Sending a link to other coaches by email: at most this many addresses in one go, and this many in an hour.
const MAX_AT_ONCE = 20;
const SEND_LIMIT = 40;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const sends = new Map();
const sentLately = (userId) => (sends.get(userId) || []).filter((t) => Date.now() - t < 3600_000);

/**
 * Who the caller can pick to share with: the coaches of the teams in this workspace, then the
 * members of the caller's communities. Each person once, and never the caller.
 */
function peopleFor(req) {
  const seen = new Set([req.user.id]);
  const out = [];
  const add = (rows, where) => {
    for (const r of rows) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      out.push({ id: r.id, name: r.name, where });
    }
  };
  add(
    [
      ...all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.owner_id=? AND m.role='owner'", req.ownerId),
      ...all('SELECT DISTINCT u.id, u.name FROM team_staff s JOIN teams t ON t.id=s.team_id JOIN users u ON u.id=s.user_id WHERE t.owner_id=? ORDER BY u.name COLLATE NOCASE', req.ownerId),
    ],
    'On your teams',
  );
  const mine = all("SELECT c.id, c.name FROM communities c JOIN community_members cm ON cm.community_id=c.id WHERE cm.user_id=? AND cm.status='active' ORDER BY c.name COLLATE NOCASE", req.user.id);
  for (const c of mine)
    add(all("SELECT u.id, u.name FROM community_members cm JOIN users u ON u.id=cm.user_id WHERE cm.community_id=? AND cm.status='active' ORDER BY u.name COLLATE NOCASE", c.id), c.name);
  return out;
}

export function mountResources(app) {
  // Shares a link with coaches: the ones picked from the list, and any addresses typed. Each gets
  // an email where email is set up, and someone picked also gets a message in Dime Coach.
  // Pictures and videos are private files, so they are shared from the device showing them.
  app.get('/api/resources/people', (req, res) => res.json({ mail: mailerStatus().configured, people: peopleFor(req) }));
  app.post('/api/resources/send', async (req, res) => {
    const r = resourceList(req.ownerId).find((x) => x.key === String(req.body.key ?? ''));
    if (!r) return res.status(404).json({ error: 'That resource was not found.' });
    if (r.kind !== 'link') return res.status(400).json({ error: 'Only links can be sent to coaches.' });
    const allowed = new Set(peopleFor(req).map((p) => p.id));
    const ids = [...new Set(list(req.body.user_ids).map(Number))].filter((id) => allowed.has(id));
    const typed = [...new Set(list(req.body.emails).map((e) => str(e, 200).toLowerCase()).filter(Boolean))];
    const bad = typed.find((e) => !EMAIL.test(e));
    if (bad) return res.status(400).json({ error: `${bad} does not look like an email address.` });
    const mail = mailerStatus().configured;
    if (typed.length && !mail) return res.status(400).json({ error: 'Email is not set up on this site, so a link can only be sent to coaches picked from the list. They get a message in Dime Coach.' });
    // Everyone it goes to, each once: an address typed for someone who was also picked counts once.
    const to = new Map();
    for (const id of ids) {
      const u = get('SELECT id, name, email FROM users WHERE id=?', id);
      if (u) to.set(String(u.email).toLowerCase(), { user: u, email: u.email });
    }
    for (const e of typed) if (e !== String(req.user.email).toLowerCase() && !to.has(e)) to.set(e, { user: null, email: e });
    if (!to.size) return res.status(400).json({ error: 'Choose at least one coach, or type an email address.' });
    if (to.size > MAX_AT_ONCE) return res.status(400).json({ error: `Send to ${MAX_AT_ONCE} people at most in one go.` });
    const lately = sentLately(req.user.id);
    if (lately.length + to.size > SEND_LIMIT) return res.status(429).json({ error: 'You have sent a lot in the last hour. Try again a little later.' });
    const note = str(req.body.note, 1000);
    let mailed = 0;
    let messaged = 0;
    const failed = [];
    for (const t of to.values()) {
      lately.push(Date.now());
      if (t.user) {
        notify(t.user.id, { kind: 'share', ref: `resource-${r.key}`.slice(0, 200), title: `${req.user.name} shared a link with you: ${r.title}`, body: note || r.url, link: r.url });
        messaged++;
      }
      if (!mail) continue;
      const sent = await sendMail({
        to: t.email,
        subject: `${req.user.name} shared a link with you: ${r.title}`,
        text: `Hi${t.user ? ` ${t.user.name}` : ''},\n\n${req.user.name} shared a link with you from Dime Coach: "${r.title}".\n\n` + (note ? `${req.user.name} wrote:\n${note}\n\n` : '') + `Open the link:\n\n${r.url}`,
      });
      if (sent.ok) mailed++;
      else failed.push(t.user ? t.user.name : t.email);
    }
    sends.set(req.user.id, lately);
    res.json({ mailed, messaged, failed, total: to.size });
  });

  app.get('/api/resources', (req, res) => res.json(listFor(req)));

  app.post('/api/resources', (req, res) => {
    const b = req.body;
    const title = str(b.title, 200);
    if (b.kind === 'link') {
      const [link] = cleanLinks([{ url: b.url }]);
      if (!link) return res.status(400).json({ error: 'Enter a web address, such as https://youtube.com/...' });
      if (get("SELECT id FROM resources WHERE owner_id=? AND kind='link' AND url=?", req.ownerId, link.url))
        return res.status(409).json({ error: 'That link is already in your resources.' });
      run("INSERT INTO resources (owner_id, kind, title, url) VALUES (?,'link',?,?)", req.ownerId, title, link.url);
      // It belongs to the team it was added from.
      if (teamFor(req)) fileUnder(req.ownerId, `link:${link.url}`, [teamFor(req)]);
    } else if (b.kind === 'image' || b.kind === 'video') {
      const f = get('SELECT id, mime FROM images WHERE id=? AND owner_id=?', Number(b.file_id), req.ownerId);
      if (!f || !f.mime.startsWith(b.kind + '/')) return res.status(400).json({ error: 'That upload was not found.' });
      if (!get('SELECT id FROM resources WHERE owner_id=? AND file_id=?', req.ownerId, f.id)) {
        run('INSERT INTO resources (owner_id, kind, title, file_id) VALUES (?,?,?,?)', req.ownerId, b.kind, title, f.id);
        if (teamFor(req)) fileUnder(req.ownerId, `file:${f.id}`, [teamFor(req)]);
      }
    } else return res.status(400).json({ error: 'Unknown kind of resource.' });
    res.json(listFor(req));
  });

  // Files several resources at once: these categories are put on every one of them, and those
  // are taken off. What else each is filed under is left as it was.
  app.put('/api/resources/tags/many', (req, res) => {
    const known = new Set(resourceList(req.ownerId).map((r) => r.key));
    const keys = [...new Set(list(req.body.keys).map(String))].filter((k) => known.has(k)).slice(0, 1000);
    const mine = new Set(all('SELECT id FROM tags WHERE owner_id=?', req.ownerId).map((t) => t.id));
    const ids = (v) => [...new Set(list(v).map(Number))].filter((id) => mine.has(id)).slice(0, 50);
    const add = ids(req.body.add);
    const remove = ids(req.body.remove);
    tx(() => {
      for (const key of keys) {
        for (const id of remove) run('DELETE FROM resource_tags WHERE owner_id=? AND res_key=? AND tag_id=?', req.ownerId, key, id);
        for (const id of add) run('INSERT OR IGNORE INTO resource_tags (owner_id, res_key, tag_id) VALUES (?,?,?)', req.ownerId, key, id);
      }
    });
    res.json(listFor(req));
  });

  // Files a resource under categories: the whole set for it, replacing what was there. It is
  // named by its key, since one that is only attached to a drill has no row of its own.
  app.put('/api/resources/tags', (req, res) => {
    const key = String(req.body.key ?? '');
    if (!resourceList(req.ownerId).some((r) => r.key === key)) return res.status(404).json({ error: 'That resource was not found.' });
    const mine = new Set(all('SELECT id FROM tags WHERE owner_id=?', req.ownerId).map((t) => t.id));
    const ids = [...new Set(list(req.body.tag_ids).map(Number))].filter((id) => mine.has(id)).slice(0, 50);
    tx(() => {
      run('DELETE FROM resource_tags WHERE owner_id=? AND res_key=?', req.ownerId, key);
      for (const id of ids) run('INSERT INTO resource_tags (owner_id, res_key, tag_id) VALUES (?,?,?)', req.ownerId, key, id);
    });
    res.json(listFor(req));
  });

  // Files a resource under teams: the whole set for it. An empty set is every team in the account.
  app.put('/api/resources/teams', (req, res) => {
    if (req.staff) return res.status(403).json({ error: 'Only the account\'s own coach can move a resource between teams.' });
    const key = String(req.body.key ?? '');
    if (!resourceList(req.ownerId).some((r) => r.key === key)) return res.status(404).json({ error: 'That resource was not found.' });
    const mine = new Set(all('SELECT id FROM teams WHERE owner_id=?', req.ownerId).map((t) => t.id));
    tx(() => fileUnder(req.ownerId, key, [...new Set(list(req.body.team_ids).map(Number))].filter((id) => mine.has(id))));
    res.json(listFor(req));
  });

  // Names a resource by its key, so one that is only attached to a drill can be named here too.
  app.put('/api/resources/name', (req, res) => {
    const r = resourceList(req.ownerId).find((x) => x.key === String(req.body.key ?? ''));
    if (!r) return res.status(404).json({ error: 'That resource was not found.' });
    tx(() => nameResource(req.ownerId, r, str(req.body.title, 200)));
    res.json(listFor(req));
  });

  // Brings in a list of links, each with a name and categories. A link that is already in the
  // list is not added again: it takes the name given here, and is filed under these categories
  // as well as its own.
  app.post('/api/resources/import', (req, res) => {
    const items = list(req.body.items);
    if (items.length > MAX_IMPORT) return res.status(400).json({ error: `Import ${MAX_IMPORT} links at most in one go.` });
    const mine = new Set(all('SELECT id FROM tags WHERE owner_id=?', req.ownerId).map((t) => t.id));
    let added = 0;
    let updated = 0;
    tx(() => {
      const have = new Map(resourceList(req.ownerId).filter((r) => r.kind === 'link').map((r) => [r.url, r]));
      for (const it of items) {
        const [link] = cleanLinks([{ url: it?.url }]);
        if (!link) continue;
        const title = str(it.title, 200);
        const was = have.get(link.url);
        if (was) {
          if (title && title !== was.title) Object.assign(was, { resource_id: nameResource(req.ownerId, was, title), title });
          updated++;
        } else {
          const id = Number(run("INSERT INTO resources (owner_id, kind, title, url) VALUES (?,'link',?,?)", req.ownerId, title, link.url).lastInsertRowid);
          have.set(link.url, { kind: 'link', url: link.url, title, resource_id: id });
          if (teamFor(req)) fileUnder(req.ownerId, `link:${link.url}`, [teamFor(req)]);
          added++;
        }
        for (const id of [...new Set(list(it.tag_ids).map(Number))].filter((id) => mine.has(id)).slice(0, 50))
          run('INSERT OR IGNORE INTO resource_tags (owner_id, res_key, tag_id) VALUES (?,?,?)', req.ownerId, `link:${link.url}`, id);
      }
    });
    res.json({ added, updated, resources: listFor(req) });
  });

  app.put('/api/resources/:id', (req, res) => {
    const r = get('SELECT id FROM resources WHERE id=? AND owner_id=?', Number(req.params.id), req.ownerId);
    if (!r) return res.status(404).json({ error: 'Not found' });
    run('UPDATE resources SET title=? WHERE id=?', str(req.body.title, 200), r.id);
    res.json(listFor(req));
  });

  // Removes a saved resource. Its file is deleted too, unless a drill, play or practice still uses it.
  app.delete('/api/resources/:id', (req, res) => {
    const r = get('SELECT * FROM resources WHERE id=? AND owner_id=?', Number(req.params.id), req.ownerId);
    if (!r) return res.status(404).json({ error: 'Not found' });
    run('DELETE FROM resources WHERE id=?', r.id);
    if (r.file_id && !attachments(req.ownerId).some((a) => a.file_id === r.file_id)) deleteUpload(r.file_id, req.ownerId);
    const left = resourceList(req.ownerId);
    // Gone from the list altogether: its categories go with it.
    const key = r.kind === 'link' ? `link:${r.url}` : `file:${r.file_id}`;
    if (!left.some((x) => x.key === key)) {
      run('DELETE FROM resource_tags WHERE owner_id=? AND res_key=?', req.ownerId, key);
      run('DELETE FROM resource_teams WHERE owner_id=? AND res_key=?', req.ownerId, key);
    }
    res.json(listFor(req));
  });
}
