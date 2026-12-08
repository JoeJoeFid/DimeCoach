// Which uploads are one team's alone, and the room a deleted team's uploads give back. Kept apart
// from teamTrash.js, with nothing to load but the database, so that storage can ask without
// pulling in everything a team is deleted with.
import { raw } from './db.js';

const parse = (s, d) => {
  try {
    return JSON.parse(s) ?? d;
  } catch {
    return d;
  }
};
const list = (v) => (Array.isArray(v) ? v : []);

/** The uploaded files something carries: its pictures, and the videos in its extras. */
const filesIn = (imagesJson, extrasJson) => [...list(parse(imagesJson, [])).map((i) => Number(i.id)), ...list(parse(extrasJson, {}).videos).map((v) => Number(v.id))].filter(Boolean);

/**
 * The uploads that belong to one team and to nothing else in its account: used on its practices,
 * or filed in Resources under it alone, and not on a drill, a play, another team's practice, or in
 * Resources for anyone else. These are what deleting the team deletes.
 */
export function teamOnlyFiles(team) {
  const owner = team.owner_id;
  const mine = new Set();
  const elsewhere = new Set();
  for (const it of raw.all('SELECT i.images_json, i.extras_json, p.team_id FROM plan_items i JOIN plans p ON p.id=i.plan_id WHERE p.owner_id=?', owner))
    for (const id of filesIn(it.images_json, it.extras_json)) (it.team_id === team.id ? mine : elsewhere).add(id);
  for (const d of raw.all('SELECT images_json, extras_json FROM drills WHERE owner_id=?', owner)) for (const id of filesIn(d.images_json, d.extras_json)) elsewhere.add(id);
  for (const p of raw.all('SELECT attachments_json FROM plays WHERE owner_id=?', owner)) {
    const a = parse(p.attachments_json, {});
    for (const f of [...list(a.images), ...list(a.videos)]) if (Number(f.id)) elsewhere.add(Number(f.id));
  }
  // Pictures sent with a team's announcements are that team's.
  if (raw.get("SELECT 1 AS ok FROM pragma_table_info('team_posts') WHERE name='images_json'"))
    for (const p of raw.all("SELECT p.images_json, p.team_id FROM team_posts p JOIN teams t ON t.id=p.team_id WHERE t.owner_id=? AND p.images_json<>'[]'", owner))
      for (const id of list(parse(p.images_json, [])).map(Number).filter(Boolean)) (p.team_id === team.id ? mine : elsewhere).add(id);
  // In Resources: filed under this team alone it is the team's. Filed under nobody it is every team's.
  const filed = new Map();
  for (const t of raw.all('SELECT res_key, team_id FROM resource_teams WHERE owner_id=?', owner)) (filed.get(t.res_key) || filed.set(t.res_key, []).get(t.res_key)).push(t.team_id);
  const rows = [];
  for (const r of raw.all('SELECT id, file_id FROM resources WHERE owner_id=? AND file_id IS NOT NULL', owner)) {
    const teams = filed.get(`file:${r.file_id}`);
    if (teams && teams.every((id) => id === team.id)) {
      mine.add(r.file_id);
      rows.push(r.id);
    } else elsewhere.add(r.file_id);
  }
  // A file that is only attached to this team's practices, with no line of its own in Resources, may still be filed under another team.
  for (const [key, teams] of filed) if (key.startsWith('file:') && teams.some((id) => id !== team.id)) elsewhere.add(Number(key.slice(5)));
  const ids = [...mine].filter((id) => !elsewhere.has(id));
  const known = ids.length ? raw.all(`SELECT id, bytes FROM images WHERE owner_id=? AND id IN (${ids.map(() => '?').join(',')})`, owner, ...ids) : [];
  return { ids: known.map((f) => f.id), bytes: known.reduce((n, f) => n + (f.bytes || 0), 0), resource_rows: rows };
}

/** The room given back by an account's deleted teams, which no longer counts against its storage. */
export function freedBytes(ownerId) {
  const seen = new Set();
  let bytes = 0;
  for (const t of raw.all('SELECT id, owner_id FROM teams WHERE owner_id=? AND deleted_at IS NOT NULL', ownerId)) {
    const f = teamOnlyFiles(t);
    if (!f.ids.length) continue;
    for (const row of raw.all(`SELECT id, bytes FROM images WHERE id IN (${f.ids.map(() => '?').join(',')})`, ...f.ids)) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      bytes += row.bytes || 0;
    }
  }
  return { bytes, files: seen.size };
}
