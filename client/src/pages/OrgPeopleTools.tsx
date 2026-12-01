// Parts of an organization's People pages: bringing players in from a spreadsheet, looking over
// the rows that seem to be players already there, the season's guardians, and publishing a
// division's teams.
import { useEffect, useMemo, useState } from 'react';
import { api, type CommunityDetail, type ImportResult, type OrgGuardian, type OrgLeague, type OrgSignup, type OrgTeam } from '../api';
import { Field, Modal } from '../components/bits';
import { PageHead, Pill } from '../components/cx';
import { IMPORT_FIELDS, guessColumns, parseCsv, readRows, type ImportField, type ImportMap, type ImportRow } from '../csv';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const FEE_WORD: Record<OrgSignup['fee'], string> = { paid: 'Paid', unpaid: 'Unpaid', waived: 'Waived' };
export const FeePill = ({ fee }: { fee: OrgSignup['fee'] }) => <Pill tone={fee === 'paid' ? 'ok' : fee === 'unpaid' ? 'warn' : 'plain'}>{FEE_WORD[fee]}</Pill>;

/** Three steps in one dialog: the file (or pasted rows), which column is which, and sending it. */
export function UploadModal({ leagues, leagueId, send, onClose }: { leagues: OrgLeague[]; leagueId: number | null; send: (rows: ImportRow[], leagueId: number | null, file: string) => Promise<boolean>; onClose: () => void }) {
  const [rows, setRows] = useState<string[][] | null>(null);
  const [file, setFile] = useState('');
  const [pasted, setPasted] = useState('');
  const [map, setMap] = useState<ImportMap | null>(null);
  const [fallback, setFallback] = useState<number | null>(leagueId);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  const take = (text: string, name: string) => {
    const parsed = parseCsv(text);
    if (parsed.length < 2) return setProblem('That needs a first row of column names and at least one row under it.');
    setProblem('');
    setRows(parsed);
    setFile(name);
    setMap(guessColumns(parsed[0]));
  };
  const read = useMemo(() => (rows && map ? readRows(rows, map).filter((r) => r.name) : []), [rows, map]);
  const named = !!map && (map.name >= 0 || map.first >= 0 || map.last >= 0);

  return (
    <Modal title="Upload a spreadsheet" onClose={onClose} wide>
      {problem && <p className="error">{problem}</p>}
      {!rows || !map ? (
        <div className="fields stack">
          <p className="muted small">
            Save the sheet as CSV (in Excel or Google Sheets: File, then Save as or Download, then CSV), with one player to a row and the column names in the first row. Or copy the rows, column names included,
            and paste them below.
          </p>
          <Field label="CSV file">
            <input
              className="input"
              type="file"
              accept=".csv,.tsv,.txt,text/csv,text/plain"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) take(await f.text(), f.name);
              }}
            />
          </Field>
          <Field label="Or paste rows here">
            <textarea className="input" rows={5} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={'Player\tGrade\tParent email\nAiden Brooks\t5th\tmarcus@example.com'} />
          </Field>
          <div className="modal-actions">
            <button type="button" className="btn primary" disabled={!pasted.trim()} onClick={() => take(pasted, 'pasted rows')}>
              Read the pasted rows
            </button>
          </div>
        </div>
      ) : (
        <form
          className="fields stack"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            const ok = await send(read, fallback, file);
            setBusy(false);
            if (ok) onClose();
          }}
        >
          <p className="muted small">
            {file}: {plural(rows.length - 1, 'row')}. Check which column is which. Columns left as "Not in the file" are skipped.
          </p>
          <div className="up-map">
            {IMPORT_FIELDS.map(([f, label]) => (
              <label key={f} className="up-map-row">
                <span>{label}</span>
                <select className="input" value={map[f]} onChange={(e) => setMap({ ...map, [f]: Number(e.target.value) } as ImportMap)} aria-label={label}>
                  <option value={-1}>Not in the file</option>
                  {rows[0].map((h, i) => (
                    <option key={i} value={i} disabled={i !== map[f] && (Object.keys(map) as ImportField[]).some((k) => map[k] === i)}>
                      {h || `Column ${i + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <Field label={map.division >= 0 ? 'Division for rows that do not name one of yours' : 'Division for these players'}>
            <select className="input" value={fallback ?? ''} onChange={(e) => setFallback(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Not chosen yet</option>
              {leagues.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </Field>
          {!named ? (
            <p className="error">Choose the column with the player's name, or the columns with their first and last name.</p>
          ) : (
            <div className="up-preview">
              <strong>{plural(read.length, 'player')} to add.</strong> The first few as they will be read:
              <ul>
                {read.slice(0, 3).map((r, i) => (
                  <li key={i}>
                    {r.name}
                    <span className="muted small">{[r.grade, r.division, r.parent_name, r.parent_email].filter(Boolean).map((x) => ` · ${x}`)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="muted small">Rows that look like a player you already have are held back for you to look at. Nothing is sent to families.</p>
          <div className="modal-actions">
            <button
              type="button"
              className="btn"
              onClick={() => {
                setRows(null);
                setMap(null);
              }}
            >
              Choose another file
            </button>
            <button className="btn primary" disabled={!named || read.length === 0 || busy}>
              {busy ? 'Adding…' : `Add ${plural(read.length, 'player')}`}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/** The rows held back from an upload, each beside who it looks like. The ones ticked are added anyway. */
export function DuplicatesModal({ held, add, onClose }: { held: ImportResult['duplicates']; add: (rows: ImportRow[]) => Promise<boolean>; onClose: () => void }) {
  const [ticked, setTicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`${plural(held.length, 'possible duplicate')}`} onClose={onClose} wide>
      <p className="muted small">These rows were not added, because each looks like a player already on the list. Tick the ones that really are different players.</p>
      <ul className="up-doubles">
        {held.map((d, i) => (
          <li key={i}>
            <label className="check">
              <input type="checkbox" checked={ticked.includes(i)} onChange={(e) => setTicked(e.target.checked ? [...ticked, i] : ticked.filter((x) => x !== i))} />
              <span>
                <strong>{d.row.name}</strong>
                <span className="muted small">{[d.row.division, d.row.parent_email].filter(Boolean).map((x) => ` · ${x}`)}</span>
              </span>
            </label>
            <span className="muted small">
              Looks like {d.match.in_file ? 'an earlier row of the same file' : 'someone already on the list'}: {d.match.name}
              {[d.match.division, d.match.parent_email].filter(Boolean).map((x) => ` · ${x}`)}
            </span>
          </li>
        ))}
      </ul>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose}>
          Skip {ticked.length ? 'the rest' : 'them all'}
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={!ticked.length || busy}
          onClick={async () => {
            setBusy(true);
            const ok = await add(ticked.map((i) => held[i].row));
            setBusy(false);
            if (ok) onClose();
          }}
        >
          Add {plural(ticked.length, 'player')} anyway
        </button>
      </div>
    </Modal>
  );
}

/** A season's guardians, one line a household: their players, what is owed, and whether they have their team's page. */
export function OrgGuardians({ c, seasonId, leagues, teams, fail }: { c: CommunityDetail; seasonId: number; leagues: OrgLeague[]; teams: OrgTeam[]; fail: (e: unknown) => void }) {
  const [list, setList] = useState<OrgGuardian[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    setList(null);
    if (seasonId) api.orgGuardians(c.id, seasonId).then((r) => setList(r.guardians), fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id, seasonId]);
  const term = q.trim().toLowerCase();
  const shown = (list ?? []).filter((g) => !term || `${g.name} ${g.email} ${g.phone} ${g.players.map((p) => p.name).join(' ')}`.toLowerCase().includes(term));
  const where = (p: OrgGuardian['players'][number]) => [leagues.find((l) => l.id === p.league_id)?.name, teams.find((t) => t.id === p.team_id)?.name].filter(Boolean).join(', ');
  return (
    <>
      <PageHead eyebrow="People / Guardians" title="Guardians" tour="org-guardians" about="Everyone named as a parent or guardian of a player, one line a household. They come from sign-ups, uploads and what you type in." />
      {!seasonId ? (
        <div className="card">
          <p className="muted">Guardians come with players. Start a program and add players first.</p>
        </div>
      ) : (
        <section className="card cx-card">
          <div className="cx-filters pl-bar">
            <input className="input" placeholder="Search guardians or players" aria-label="Search guardians or players" value={q} onChange={(e) => setQ(e.target.value)} />
            {list && <span className="muted small">{plural(list.length, 'household')}</span>}
          </div>
          {!list ? (
            <p className="muted">Loading…</p>
          ) : shown.length === 0 ? (
            <p className="muted">{list.length ? 'No guardians match.' : 'No guardians yet. They appear here as players are added with a parent or guardian.'}</p>
          ) : (
            <div className="table-scroll">
              <table className="table pl-table">
                <thead>
                  <tr>
                    <th>Guardian</th>
                    <th>Players</th>
                    <th>Team page</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((g) => (
                    <tr key={g.key}>
                      <td>
                        <strong>{g.name}</strong>
                        <div className="muted small">{[g.email, g.phone].filter(Boolean).join(' · ') || 'No email address or phone'}</div>
                      </td>
                      <td>
                        {g.players.map((p) => (
                          <div key={p.id}>
                            {p.name}
                            <span className="muted small"> · {where(p) || 'No division yet'}</span>
                          </div>
                        ))}
                      </td>
                      <td>{g.portal === 'joined' ? <Pill tone="ok">Has an account</Pill> : g.portal === 'invited' ? <span className="small">Invited</span> : <span className="muted small">{g.email ? 'Not invited' : 'No email address'}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </>
  );
}

/** Publishing a division's teams: what it does, and whether families are asked in as well. */
export function PublishModal({ league, placed, waiting, teams, publish, onClose }: { league: OrgLeague; placed: number; waiting: number; teams: number; publish: (invite: boolean) => Promise<boolean>; onClose: () => void }) {
  const [invite, setInvite] = useState(false);
  const [busy, setBusy] = useState(false);
  const already = league.published;
  return (
    <Modal title={already ? `Invite the families of ${league.name}` : `Publish the teams of ${league.name}`} onClose={onClose}>
      <form
        className="fields stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const ok = await publish(already || invite);
          setBusy(false);
          if (ok) onClose();
        }}
      >
        {already ? (
          <p>Each guardian with an email address who has not been asked yet is emailed the way in to their team's page. Nobody is emailed twice.</p>
        ) : (
          <>
            <p>
              {plural(placed, 'player')} on {plural(teams, 'team')} {placed === 1 ? 'goes' : 'go'} onto the coaches' rosters, and each coach is told their roster is ready.
              {waiting > 0 && ` ${plural(waiting, 'player')} still waiting for a team ${waiting === 1 ? 'stays' : 'stay'} waiting.`}
            </p>
            <p className="muted small">After this, moving a player between teams changes the rosters at once.</p>
            <label className="check">
              <input type="checkbox" checked={invite} onChange={(e) => setInvite(e.target.checked)} />
              <span>
                <strong>Also invite families to the portal</strong>
                <span className="muted small"> Each guardian with an email address is emailed the way in to their team's page. Left unticked, no family is written to.</span>
              </span>
            </label>
          </>
        )}
        <div className="modal-actions">
          <button className="btn primary" disabled={busy}>
            {busy ? 'Working…' : already ? 'Send the invitations' : invite ? 'Publish and invite families' : 'Publish to coaches'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
