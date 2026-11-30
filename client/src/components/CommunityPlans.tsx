// For the system administrator: which communities are organizations, how many coach seats each
// has, and until when. Nothing here takes payment: it is switched by hand.
import { Done } from './toasts';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type CommunityPlanRow, type Tier } from '../api';
import { Field, Modal } from './bits';
import { fmtDateShort } from '../util';

export default function CommunityPlans() {
  const [rows, setRows] = useState<CommunityPlanRow[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<CommunityPlanRow | null>(null);
  const [filling, setFilling] = useState<CommunityPlanRow | null>(null);
  const [said, setSaid] = useState('');
  useEffect(() => {
    api
      .communityPlans()
      .then(setRows)
      .catch((e) => setError((e as Error).message));
  }, []);
  return (
    <div className="card">
      <h2>Communities and organizations</h2>
      <p className="muted small">
        Any coach can start a community to talk and share. Putting one on the <strong>organization</strong> plan lets its admins invite coaches up to a number of seats, set up divisions and teams, build
        schedules and send announcements. You set the plan, the seats and an optional end date here. After the end date the organization can still be read, but not changed.
      </p>
      {error && <p className="error">{error}</p>}
      <Done text={said} clear={() => setSaid('')} />
      {rows === null ? (
        <p className="muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="muted">Nobody has started a community yet. Once someone has, it shows here and you can make it an organization.</p>
      ) : (
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Community</th>
                <th>Started by</th>
                <th className="num">Members</th>
                <th>Plan</th>
                <th>Tier</th>
                <th>Coach seats</th>
                <th>Ends</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <strong>{r.name}</strong>
                    {r.teams > 0 && <div className="muted small">{r.teams} teams</div>}
                  </td>
                  <td>
                    {r.creator}
                    <div className="muted small">{r.creator_email}</div>
                  </td>
                  <td className="num">{r.members}</td>
                  <td>
                    <span className={`kind ${r.plan === 'organization' ? 'game' : ''}`}>{r.plan === 'organization' ? 'Organization' : 'Group'}</span>
                    {r.lapsed && <span className="kind warn">Ended</span>}
                  </td>
                  <td>{r.plan !== 'organization' ? <span className="muted">–</span> : r.tier ? r.tier.name : <span className="muted">None</span>}</td>
                  <td>{r.plan === 'organization' ? `${r.seats_used} of ${r.seats} used` : <span className="muted">–</span>}</td>
                  <td>{r.expires ? fmtDateShort(r.expires) : <span className="muted">{r.plan === 'organization' ? 'No end' : '–'}</span>}</td>
                  <td>
                    <span className="row-actions">
                      <button type="button" className="btn small" onClick={() => setEditing(r)}>
                        {r.plan === 'organization' ? 'Change' : 'Make an organization'}
                      </button>
                      {r.plan === 'organization' && !r.lapsed && (
                        <button type="button" className="btn small" onClick={() => setFilling(r)} title="Fill it with made-up programs, teams and players, to show or try out">
                          Sample data
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">
        To set one up for a new customer: have them create a community under <Link to="/communities">Communities</Link> (or create it yourself and make them an admin), then switch it here.
      </p>
      {filling && (
        <SampleModal
          row={filling}
          onClose={() => setFilling(null)}
          onDone={(next, text) => {
            setRows(next);
            setSaid(text);
            setError('');
            setFilling(null);
          }}
        />
      )}
      {editing && (
        <PlanModal
          row={editing}
          onClose={() => setEditing(null)}
          save={async (b) => {
            try {
              setRows(await api.setCommunityPlan(editing.id, b));
              setError('');
              setEditing(null);
            } catch (e) {
              setError((e as Error).message);
              setEditing(null);
            }
          }}
        />
      )}
    </div>
  );
}

function PlanModal({ row, onClose, save }: { row: CommunityPlanRow; onClose: () => void; save: (b: { plan: 'group' | 'organization'; seats: number; expires: string; tier_id: number | null }) => void }) {
  const [plan, setPlan] = useState<'group' | 'organization'>('organization');
  const [seats, setSeats] = useState(row.seats || 10);
  const [expires, setExpires] = useState(row.expires);
  const [tierId, setTierId] = useState<number | null>(row.tier?.id ?? null);
  // The tiers as they stand now: one may have been added on this page a moment ago.
  const [tiers, setTiers] = useState<Tier[]>([]);
  useEffect(() => {
    api.tiers().then(
      (l) => setTiers(l.tiers),
      () => {},
    );
  }, []);
  return (
    <Modal title={row.name} onClose={onClose}>
      <form
        className="fields stack"
        onSubmit={(e) => {
          e.preventDefault();
          save({ plan, seats, expires, tier_id: tierId });
        }}
      >
        <Field label="Plan">
          <select className="input" value={plan} onChange={(e) => setPlan(e.target.value as 'group' | 'organization')}>
            <option value="organization">Organization: seats, divisions, teams, schedules, announcements</option>
            <option value="group">Group: discussion and sharing only</option>
          </select>
        </Field>
        {plan === 'organization' && (
          <>
            <Field label="Tier: what its coaches may use">
              <select className="input" value={tierId ?? ''} onChange={(e) => setTierId(e.target.value ? Number(e.target.value) : null)}>
                <option value="">None: nothing is held back</option>
                {tiers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Coach seats">
              <input className="input" type="number" min={0} max={100000} required value={seats} onChange={(e) => setSeats(Number(e.target.value))} />
            </Field>
            {row.plan === 'organization' && seats < row.seats_used && (
              <p className="org-note warn">
                {row.seats_used} seats are in use. Nobody is removed: the organization simply cannot add coaches until it is back under {seats}.
              </p>
            )}
            <Field label="Last day of the plan (leave empty for no end)">
              <input className="input" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
            </Field>
          </>
        )}
        {plan === 'group' && row.teams > 0 && <p className="org-note warn">This organization has {row.teams} teams, so it cannot go back to a plain group. Set an end date to make it read-only.</p>}
        <div className="modal-actions">
          <button className="btn primary">Save</button>
        </div>
      </form>
    </Modal>
  );
}

const SAMPLE_SPORTS = ['Basketball', 'Soccer', 'Baseball', 'Softball', 'Volleyball', 'Football'];
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Filling an organization with made-up data: what to make, and how much of it. Everything goes in a season of its own. */
function SampleModal({ row, onClose, onDone }: { row: CommunityPlanRow; onClose: () => void; onDone: (rows: CommunityPlanRow[], said: string) => void }) {
  const [season, setSeason] = useState(`Sample ${new Date().getFullYear()}`);
  const [sports, setSports] = useState<string[]>(['Basketball']);
  const [divisions, setDivisions] = useState(4);
  const [teams, setTeams] = useState(4);
  const [players, setPlayers] = useState(32);
  const [guardians, setGuardians] = useState(true);
  const [place, setPlace] = useState(true);
  const [games, setGames] = useState(true);
  const [registration, setRegistration] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const count = (label: string, value: number, set: (n: number) => void, max: number) => (
    <Field label={label}>
      <input className="input" type="number" min={0} max={max} required value={value} onChange={(e) => set(Number(e.target.value))} />
    </Field>
  );
  const tick = (label: string, on: boolean, set: (v: boolean) => void, off = false) => (
    <label className="check">
      <input type="checkbox" checked={on && !off} disabled={off} onChange={(e) => set(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
  const total = sports.length * divisions;
  return (
    <Modal title={`Sample data for ${row.name}`} onClose={onClose}>
      <form
        className="fields stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            const r = await api.sampleOrg(row.id, { season_name: season, sports, divisions, teams, players, guardians, place: place && teams > 0, games: games && teams > 1, registration });
            onDone(r.rows, `${row.name} now has "${season}": ${plural(r.made.divisions, 'division')}, ${plural(r.made.teams, 'team')}, ${plural(r.made.players, 'player')} and ${plural(r.made.games, 'game')}.`);
          } catch (err) {
            setProblem((err as Error).message);
            setBusy(false);
          }
        }}
      >
        {problem && <p className="error">{problem}</p>}
        <Field label="Season to put it in (a new one)">
          <input className="input" required maxLength={60} value={season} onChange={(e) => setSeason(e.target.value)} />
        </Field>
        <div>
          <span className="field-label">Sports: a program for each</span>
          <div className="sample-sports">
            {SAMPLE_SPORTS.map((s) => (
              <label key={s} className="check">
                <input type="checkbox" checked={sports.includes(s)} onChange={(e) => setSports(e.target.checked ? [...sports, s] : sports.filter((x) => x !== s))} />
                <span>{s}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="sample-counts">
          {count('Divisions in each sport', divisions, setDivisions, 12)}
          {count('Teams in each division', teams, setTeams, 12)}
          {count('Players in each division', players, setPlayers, 80)}
        </div>
        {tick('Give each player a guardian, with a name, phone number and email address', guardians, setGuardians)}
        {tick('Put the players on teams', place, setPlace, teams === 0)}
        {tick('Make a schedule of games, Saturdays from this week', games, setGames, teams < 2)}
        {tick('Open registration for each program', registration, setRegistration)}
        <p className="muted small">
          This makes {plural(total, 'division')} and {plural(total * players, 'player')}, all in "{season || 'the new season'}", beside whatever {row.name} already has. Names are made up, and every email address ends in example.com, so
          nothing sent reaches anyone. To take it all away again, delete that season under Programs.
        </p>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || sports.length === 0}>
            {busy ? 'Making…' : 'Make the sample'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
