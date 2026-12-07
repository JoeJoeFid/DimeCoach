// Folders for the lists a coach keeps: drills, plays, resources and film. A folder is only a name
// that things are filed under: a thing is in one folder or none, and deleting a folder deletes
// nothing in it. Drills and plays are filed by sport, film by team, and resources for the whole
// account: `scope` holds which (a sport's id, a team's id, or 0).
import { all, db, get, run, tx } from './db.js';

db.exec(`
CREATE TABLE IF NOT EXISTS folders (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                              -- 'drill' | 'play' | 'resource' | 'film'
  scope INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_folders_owner ON folders(owner_id, kind, scope);
CREATE TABLE IF NOT EXISTS folder_items (
  folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
  ref TEXT NOT NULL,                               -- a drill's or play's id, a resource's key, or film as "v12", "c5", "r3"
  PRIMARY KEY (folder_id, ref)
);
`);

const KINDS = ['drill', 'play', 'resource', 'film'];
const MAX_FOLDERS = 100;

export function mountFolders(app, { ownTeam, notFound }) {
  /** Which list is meant, when the person asking may file things in it. Answers "not found" otherwise. */
  const place = (req, res, from) => {
    const kind = String(from.kind ?? '');
    let scope = Number(from.scope) || 0;
    let ok = KINDS.includes(kind);
    if (ok && kind === 'resource') scope = 0;
    else if (ok && kind === 'film') ok = !!ownTeam(req, scope) && (!req.staff || req.staff.teamId === scope);
    else if (ok) ok = !!get('SELECT id FROM sports WHERE id=? AND owner_id=?', scope, req.ownerId) && (!req.sportIds || req.sportIds.has(scope));
    if (!ok) {
      notFound(res);
      return null;
    }
    return { kind, scope };
  };
  const listFor = (ownerId, p) => {
    const folders = all('SELECT id, name FROM folders WHERE owner_id=? AND kind=? AND scope=? ORDER BY name COLLATE NOCASE', ownerId, p.kind, p.scope);
    const items = {};
    for (const r of all('SELECT i.ref, i.folder_id FROM folder_items i JOIN folders f ON f.id=i.folder_id WHERE f.owner_id=? AND f.kind=? AND f.scope=?', ownerId, p.kind, p.scope)) items[r.ref] = r.folder_id;
    return { folders, items };
  };
  /** A folder of the person's own, with where it belongs checked the same way. */
  const own = (req, res) => {
    const f = get('SELECT * FROM folders WHERE id=? AND owner_id=?', Number(req.params.id) || 0, req.ownerId);
    if (!f) {
      notFound(res);
      return null;
    }
    return place(req, res, f) && f;
  };
  const named = (req, res, p, but = 0) => {
    const name = String(req.body.name ?? '').trim().slice(0, 60);
    if (!name) {
      res.status(400).json({ error: 'Give the folder a name.' });
      return null;
    }
    if (get('SELECT id FROM folders WHERE owner_id=? AND kind=? AND scope=? AND name=? COLLATE NOCASE AND id<>?', req.ownerId, p.kind, p.scope, name, but)) {
      res.status(400).json({ error: `There is already a folder called ${name}.` });
      return null;
    }
    return name;
  };

  app.get('/api/folders', (req, res) => {
    const p = place(req, res, req.query);
    if (p) res.json(listFor(req.ownerId, p));
  });
  app.post('/api/folders', (req, res) => {
    const p = place(req, res, req.body);
    if (!p) return;
    const name = named(req, res, p);
    if (!name) return;
    if (get('SELECT COUNT(*) n FROM folders WHERE owner_id=? AND kind=? AND scope=?', req.ownerId, p.kind, p.scope).n >= MAX_FOLDERS) return res.status(400).json({ error: `That is as many folders as one list holds (${MAX_FOLDERS}).` });
    const made = Number(run('INSERT INTO folders (owner_id, kind, scope, name) VALUES (?,?,?,?)', req.ownerId, p.kind, p.scope, name).lastInsertRowid);
    res.json({ ...listFor(req.ownerId, p), made });
  });
  // Files one or more things in a folder, or in none (folder_id 0). A thing is only ever in one.
  app.put('/api/folders/place', (req, res) => {
    const p = place(req, res, req.body);
    if (!p) return;
    const to = Number(req.body.folder_id) || 0;
    if (to && !get('SELECT id FROM folders WHERE id=? AND owner_id=? AND kind=? AND scope=?', to, req.ownerId, p.kind, p.scope)) return notFound(res);
    const refs = (Array.isArray(req.body.refs) ? req.body.refs : [req.body.ref]).map((r) => String(r ?? '').slice(0, 80)).filter(Boolean).slice(0, 500);
    tx(() => {
      for (const ref of refs) {
        run('DELETE FROM folder_items WHERE ref=? AND folder_id IN (SELECT id FROM folders WHERE owner_id=? AND kind=? AND scope=?)', ref, req.ownerId, p.kind, p.scope);
        if (to) run('INSERT INTO folder_items (folder_id, ref) VALUES (?,?)', to, ref);
      }
    });
    res.json(listFor(req.ownerId, p));
  });
  app.put('/api/folders/:id', (req, res) => {
    const f = own(req, res);
    if (!f) return;
    const name = named(req, res, f, f.id);
    if (!name) return;
    run('UPDATE folders SET name=? WHERE id=?', name, f.id);
    res.json(listFor(req.ownerId, f));
  });
  // Takes the folder away. What was in it stays in the list, in no folder.
  app.delete('/api/folders/:id', (req, res) => {
    const f = own(req, res);
    if (!f) return;
    tx(() => {
      run('DELETE FROM folder_items WHERE folder_id=?', f.id);
      run('DELETE FROM folders WHERE id=?', f.id);
    });
    res.json(listFor(req.ownerId, f));
  });
}
