// The organization side of a community: coach seats, leagues and teams, the schedule,
// announcements, requirements, the record of what admins did, and the public page.
// Each panel is one tab (or part of one) on the community page.
import { LinkedText } from '../components/Mentions';
import SeasonPicker from '../components/SeasonPicker';
import { TopTabs } from '../components/TopTabs';
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { api, type CommunityShare, type CommunityDetail, type Org, type OrgAnnouncement, type OrgAudience, type OrgCheck, type OrgGame, type OrgGames, type OrgLeague, type OrgPerson, type OrgSignup, type OrgSport, type OrgTeam, GENDER_WORD, type LeagueGender } from '../api';
import { useApp } from '../App';
import { SPORT_CHOICES } from '../sports';
import { PROGRAM_STATE, ProgramWizard } from './OrgWizard';
import { gameChangeMessage, type MessagePrefill } from './OrgMessages';
import { fmtClock, fmtDateShort, parseClock, todayISO } from '../util';
import { Field, Modal, MoreMenu, type MenuItem } from '../components/bits';
import { confirmDialog, promptDialog } from '../components/dialogs';
import SportIcon from '../components/SportIcon';
import { StatusDot } from '../presence';
import { Alert, Badge, Crumbs, DateBlock, PageHead, Pill, Row, Stat, SubTabs, type Crumb } from '../components/cx';

export interface OrgPanelProps {
  c: CommunityDetail;
  org: Org;
  /** Runs something that answers with the organization again, and shows what it says. */
  act: (fn: () => Promise<Org>, done?: string) => Promise<boolean>;
  fail: (e: unknown) => void;
  say: (message: string) => void;
  /** The part of the tree being looked at. It is the same on every tab: choosing a division on one page keeps it chosen on the next. */
  scope?: OrgScope;
  onScope?: (s: OrgScope) => void;
  /** Opens Messages with a message already started. */
  toMessage?: (p: MessagePrefill) => void;
}
/** A season, a sport in it (a program) and a division in that. 0 stands for all of them at that level. */
export interface OrgScope {
  seasonId: number;
  sportId: number;
  leagueId: number;
}
/** Tells the page above where a panel now is in the tree, whenever that changes. */
export function useReportScope(onScope: OrgPanelProps['onScope'], seasonId: number, sportId: number, leagueId: number) {
  useEffect(() => {
    onScope?.({ seasonId, sportId, leagueId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seasonId, sportId, leagueId]);
}

const HEAD = 'Head coach';
const ASSISTANT = 'Assistant coach';
const stamp = (at: string) => new Date(at.includes('T') ? at : `${at.replace(' ', 'T')}Z`).getTime();
function ago(at: string) {
  const secs = Math.max(0, (Date.now() - stamp(at)) / 1000);
  if (secs < 90) return 'just now';
  if (secs < 3600) return `${Math.round(secs / 60)} min ago`;
  if (secs < 86400) return `${Math.round(secs / 3600)} h ago`;
  const days = Math.round(secs / 86400);
  if (days < 14) return `${days} day${days === 1 ? '' : 's'} ago`;
  return new Date(stamp(at)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
const clock = (t: string) => (t ? fmtClock(parseClock(t)) : 'Time not set');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const Icon = ({ d, size = 16 }: { d: string; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const ICONS = {
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7',
  mail: 'M4 6h16v12H4zM4 7l8 6 8-6',
  warn: 'M12 4 2.500 20h19zM12 10v4.500M12 17.500h.01',
  open: 'M14 5h5v5M19 5l-8 8M11 6H5v13h13v-6',
  plus: 'M12 5v14M5 12h14',
  cal: 'M5 6h14v14H5zM5 10h14M9 3.500V7M15 3.500V7',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3 12h18M12 3c2.500 2.700 2.500 15.300 0 18M12 3c-2.500 2.700-2.500 15.300 0 18',
  group: 'M16 19v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 17.5V19M10 10.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM20 19v-1.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.65a3 3 0 0 1 0 5.7',
  shuffle: 'M4 7h3c2 0 3.300 1 4.300 2.500l1.400 5c1 1.500 2.300 2.500 4.300 2.500h3M4 17h3c1.300 0 2.300-.500 3.100-1.300M13.900 8.300c.800-.800 1.800-1.300 3.100-1.300h3M17.500 4.500 20 7l-2.500 2.500M17.500 14.500 20 17l-2.500 2.500',
  person: 'M12 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM5 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1',
  forward: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8 12h8M13 8.5l3.5 3.5-3.5 3.5',
  check: 'm5 12.500 4.500 4.500L19 7.500',
  down: 'm6 9 6 6 6-6',
  arrow: 'M5 12h14M13 6l6 6-6 6',
};

/** How many coach seats are taken, as a bar and a sentence. */
export function SeatMeter({ org }: { org: Org | CommunityDetail }) {
  const s = org.org!;
  const full = s.seats_used >= s.seats;
  return (
    <div className={`org-seats ${full ? 'full' : ''}`}>
      <div className="org-seats-text">
        <strong>
          {s.seats_used} of {s.seats}
        </strong>{' '}
        coach seats used
        {s.expires && <span className="muted"> · plan {s.lapsed ? 'ended' : 'runs to'} {fmtDateShort(s.expires)}</span>}
      </div>
      <div className="org-seats-bar" role="img" aria-label={`${s.seats_used} of ${s.seats} coach seats used`}>
        <span style={{ width: `${s.seats ? Math.min(100, (s.seats_used / s.seats) * 100) : 100}%` }} />
      </div>
    </div>
  );
}

/** Shown on every tab once the plan has run out. */
export function LapsedBanner({ c }: { c: CommunityDetail }) {
  if (!c.org?.lapsed) return null;
  return (
    <p className="banner warn" role="status">
      <strong>The organization plan ended on {fmtDateShort(c.org.expires)}.</strong> Teams, rosters, practices and schedules are all still here to read, but nothing can be changed until the plan is renewed.
    </p>
  );
}

// --- People, seats and requirements ---------------------------------------------------
const CHECK_WORD: Record<OrgCheck['state'], string> = { ok: 'Done', due: 'Runs out soon', expired: 'Run out', missing: 'Missing' };

type PeopleView = 'coaches' | 'invites' | 'requirements';
export function OrgPeople({ c, org, act, say, initialView }: OrgPanelProps & { initialView?: PeopleView }) {
  const [view, setView] = useState<PeopleView>(initialView ?? 'coaches');
  const unchecked = org.people.filter((p) => p.coach && p.compliance.some((x) => x.state === 'missing' || x.state === 'expired')).length;
  /** Teams in seasons still running that nobody is head coach of. */
  const headless = org.teams.filter((t) => !t.coaches.some((x) => x.head) && org.leagues.some((l) => l.id === t.league_id && !org.seasons.find((x) => x.id === l.season_id)?.archived));
  const app = useApp();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [coach, setCoach] = useState(true);
  const [teamId, setTeamId] = useState(0);
  const [title, setTitle] = useState(ASSISTANT);
  const [many, setMany] = useState(false);
  const [lines, setLines] = useState('');
  const [results, setResults] = useState<{ line: string; ok: boolean; error: string; invited: boolean }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<{ person: OrgPerson; check: OrgCheck; name: string } | null>(null);
  const seats = org.org;
  const left = Math.max(0, seats.seats - seats.seats_used);
  const liveTeams = useMemo(() => {
    const open = new Set(org.seasons.filter((s) => !s.archived).map((s) => s.id));
    const leagues = new Set(org.leagues.filter((l) => open.has(l.season_id)).map((l) => l.id));
    return org.teams.filter((t) => t.league_id && leagues.has(t.league_id));
  }, [org]);

  const addOne = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    let said = '';
    const ok = await act(async () => {
      const r = await api.orgAddPerson(c.id, { email, name, coach, team_id: coach && teamId ? teamId : undefined, title });
      said = r.result.invited ? `An invitation was emailed to ${email}. ${coach ? 'It holds a coach seat until they join or you cancel it.' : ''}` : `${r.result.name} was added.`;
      return r;
    });
    setBusy(false);
    if (ok) {
      setName('');
      setEmail('');
      setTeamId(0);
      say(said);
    }
  };
  const addMany = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await act(async () => {
      const r = await api.orgAddPeople(c.id, lines, coach);
      setResults(r.results);
      if (r.results.every((x) => x.ok)) setLines('');
      return r;
    });
    setBusy(false);
  };

  return (
    <>
      <PageHead eyebrow="People / Coaches" title="Coaches & seats" tour="org-coaches" about="Invite coaches and keep track of what they need to finish.">
        <button type="button" className="btn primary" onClick={() => setView('invites')}>
          + Invite coaches
        </button>
      </PageHead>
      <div className="cx-stats">
        <Stat value={`${org.org.seats_used} / ${org.org.seats}`} label="Seats used" note={`${plural(left, 'seat')} available`} warn={left === 0} />
        <Stat value={org.invites.length} label={org.invites.length === 1 ? 'Invitation waiting' : 'Invitations waiting'} note={org.invites.length ? 'Not accepted yet' : 'Nobody is waiting'} onClick={() => setView('invites')} />
        <Stat value={unchecked} label={unchecked === 1 ? 'Coach with missing checks' : 'Coaches with missing checks'} note={unchecked ? 'Needs follow-up' : org.requirements.length ? 'Everyone is cleared' : 'No requirements set'} warn={unchecked > 0} onClick={() => setView('requirements')} />
      </div>
      <SubTabs<PeopleView>
        label="Coaches"
        value={view}
        onChange={setView}
        tabs={[
          ['coaches', 'Coaches'],
          ['invites', 'Invite', org.invites.length],
          ['requirements', 'Requirements', unchecked],
        ]}
      />
      {view === 'invites' && (
      <div className="card org-card">
        <div className="org-card-head">
          <h2>Invite coaches</h2>
          <SeatMeter org={org} />
        </div>
        <p className="muted small">
          Every coach and assistant you invite uses one seat, whether they have joined yet or not. A coach who already pays for Dime Coach themselves uses none. Members who only read and take part in the discussion need no seat. Someone with no Dime Coach account is
          sent an email to create one, and lands in {c.name} when they do.
        </p>
        <div className="seg org-how" role="tablist" aria-label="How to add people">
          <button type="button" role="tab" aria-selected={!many} className={!many ? 'on' : ''} onClick={() => setMany(false)}>
            One person
          </button>
          <button type="button" role="tab" aria-selected={many} className={many ? 'on' : ''} onClick={() => setMany(true)}>
            Several at once
          </button>
        </div>
        {!many ? (
          <form className="org-add" onSubmit={addOne}>
            <Field label="Name">
              <input className="input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Their name" />
            </Field>
            <Field label="Email address" grow>
              <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="coach@example.com" />
            </Field>
            <Field label="Joins as">
              <select className="input" value={coach ? 'coach' : 'member'} onChange={(e) => setCoach(e.target.value === 'coach')}>
                <option value="coach">Coach (uses a seat)</option>
                <option value="member">Member (no seat)</option>
              </select>
            </Field>
            {coach && liveTeams.length > 0 && (
              <>
                <Field label="Team (optional)">
                  <select className="input" value={teamId} onChange={(e) => setTeamId(Number(e.target.value))}>
                    <option value={0}>Decide later</option>
                    {liveTeams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </Field>
                {teamId > 0 && (
                  <Field label="As">
                    <select className="input" value={title} onChange={(e) => setTitle(e.target.value)}>
                      <option>{HEAD}</option>
                      <option>{ASSISTANT}</option>
                    </select>
                  </Field>
                )}
              </>
            )}
            <button className="btn primary" disabled={busy || (coach && left === 0)}>
              {busy ? 'Adding…' : 'Add'}
            </button>
          </form>
        ) : (
          <form className="org-add-many" onSubmit={addMany}>
            <Field label="One person to a line: a name, then their email address">
              <textarea className="input" rows={6} value={lines} onChange={(e) => setLines(e.target.value)} placeholder={'Dana Reyes, dana@example.com\nSam Okafor, sam@example.com'} />
            </Field>
            <div className="org-add-many-foot">
              <select className="input" aria-label="They join as" value={coach ? 'coach' : 'member'} onChange={(e) => setCoach(e.target.value === 'coach')}>
                <option value="coach">Coaches (a seat each)</option>
                <option value="member">Members (no seats)</option>
              </select>
              <button className="btn primary" disabled={busy || !lines.trim()}>
                {busy ? 'Adding…' : 'Add them all'}
              </button>
            </div>
            {results && (
              <ul className="org-results">
                {results.map((r, i) => (
                  <li key={i} className={r.ok ? 'ok' : 'bad'}>
                    <span aria-hidden="true">{r.ok ? '✓' : '✕'}</span> {r.line} <span className="muted">{r.ok ? (r.invited ? 'invitation emailed' : 'added') : r.error}</span>
                  </li>
                ))}
              </ul>
            )}
          </form>
        )}
        {coach && left === 0 && <p className="org-note warn">Every coach seat is in use. Take a seat back from someone under "Coaches", cancel an invitation, or ask for more seats.</p>}
      </div>
      )}

      {view === 'invites' && org.invites.length > 0 && (
        <div className="card org-card">
          <h2>
            Invited, not joined yet <span className="muted">({org.invites.length})</span>
          </h2>
          <ul className="org-rows">
            {org.invites.map((i) => (
              <li key={i.id}>
                <div className="org-row-main">
                  <strong>{i.name || i.email}</strong>
                  {i.name && <span className="muted small">{i.email}</span>}
                  <span className="muted small">
                    {i.coach ? (i.team ? `${i.title} of ${i.team}` : 'Coach') : 'Member'} · invited {ago(i.invited_at)}
                    {i.invited_by && ` by ${i.invited_by}`}
                  </span>
                </div>
                {i.coach && <span className="kind">Holds a seat</span>}
                {i.expired && <span className="kind warn">Link ran out</span>}
                <span className="row-actions">
                  <button type="button" className="btn small" onClick={() => act(() => api.orgResendInvite(c.id, i.id), `The invitation was sent to ${i.email} again.`)}>
                    Send again
                  </button>
                  <button type="button" className="btn small danger" onClick={() => act(() => api.orgCancelInvite(c.id, i.id), 'The invitation was cancelled.')}>
                    Cancel
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {view === 'coaches' && (org.org.features.some((f) => !f.on) || headless.length > 0) && (
        <div className="org-coach-notes">
          {org.org.features.some((f) => !f.on) && (
            <section className="card org-locked" aria-label="Not on this plan">
              <span className="muted small">Not on {org.org.tier ? `the ${org.org.tier.name} tier` : 'this plan'}</span>
              <strong>
                {org.org.features
                  .filter((f) => !f.on)
                  .map((f) => f.label)
                  .join(', ')}
              </strong>
              <span className="muted small">Coaches on one of your seats see these locked. A coach on an account of their own has whatever that account gives them.</span>
            </section>
          )}
          {headless.length > 0 && (
            <section className="card org-locked" aria-label="Teams that still need a head coach">
              <span className="muted small">Teams that still need a head coach</span>
              <span className="org-headless">
                {headless.map((t) => (
                  <span key={t.id} className="chip">
                    {[org.leagues.find((l) => l.id === t.league_id)?.name, t.name].filter(Boolean).join(' ')}
                  </span>
                ))}
              </span>
              <span className="muted small">Assign one from the division's page under Programs.</span>
            </section>
          )}
        </div>
      )}
      {view === 'coaches' && (
      <div className="card org-card">
        <h2>
          Who coaches what <span className="muted">({plural(org.people.filter((p) => p.coach).length, 'coach', 'coaches')})</span>
        </h2>
        <div className="table-scroll">
          <table className="table org-people">
            <thead>
              <tr>
                <th>Person</th>
                <th>Seat</th>
                <th>Account</th>
                <th>Teams</th>
                <th>Last active</th>
                {org.requirements.map((r) => (
                  <th key={r.id}>{r.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {org.people.map((p) => (
                <tr key={p.id}>
                  <td>
                    <StatusDot id={p.id} /> <strong>{p.name}</strong>
                    {p.id === app.user.id && <span className="kind">You</span>}
                    {p.role !== 'member' && <span className="kind">{p.role === 'creator' ? 'Creator' : 'Admin'}</span>}
                    {p.email && <div className="muted small">{p.email}</div>}
                  </td>
                  <td>
                    <button
                      type="button"
                      className={`chip toggle perm-chip ${p.coach ? 'on' : ''}`}
                      aria-pressed={p.coach}
                      title={p.coach ? 'Take the seat back. They stay a member and come off their teams.' : 'Give them a coach seat'}
                      onClick={async () => {
                        if (
                          p.coach &&
                          p.teams.length > 0 &&
                          !(await confirmDialog({ title: `Take the coach seat back from ${p.name}?`, body: `They come off ${p.teams.map((t) => t.name).join(', ')}. What they wrote there is copied to their own account, so they keep it.`, confirmLabel: 'Take the seat back', danger: true }))
                        )
                          return;
                        act(() => api.orgSetCoach(c.id, p.id, !p.coach));
                      }}
                    >
                      <span aria-hidden="true">{p.coach ? '✓' : '–'}</span>
                      Coach
                    </button>
                  </td>
                  <td className="muted">{!p.coach ? '–' : p.own ? 'Own account, no seat used' : 'Organization seat'}</td>
                  <td>{p.teams.length ? p.teams.map((t) => `${t.name}${t.title === HEAD ? ' (head)' : ''}`).join(', ') : <span className="muted">None yet</span>}</td>
                  <td className="muted">{p.last_active_at ? ago(p.last_active_at) : 'Not yet'}</td>
                  {p.compliance.map((k) => (
                    <td key={k.requirement_id}>
                      {p.coach ? (
                        <button type="button" className={`org-check ${k.state}`} onClick={() => setCheck({ person: p, check: k, name: org.requirements.find((r) => r.id === k.requirement_id)?.name ?? '' })}>
                          {CHECK_WORD[k.state]}
                          {k.expires_on && k.state !== 'missing' && <span className="muted small"> to {fmtDateShort(k.expires_on)}</span>}
                        </button>
                      ) : (
                        <span className="muted">–</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {view === 'requirements' && <Requirements c={c} org={org} act={act} />}
      {check && (
        <CheckModal
          c={c}
          entry={check}
          onClose={() => setCheck(null)}
          save={async (b) => {
            if (await act(() => api.orgSetCheck(c.id, check.person.id, check.check.requirement_id, b), 'Saved.')) setCheck(null);
          }}
        />
      )}
    </>
  );
}

function Requirements({ c, org, act }: Pick<OrgPanelProps, 'c' | 'org' | 'act'>) {
  const [name, setName] = useState('');
  return (
    <div className="card org-card">
      <h2>What every coach needs</h2>
      <p className="muted small">
        Things your coaches must have before they take the floor, such as a background check or a safety course. Each one becomes a column above, where you record the date it was done and when it runs
        out. Dime Coach flags it 30 days before.
      </p>
      {org.requirements.length > 0 && (
        <ul className="org-chips">
          {org.requirements.map((r) => (
            <li key={r.id} className="chip">
              {r.name}
              <button
                type="button"
                aria-label={`Remove ${r.name}`}
                onClick={async () => {
                  if (await confirmDialog({ title: `Stop tracking "${r.name}"?`, body: 'The dates recorded for it are removed for every coach.', confirmLabel: 'Remove', danger: true })) act(() => api.orgRemoveRequirement(c.id, r.id));
                }}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="join-row"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await act(() => api.orgAddRequirement(c.id, name))) setName('');
        }}
      >
        <input className="input" required maxLength={60} aria-label="A new requirement" placeholder="Background check" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn">Add requirement</button>
      </form>
    </div>
  );
}

function CheckModal({ entry, onClose, save }: { c: CommunityDetail; entry: { person: OrgPerson; check: OrgCheck; name: string }; onClose: () => void; save: (b: { done_on: string; expires_on: string; note: string }) => void }) {
  const [done, setDone] = useState(entry.check.done_on);
  const [expires, setExpires] = useState(entry.check.expires_on);
  const [note, setNote] = useState(entry.check.note);
  return (
    <Modal title={`${entry.name}: ${entry.person.name}`} onClose={onClose}>
      <form
        className="fields stack"
        onSubmit={(e) => {
          e.preventDefault();
          save({ done_on: done, expires_on: expires, note });
        }}
      >
        <Field label="Done on">
          <input className="input" type="date" value={done} onChange={(e) => setDone(e.target.value)} />
        </Field>
        <Field label="Runs out on (leave empty if it never does)">
          <input className="input" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
        </Field>
        <Field label="Note">
          <input className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Certificate number, who checked it" />
        </Field>
        <div className="modal-actions">
          {entry.check.done_on && (
            <button type="button" className="btn" onClick={() => save({ done_on: '', expires_on: '', note: '' })}>
              Clear
            </button>
          )}
          <button className="btn primary">Save</button>
        </div>
      </form>
    </Modal>
  );
}

// --- Leagues, teams and the schedule --------------------------------------------------
const STATUS_WORD: Record<OrgGame['status'], string> = { scheduled: '', final: 'Final', postponed: 'Postponed', cancelled: 'Cancelled' };

/** How far something has got: the games played out of the games on its schedule, as a bar and in words. */
function Progress({ played, total }: { played: number; total: number }) {
  if (!total) return <span className="muted small">No games yet</span>;
  const label = `${played} of ${total} ${total === 1 ? 'game' : 'games'} played`;
  return (
    <span className="sd-progress" role="img" aria-label={label} title={label}>
      <span className={`sd-progress-bar ${played >= total ? 'done' : ''}`}>
        <span style={{ width: `${Math.round((played / total) * 100)}%` }} />
      </span>
      <span className="muted small">
        {played} of {total}
      </span>
    </span>
  );
}

export function OrgTeams({ c, org, act, fail, say, focus, toPlayers, scope, onScope, toMessage, shares, canShare, onShareTo, onPreview }: OrgPanelProps & { /** What is in the library, to show what was shared with a division. */ shares?: CommunityShare[]; canShare?: boolean; onShareTo?: (leagueId: number) => void; onPreview?: (s: CommunityShare) => void } & { focus?: { leagueId?: number; /** Open straight on building that division's schedule. */ build?: boolean } | null; /** Goes to putting a division's players on teams. */ toPlayers?: (leagueId: number) => void }) {
  const app = useApp();
  const manage = org.can.leagues && !org.org.lapsed;
  const [seasonId, setSeasonId] = useState(() => org.leagues.find((l) => l.id === focus?.leagueId)?.season_id ?? scope?.seasonId ?? 0);
  const [games, setGames] = useState<OrgGames | null>(null);
  const [coachFor, setCoachFor] = useState<OrgTeam | null>(null);
  const [editing, setEditing] = useState<{ league: OrgLeague; game: OrgGame | null } | null>(null);
  const [building, setBuilding] = useState<OrgLeague | null>(() => (focus?.build ? (org.leagues.find((l) => l.id === focus.leagueId) ?? null) : null));
  /** The sport a division is being added to, '' for one still to choose, or null when nothing is being added. */
  const [addLeague, setAddLeague] = useState<string | null>(null);
  const [addSport, setAddSport] = useState(false);
  /** The division teams are being made for. */
  const [teamsFor, setTeamsFor] = useState<OrgLeague | null>(null);
  /** The sport being looked at. With none, the page is the whole season. */
  const [sportId, setSportId] = useState(() => {
    const l = org.leagues.find((x) => x.id === focus?.leagueId);
    return (l && org.sports.find((s) => s.season_id === l.season_id && s.name.toLowerCase() === l.sport.toLowerCase())?.id) || (focus?.leagueId ? 0 : (scope?.sportId ?? 0));
  });
  /** Whether the page is the list of every season, to choose one from. It is where the page opens, unless it was sent somewhere or there is only one season. */
  const [allSeasons, setAllSeasons] = useState(() => !focus?.leagueId && !scope?.seasonId && org.seasons.length !== 1);
  const [signups, setSignups] = useState<OrgSignup[] | null>(null);
  const [rolling, setRolling] = useState(false);
  /** The program whose first and last day are being changed. */
  const [dating, setDating] = useState<OrgSport | null>(null);
  /** The four steps of setting up a new program, in place of the page. */
  const [wizard, setWizard] = useState(false);
  /** The league being looked at in full. With none, the page is the overview of all of them. */
  const [openId, setOpenId] = useState(focus?.leagueId ?? scope?.leagueId ?? 0);
  /** The team being looked at, inside the open league. */
  const [teamId, setTeamId] = useState(0);
  const season = org.seasons.find((s) => s.id === seasonId) ?? org.seasons[0] ?? null;
  const leagues = season
    ? org.leagues.filter((l) => l.season_id === season.id).sort((a, b) => a.sport.localeCompare(b.sport) || a.name.localeCompare(b.name, undefined, { numeric: true }))
    : [];
  const open = leagues.find((l) => l.id === openId) ?? null;
  const seasonSports: OrgSport[] = season ? org.sports.filter((s) => s.season_id === season.id) : [];
  const sportOf = (l: OrgLeague) => seasonSports.find((s) => s.name.toLowerCase() === l.sport.toLowerCase()) ?? null;
  const sport = open ? sportOf(open) : (seasonSports.find((s) => s.id === sportId) ?? null);
  const inSport = sport ? leagues.filter((l) => l.sport.toLowerCase() === sport.name.toLowerCase()) : leagues;
  const pickDivision = (id: number) => {
    const l = leagues.find((x) => x.id === id);
    if (l) setSportId(sportOf(l)?.id ?? 0);
    setOpenId(id);
    setTeamId(0);
  };
  useReportScope(onScope, season?.id ?? 0, sport?.id ?? 0, open?.id ?? 0);
  const leagueTeams = open ? org.teams.filter((t) => t.league_id === open.id) : [];
  const team = leagueTeams.find((t) => t.id === teamId) ?? null;
  /** The open division's teams a manager still has to find a head coach for. */
  const needHead = manage && open ? leagueTeams.filter((t) => !t.coaches.some((x) => x.head)) : [];
  const seasonTeams = org.teams.filter((t) => leagues.some((l) => l.id === t.league_id));
  const toSeason = (id: number) => {
    setSeasonId(id);
    setSportId(0);
    setOpenId(0);
    setTeamId(0);
    setAllSeasons(false);
  };
  // Where you are, one step for each level gone into. Pressing a step goes to the page that lists every one of its kind:
  // the season to every season, the sport to the season's sports, the division to the sport's divisions, the team to the division's teams.
  const crumbs: Crumb[] = allSeasons
    ? []
    : [
        ...(season ? [{ label: 'Season', value: `${season.name}${season.archived ? ' (archived)' : ''}`, to: () => setAllSeasons(true) }] : []),
        ...(sport
          ? [
              {
                label: 'Sport',
                value: sport.name,
                sport: sport.name,
                to: () => {
                  setSportId(0);
                  setOpenId(0);
                  setTeamId(0);
                },
              },
            ]
          : []),
        ...(open
          ? [
              {
                label: 'Division',
                value: open.name,
                to: () => {
                  setSportId(sportOf(open)?.id ?? 0);
                  setOpenId(0);
                  setTeamId(0);
                },
              },
            ]
          : []),
        ...(open && team ? [{ label: 'Team', value: team.name, to: () => setTeamId(0) }] : []),
      ];

  useEffect(() => {
    api.orgGames(c.id).then(setGames).catch(fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id, org.teams.length]);
  // How many signed up for each division, for the people who look after the divisions.
  useEffect(() => {
    setSignups(null);
    if (!season || !org.can.leagues) return;
    api
      .orgSignups(c.id, season.id)
      .then((d) => setSignups(d.signups))
      .catch(() => setSignups([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id, season?.id, org.waiting, org.teams.length]);
  /** Whether the bars of how far things have got are shown: the organization's own choice, under Settings. */
  const bars = org.org.season_progress;
  /** The games played and the games there are, in some divisions. A game called off is not one there is. */
  const progressOf = (leagueIds: number[]) => {
    const list = (games?.games ?? []).filter((g) => leagueIds.includes(g.league_id) && g.status !== 'cancelled');
    return { played: list.filter((g) => g.status === 'final').length, total: list.length };
  };
  /** Where each division stands: its teams, its sign-ups, and the next thing it needs. */
  const rows = inSport.map((l) => {
    const ts = org.teams.filter((t) => t.league_id === l.id);
    const regs = (signups ?? []).filter((g) => g.league_id === l.id);
    const waiting = regs.filter((g) => !g.team_id).length;
    const bare = ts.filter((t) => !t.coaches.some((x) => x.head));
    const state: 'teams' | 'seed' | 'coach' | 'ready' = ts.length === 0 ? 'teams' : waiting > 0 ? 'seed' : bare.length ? 'coach' : 'ready';
    return { l, f: { ts, regs: regs.length, waiting, bare, state } };
  });
  type DivisionRow = (typeof rows)[number];
  /** What a manager still has to do, one line for each division and job. */
  const todo: { key: string; kind: 'teams' | 'seed' | 'coach'; title: string; sub: string; run: () => void }[] =
    manage && !open
      ? rows.flatMap(({ l, f }) => {
          if (f.state === 'teams') return [{ key: `t${l.id}`, kind: 'teams' as 'teams' | 'seed' | 'coach', title: `${l.name} – create teams`, sub: `${l.sport} · ${f.regs ? `${plural(f.regs, 'sign-up')} waiting` : 'No teams yet'}`, run: () => setTeamsFor(l) }];
          return [
            ...(f.waiting ? [{ key: `s${l.id}`, kind: 'seed' as 'teams' | 'seed' | 'coach', title: `${l.name} – ${plural(f.waiting, 'player')} not on a team`, sub: `${l.sport} · Ready for seeding`, run: () => toPlayers?.(l.id) }] : []),
            ...(f.bare.length
              ? [{ key: `c${l.id}`, kind: 'coach' as 'teams' | 'seed' | 'coach', title: `${l.name} – assign ${f.bare.length === 1 ? 'a coach' : 'coaches'}`, sub: `${l.sport} · ${f.bare.length === 1 ? `${f.bare[0].name} has no head coach` : `${f.bare.length} teams have no head coach`}`, run: () => setCoachFor(f.bare[0]) }]
              : []),
          ];
        })
      : [];
  const needTeams = todo.filter((x) => x.kind === 'teams');
  const seedJob = todo.find((x) => x.kind === 'seed');
  const coachJob = todo.find((x) => x.kind === 'coach');
  const toSeed = rows.reduce((n, { f }) => n + (f.ts.length ? f.waiting : 0), 0);
  const coachIssues = rows.reduce((n, { f }) => n + f.bare.length, 0);
  const next = [
    ...(needTeams.length ? [{ icon: ICONS.group, label: `Create teams for ${plural(needTeams.length, 'division')}`, run: needTeams[0].run }] : []),
    ...(toSeed && seedJob ? [{ icon: ICONS.shuffle, label: `Seed ${plural(toSeed, 'sign-up')}`, run: seedJob.run }] : []),
    ...(coachIssues && coachJob ? [{ icon: ICONS.person, label: `Resolve ${plural(coachIssues, 'coach issue')}`, run: coachJob.run }] : []),
  ];
  const rowMenu = ({ l, f }: DivisionRow): MenuItem[] => [
    { label: 'Open division', onSelect: () => pickDivision(l.id) },
    { label: 'Add teams', onSelect: () => setTeamsFor(l) },
    ...(f.ts.length >= 2 ? [{ label: 'Build the schedule', onSelect: () => setBuilding(l) }] : []),
    {
      label: 'Rename',
      onSelect: async () => {
        const name = await promptDialog({ title: 'Rename the division', initial: l.name, confirmLabel: 'Rename' });
        if (name) act(() => api.orgUpdateLeague(c.id, l.id, { name, age_group: l.age_group }));
      },
    },
    ...(f.ts.length === 0 ? [{ label: 'Delete this division', danger: true, onSelect: () => act(() => api.orgDeleteLeague(c.id, l.id), 'The division was deleted.') }] : []),
  ];
  /** Divisions as a table: one line each, with what it has and the next thing to do for it. */
  const table = (list: DivisionRow[], withSport: boolean) => (
    <div className="sd-scroll">
      <table className="sd-table">
        <thead>
          <tr>
            <th>Division</th>
            {withSport && <th>Sport</th>}
            {manage && <th className="num">Sign-ups</th>}
            <th className="num">Teams</th>
            <th className="sd-wide">Coach</th>
            {bars && <th>Games played</th>}
            {manage && <th>Status</th>}
            <th aria-label="What to do next" />
          </tr>
        </thead>
        <tbody>
          {list.map((row) => {
            const { l, f } = row;
            return (
              <tr key={l.id}>
                <td>
                  <button type="button" className="link sd-name" onClick={() => pickDivision(l.id)}>
                    {l.name}
                  </button>
                  {f.ts.some((t) => t.mine) && <span className="kind">Your team</span>}
                  {(l.gender || l.age_group) && <span className="muted small sd-about">{[GENDER_WORD[l.gender], l.age_group].filter(Boolean).join(' · ')}</span>}
                </td>
                {withSport && <td>{l.sport}</td>}
                {manage && <td className="num" data-label="Sign-ups">{signups ? f.regs : '…'}</td>}
                <td className="num" data-label="Teams">{f.ts.length || <span className="muted">—</span>}</td>
                <td className="sd-wide">
                  {f.ts.length === 0 ? (
                    <span className="muted">—</span>
                  ) : f.bare.length === 0 ? (
                    <span className="sd-ok">
                      <Icon d={ICONS.check} size={14} /> {f.ts.length === 1 ? 'Coach assigned' : 'All assigned'}
                    </span>
                  ) : (
                    `${f.ts.length - f.bare.length} of ${f.ts.length}`
                  )}
                </td>
                {bars && (
                  <td data-label="Games played">
                    <Progress {...progressOf([l.id])} />
                  </td>
                )}
                {manage && (
                  <td>
                    {f.state === 'teams' ? <Pill tone="warn">Needs teams</Pill> : f.state === 'seed' ? <Pill tone="ok">Ready for seeding</Pill> : f.state === 'coach' ? <Pill tone="bad">Coach missing</Pill> : <Pill tone="ok">Ready</Pill>}
                  </td>
                )}
                <td className="sd-acts">
                  <span>
                    {manage && f.state === 'teams' ? (
                      <button type="button" className="btn small primary" onClick={() => setTeamsFor(l)}>
                        <Icon d={ICONS.group} size={15} /> Create teams
                      </button>
                    ) : manage && f.state === 'seed' && toPlayers ? (
                      <button type="button" className="btn small" onClick={() => toPlayers(l.id)}>
                        <Icon d={ICONS.shuffle} size={15} /> Seed sign-ups
                      </button>
                    ) : manage && f.state === 'coach' ? (
                      <button type="button" className="btn small" onClick={() => setCoachFor(f.bare[0])}>
                        <Icon d={ICONS.person} size={15} /> Assign coach
                      </button>
                    ) : (
                      <button type="button" className="btn small" onClick={() => pickDivision(l.id)}>
                        <Icon d={ICONS.open} size={14} /> Open division
                      </button>
                    )}
                    {manage && <MoreMenu items={rowMenu(row)} label={`More for ${l.name}`} />}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
  const actGames = async (fn: () => Promise<OrgGames>, done = '') => {
    try {
      setGames(await fn());
      say(done);
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  };

  const newSeason = async () => {
    const name = await promptDialog({ title: 'Name the season', body: 'Such as "Winter 2026-27". Divisions and teams go inside it.', confirmLabel: 'Start season' });
    if (name) act(() => api.orgAddSeason(c.id, name), `${name} is ready. Add its sports and divisions next.`);
  };
  const seasonMenuOf = (x: Org['seasons'][number]): MenuItem[] => [
    {
      label: 'Rename',
      onSelect: async () => {
        const name = await promptDialog({ title: 'Rename the season', initial: x.name, confirmLabel: 'Rename' });
        if (name) act(() => api.orgUpdateSeason(c.id, x.id, { name }));
      },
    },
    { label: x.archived ? 'Reopen this season' : 'Archive this season', onSelect: () => act(() => api.orgUpdateSeason(c.id, x.id, { archived: !x.archived }), x.archived ? 'The season is open again.' : 'The season was archived. Its teams and results are kept.') },
    ...(!org.leagues.some((l) => l.season_id === x.id) ? [{ label: 'Delete this empty season', danger: true, onSelect: () => act(() => api.orgDeleteSeason(c.id, x.id)) }] : []),
  ];
  const seasonMenu: MenuItem[] = season ? seasonMenuOf(season) : [];

  if (wizard)
    return (
      <ProgramWizard
        c={c}
        org={org}
        act={act}
        seasonId={allSeasons ? 0 : (season?.id ?? 0)}
        onClose={() => setWizard(false)}
        onDone={(made) => {
          setWizard(false);
          setAllSeasons(false);
          setSeasonId(made.season_id);
          setSportId(made.sport_id);
          setOpenId(0);
          setTeamId(0);
        }}
      />
    );
  if (!org.seasons.length)
    return (
      <div className="card org-empty">
        <h2>Divisions and teams</h2>
        {manage ? (
          <>
            <p>
              Start with a <strong>season</strong>, such as "Winter 2026-27". Inside it go your <strong>sports</strong>, inside each sport its <strong>divisions</strong> (one for each age group), and inside each division its <strong>teams</strong>. Then
              assign coaches and build the schedule.
            </p>
            <button type="button" className="btn primary" onClick={() => setWizard(true)}>
              <Icon d={ICONS.plus} size={15} /> New program
            </button>
          </>
        ) : (
          <p className="muted">{c.name} has not set up its divisions yet.</p>
        )}
      </div>
    );

  if (allSeasons)
    return (
      <>
        <PageHead eyebrow="Programs" title="Seasons" tour="org-programs" about="Each season holds its sports, and each sport its divisions and teams. Choose one to open it.">
          {manage && (
            <>
              <button type="button" className="btn primary" onClick={newSeason}>
                <Icon d={ICONS.plus} size={15} /> New season
              </button>
              <MoreMenu items={[{ label: 'Set up a whole program, step by step', onSelect: () => setWizard(true) }]} label="More ways to start" />
            </>
          )}
        </PageHead>
        <section className="card cx-card" aria-label="Seasons">
          <div className="sd-scroll">
            <table className="sd-table sd-index">
              <thead>
                <tr>
                  <th>Season</th>
                  <th className="num">Sports</th>
                  <th className="num">Divisions</th>
                  <th className="num">Teams</th>
                  {bars && <th>Games played</th>}
                  <th>Status</th>
                  <th aria-label="Open it" />
                </tr>
              </thead>
              <tbody>
                {org.seasons.map((x) => {
                  const ls = org.leagues.filter((l) => l.season_id === x.id);
                  return (
                    <tr key={x.id}>
                      <td>
                        <button type="button" className="link sd-name" onClick={() => toSeason(x.id)}>
                          {x.name}
                        </button>
                      </td>
                      <td className="num" data-label="Sports">{org.sports.filter((sp) => sp.season_id === x.id).length || <span className="muted">—</span>}</td>
                      <td className="num" data-label="Divisions">{ls.length || <span className="muted">—</span>}</td>
                      <td className="num" data-label="Teams">{org.teams.filter((t) => ls.some((l) => l.id === t.league_id)).length || <span className="muted">—</span>}</td>
                      {bars && (
                        <td data-label="Games played">
                          <Progress {...progressOf(ls.map((l) => l.id))} />
                        </td>
                      )}
                      <td>{x.archived ? <Pill tone="plain">Archived</Pill> : <Pill tone="ok">Open</Pill>}</td>
                      <td className="sd-acts">
                        <span>
                          <button type="button" className="btn small" onClick={() => toSeason(x.id)}>
                            <Icon d={ICONS.open} size={14} /> Open
                          </button>
                          {manage && <MoreMenu items={seasonMenuOf(x)} label={`More for ${x.name}`} />}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </>
    );

  return (
    <>
      <Crumbs items={crumbs} />
      {!open && season && !sport && (
        <PageHead eyebrow="Programs / Season" title={season.name} sub={`${plural(seasonSports.length, 'sport')} · ${plural(leagues.length, 'division')} · ${plural(seasonTeams.length, 'team')}${season.archived ? ' · archived' : ''}`}>
          {manage && (
            <>
              <button type="button" className="btn primary" onClick={() => setWizard(true)}>
                <Icon d={ICONS.plus} size={15} /> New sport
              </button>
              <MoreMenu items={[{ label: 'Add a sport with nothing in it', onSelect: () => setAddSport(true) }, { label: 'Copy this season', onSelect: () => setRolling(true) }, ...seasonMenu]} label="More for this season" />
            </>
          )}
        </PageHead>
      )}
      {!open && season && sport && (
        <PageHead
          eyebrow="Programs / Sport"
          title={sport.name}
          sub={
            <>
              {season.name} · {plural(inSport.length, 'division')} · {plural(org.teams.filter((t) => inSport.some((l) => l.id === t.league_id)).length, 'team')}
              {(sport.starts_on || sport.ends_on) && ` · ${sport.starts_on ? fmtDateShort(sport.starts_on) : '…'} to ${sport.ends_on ? fmtDateShort(sport.ends_on) : '…'}`} <Pill tone={sport.status === 'active' ? 'ok' : sport.status === 'setup' ? 'warn' : 'plain'}>{PROGRAM_STATE[sport.status]}</Pill>
            </>
          }
        >
          {manage && (
            <>
              <button type="button" className="btn primary" onClick={() => setAddLeague(sport.name)}>
                <Icon d={ICONS.plus} size={15} /> New division
              </button>
              <MoreMenu
                label={`More for ${sport.name}`}
                items={[
                  ...(sport.status !== 'active' ? [{ label: 'Mark as active', onSelect: () => act(() => api.orgUpdateProgram(c.id, sport.id, { status: 'active' }), `${season.name} ${sport.name} is active.`) }] : []),
                  ...(sport.status !== 'setup' ? [{ label: 'Mark as setting up', onSelect: () => act(() => api.orgUpdateProgram(c.id, sport.id, { status: 'setup' })) }] : []),
                  ...(sport.status !== 'archived' ? [{ label: 'Archive this program', onSelect: () => act(() => api.orgUpdateProgram(c.id, sport.id, { status: 'archived' }), `${season.name} ${sport.name} was archived. Its teams and results are kept.`) }] : []),
                  { label: 'Change its dates', onSelect: () => setDating(sport) },
                ]}
              />
              {inSport.length === 0 && (
                <MoreMenu
                  items={[
                    {
                      label: `Take ${sport.name} out of ${season.name}`,
                      danger: true,
                      onSelect: async () => {
                        if (await act(() => api.orgDeleteSport(c.id, sport.id), `${sport.name} was taken out of ${season.name}.`)) setSportId(0);
                      },
                    },
                  ]}
                  label={`More for ${sport.name}`}
                />
              )}
            </>
          )}
        </PageHead>
      )}
      {/* The season: its sports, each with its divisions. A line opens the division, or does the next thing it needs. */}
      {!open && season && (
        <div className={`sd ${manage && leagues.length > 0 ? 'two' : ''}`}>
          <section className="card cx-card sd-main" aria-label={sport ? 'Divisions' : 'Sports'}>
            <div className="sd-head">
              <h2>{sport ? 'Divisions' : 'Sports'}</h2>
            </div>
            {seasonSports.length === 0 && <p className="muted">{manage ? 'No sports in this season yet. Press "New sport" to set one up with its divisions and teams.' : 'No sports in this season yet.'}</p>}
            {sport &&
              (rows.length ? (
                table(rows, false)
              ) : (
                <p className="muted">{manage ? `No ${sport.name} divisions yet. Add one for each age group, such as "Boys 12 and under".` : `No ${sport.name} divisions yet.`}</p>
              ))}
            {/* The season's sports, one to a line. A line opens the sport, where its divisions are. */}
            {!sport && seasonSports.length > 0 && (
              <div className="sd-scroll">
                <table className="sd-table sd-index">
                  <thead>
                    <tr>
                      <th>Sport</th>
                      <th className="num">Divisions</th>
                      {manage && <th className="num">Sign-ups</th>}
                      <th className="num">Teams</th>
                      {bars && <th>Games played</th>}
                      <th>Status</th>
                      <th aria-label="Open it" />
                    </tr>
                  </thead>
                  <tbody>
                    {seasonSports.map((sp) => {
                      const mine = rows.filter(({ l }) => l.sport.toLowerCase() === sp.name.toLowerCase());
                      return (
                        <tr key={sp.id}>
                          <td>
                            <button type="button" className="link sd-name sd-sport-name" onClick={() => setSportId(sp.id)}>
                              <SportIcon sport={sp.name} size={22} colored />
                              {sp.name}
                            </button>
                          </td>
                          <td className="num" data-label="Divisions">{mine.length || <span className="muted">—</span>}</td>
                          {manage && <td className="num" data-label="Sign-ups">{signups ? mine.reduce((n, { f }) => n + f.regs, 0) : '…'}</td>}
                          <td className="num" data-label="Teams">{mine.reduce((n, { f }) => n + f.ts.length, 0) || <span className="muted">—</span>}</td>
                          {bars && (
                            <td data-label="Games played">
                              <Progress {...progressOf(mine.map(({ l }) => l.id))} />
                            </td>
                          )}
                          <td>
                            <Pill tone={sp.status === 'active' ? 'ok' : sp.status === 'setup' ? 'warn' : 'plain'}>{PROGRAM_STATE[sp.status]}</Pill>
                          </td>
                          <td className="sd-acts">
                            <span>
                              <button type="button" className="btn small" onClick={() => setSportId(sp.id)}>
                                <Icon d={ICONS.open} size={14} /> Open
                              </button>
                              {manage && (
                                <MoreMenu
                                  label={`More for ${sp.name}`}
                                  items={[
                                    { label: 'New division', onSelect: () => setAddLeague(sp.name) },
                                    { label: 'Change its dates', onSelect: () => setDating(sp) },
                                    ...(mine.length === 0 ? [{ label: `Take ${sp.name} out of ${season.name}`, danger: true, onSelect: () => act(() => api.orgDeleteSport(c.id, sp.id), `${sp.name} was taken out of ${season.name}.`) }] : []),
                                  ]}
                                />
                              )}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          {manage && leagues.length > 0 && (
            <aside className="sd-side">
              {todo.length > 0 && (
                <section className="card org-attention" aria-label="Needs attention">
                  <header>
                    <span className="cx-alert-sign" aria-hidden="true">
                      !
                    </span>
                    <div>
                      <h2>Needs attention</h2>
                    </div>
                    <span className="org-attention-count" title={plural(todo.length, 'thing')}>
                      {todo.length}
                    </span>
                  </header>
                  <ul className="cx-rows">
                    {todo.slice(0, 6).map((x) => (
                      <Row
                        key={x.key}
                        lead={
                          <span className={`sd-sign ${x.kind === 'seed' ? '' : 'warn'}`} aria-hidden="true">
                            <Icon d={x.kind === 'coach' ? ICONS.person : ICONS.group} size={18} />
                          </span>
                        }
                        title={x.title}
                        sub={x.sub}
                        onClick={x.run}
                      />
                    ))}
                  </ul>
                  {todo.length > 6 && <p className="muted small sd-more">And {todo.length - 6} more. Each division's line on the left says what it needs.</p>}
                </section>
              )}
              <section className="card cx-card sd-next" aria-label="Recommended next actions">
                <div className="sd-next-head">
                  <span className="sd-sign" aria-hidden="true">
                    <Icon d={ICONS.forward} size={18} />
                  </span>
                  <h2>Recommended next actions</h2>
                </div>
                {next.length === 0 ? (
                  <p className="muted small">Nothing to do right now: every division {sport ? `in ${sport.name} ` : ''}has its teams, its players are on them, and each team has a head coach.</p>
                ) : (
                  <>
                    <p className="muted small">
                      Keep {sport ? `${sport.name} in ` : ''}
                      {season.name} on track with these next steps.
                    </p>
                    {next.map((n, i) => (
                      <button key={n.label} type="button" className={`btn sd-action ${i === 0 ? 'primary' : ''}`} onClick={n.run}>
                        <Icon d={n.icon} size={16} />
                        <span>{n.label}</span>
                        <Icon d={ICONS.arrow} size={15} />
                      </button>
                    ))}
                  </>
                )}
              </section>
            </aside>
          )}
        </div>
      )}
      {open && !team && (
        <div className={`org-division ${needHead.length ? 'two' : ''}`}>
          <LeagueCard
            key={open.id}
            c={c}
            org={org}
            league={open}
            manage={manage}
            teams={leagueTeams}
            games={(games?.games ?? []).filter((g) => g.league_id === open.id)}
            standings={games?.standings[open.id] ?? []}
            act={act}
            actGames={actGames}
            onCoach={setCoachFor}
            onGame={(game) => setEditing({ league: open, game })}
            onBuild={() => setBuilding(open)}
            openTeam={(t) => app.openTeam(true, t.id)}
            onTeam={(t) => setTeamId(t.id)}
            onTold={toMessage}
            onNewTeam={() => setTeamsFor(open)}
          />
          {manage && onShareTo && (
            <section className="card cx-card org-shared" aria-label="Shared with this division's coaches">
              <div className="org-shared-head">
                <div>
                  <h2>Shared with this division's coaches</h2>
                  <p className="muted small">Push practice plans, plays and drills so every coach starts from the same page.</p>
                </div>
                <button type="button" className="btn" disabled={!canShare} title={canShare ? undefined : 'Turn on sharing of drills, plays or practice plans under Settings first'} onClick={() => onShareTo(open.id)}>
                  Share something
                </button>
              </div>
              {(shares ?? []).filter((x) => x.league_id === open.id).length === 0 ? (
                <p className="muted small">Nothing yet. What you share is in the library for every coach, and this division's coaches are told about it.</p>
              ) : (
                <div className="org-shared-list">
                  {(shares ?? [])
                    .filter((x) => x.league_id === open.id)
                    .map((x) => (
                      <button key={x.id} type="button" onClick={() => onPreview?.(x)}>
                        <span className="org-shared-kind">{x.kind === 'plan' ? 'Practice plan' : x.kind === 'play' ? 'Play' : 'Drill'}</span>
                        <strong>{x.title}</strong>
                        <span className="muted small">Shared by {x.by}</span>
                      </button>
                    ))}
                </div>
              )}
            </section>
          )}
          {needHead.length > 0 && (
            <aside className="card org-attention" aria-label="Needs attention">
              <header>
                <span className="cx-alert-sign" aria-hidden="true">
                  !
                </span>
                <div>
                  <h2>Needs attention</h2>
                  <span className="muted small">Teams that need a head coach assigned.</span>
                </div>
                <span className="org-attention-count" title={plural(needHead.length, 'team')}>
                  {needHead.length}
                </span>
              </header>
              <div className="cx-alerts">
                {needHead.map((t) => (
                  <Alert key={t.id} title={`${t.name} has no head coach`} action="Assign" onAction={() => setCoachFor(t)} />
                ))}
              </div>
            </aside>
          )}
        </div>
      )}
      {open && team && (
        <TeamPage
          org={org}
          league={open}
          team={team}
          games={(games?.games ?? []).filter((g) => g.league_id === open.id)}
          standings={games?.standings[open.id] ?? []}
          manage={manage}
          onCoach={() => setCoachFor(team)}
          openTeam={() => app.openTeam(true, team.id)}
        />
      )}

      {addLeague !== null && season && <LeagueModal c={c} seasonId={season.id} seasonName={season.name} sport={addLeague} leagues={leagues} teams={org.teams} act={act} onClose={() => setAddLeague(null)} />}
      {addSport && season && <SportModal c={c} seasonId={season.id} seasonName={season.name} have={seasonSports.map((s) => s.name)} act={act} onClose={() => setAddSport(false)} />}
      {teamsFor && <TeamsModal c={c} league={teamsFor} signedUp={(signups ?? []).filter((g) => g.league_id === teamsFor.id).length} act={act} onClose={() => setTeamsFor(null)} />}
      {dating && <ProgramDatesModal program={dating} onClose={() => setDating(null)} save={async (b) => (await act(() => api.orgUpdateProgram(c.id, dating.id, b), 'The dates were saved.')) && setDating(null)} />}
      {rolling && season && <RolloverModal c={c} season={season} act={act} onClose={() => setRolling(false)} />}
      {coachFor && <CoachModal c={c} org={org} team={org.teams.find((t) => t.id === coachFor.id) ?? coachFor} act={act} onClose={() => setCoachFor(null)} />}
      {editing && (
        <GameModal
          org={org}
          league={editing.league}
          game={editing.game}
          onClose={() => setEditing(null)}
          save={async (b) => {
            const ok = editing.game ? await actGames(() => api.orgUpdateGame(c.id, editing.game!.id, b), 'The game was saved. Both teams have it on their calendars.') : await actGames(() => api.orgAddGame(c.id, { ...b, league_id: editing.league.id }), 'The game was added to both teams’ calendars.');
            if (ok) setEditing(null);
          }}
        />
      )}
      {building && (
        <BuildModal
          org={org}
          league={building}
          teams={org.teams.filter((t) => t.league_id === building.id).length}
          hasGames={(games?.games ?? []).some((g) => g.league_id === building.id)}
          onClose={() => setBuilding(null)}
          build={async (b) => {
            if (await actGames(() => api.orgBuildSchedule(c.id, building.id, b), `The ${building.name} schedule is built and on every team’s calendar.`)) setBuilding(null);
          }}
        />
      )}
    </>
  );
}

/** One team, for the people who run the organization: who coaches it, how it is doing, and its games. */
function TeamPage({
  org,
  league,
  team,
  games,
  standings,
  manage,
  onCoach,
  openTeam,
}: {
  org: Org;
  league: OrgLeague;
  team: OrgTeam;
  games: OrgGame[];
  standings: OrgGames['standings'][number];
  manage: boolean;
  onCoach: () => void;
  openTeam: () => void;
}) {
  const today = todayISO();
  const mine = games.filter((g) => g.home_team_id === team.id || g.away_team_id === team.id);
  const upcoming = mine.filter((g) => g.date >= today && g.status !== 'final' && g.status !== 'cancelled');
  const played = mine.filter((g) => g.status === 'final').reverse();
  const row = standings.find((r) => r.team_id === team.id);
  const head = team.coaches.find((s) => s.head);
  const result = (g: OrgGame) => {
    const us = g.home_team_id === team.id ? g.home_score : g.away_score;
    const them = g.home_team_id === team.id ? g.away_score : g.home_score;
    if (us === null || them === null) return <Pill>Final</Pill>;
    return us > them ? <Pill tone="ok">Win</Pill> : us < them ? <Pill>Loss</Pill> : <Pill>Tie</Pill>;
  };
  return (
    <>
      <PageHead eyebrow={`${league.name} / Team`} title={team.name} sub={[league.sport, org.seasons.find((s) => s.id === league.season_id)?.name, manage ? plural(team.players, 'player') : ''].filter(Boolean).join(' · ')}>
        {team.can_open && (
          <button type="button" className="btn primary" onClick={openTeam} title="Opens the team: its practices, roster and calendar">
            <Icon d={ICONS.open} size={15} /> Open team
          </button>
        )}
      </PageHead>
      <div className="cx-stats">
        <Stat value={team.coaches.length} label={team.coaches.length === 1 ? 'Coach' : 'Coaches'} note={head ? `Head coach: ${head.name}` : 'No head coach yet'} warn={!head} />
        <Stat value={row && row.played ? `${row.won}–${row.lost}${row.tied ? `–${row.tied}` : ''}` : '–'} label={row && row.tied ? 'Won, lost, tied' : 'Won and lost'} note={row && row.played ? `${plural(row.played, 'game')} played` : 'No games played yet'} />
        <Stat value={upcoming.length} label={upcoming.length === 1 ? 'Game to come' : 'Games to come'} note={upcoming[0] ? `Next: ${fmtDateShort(upcoming[0].date)}` : 'Nothing on the schedule'} />
      </div>
      <div className="cx-cols">
        <section className="card cx-card">
          <h2>Team schedule</h2>
          {mine.length === 0 ? (
            <p className="muted">No games yet. Build the schedule from the division's "Schedule".</p>
          ) : (
            <ul className="cx-rows">
              {upcoming.map((g) => (
                <Row
                  key={g.id}
                  lead={<DateBlock date={g.date} />}
                  title={`${g.away} at ${g.home}`}
                  sub={[clock(g.start_time), g.venue || 'Place not set'].join(' · ')}
                  end={g.status === 'postponed' ? <Pill tone="warn">Postponed</Pill> : g.warnings.length ? <Pill tone="warn">Booked twice</Pill> : <Pill tone="ok">To come</Pill>}
                />
              ))}
              {played.map((g) => (
                <Row key={g.id} lead={<DateBlock date={g.date} />} title={`${g.away} ${g.away_score ?? '–'}, ${g.home} ${g.home_score ?? '–'}`} sub={['Final score', g.venue].filter(Boolean).join(' · ')} end={result(g)} />
              ))}
            </ul>
          )}
        </section>
        <section className="card cx-card">
          <h2>Coaching staff</h2>
          {team.coaches.length === 0 ? (
            <p className="muted">Nobody coaches this team yet.</p>
          ) : (
            <ul className="cx-rows">
              {team.coaches.map((s) => {
                const person = org.people.find((p) => p.id === s.user_id);
                const cleared = person && org.requirements.length > 0 ? !person.compliance.some((x) => x.state === 'missing' || x.state === 'expired') : null;
                return (
                  <Row
                    key={s.user_id}
                    lead={<Badge text={s.name} />}
                    title={s.name}
                    sub={[s.head ? 'Head coach' : 'Assistant coach', cleared === null ? '' : cleared ? 'Checks complete' : 'Checks missing'].filter(Boolean).join(' · ')}
                    end={cleared === null ? undefined : cleared ? <Pill tone="ok">Ready</Pill> : <Pill tone="warn">Not cleared</Pill>}
                  />
                );
              })}
            </ul>
          )}
          {manage && (
            <button type="button" className="btn cx-card-action" onClick={onCoach}>
              {team.coaches.length ? 'Change coaches' : 'Assign a coach'}
            </button>
          )}
        </section>
      </div>
    </>
  );
}

function LeagueCard({
  c,
  org,
  league,
  manage,
  teams,
  games,
  standings,
  act,
  actGames,
  onCoach,
  onGame,
  onBuild,
  openTeam,
  onTeam,
  onTold,
  onNewTeam,
}: {
  /** Opens adding teams to the division. */
  onNewTeam?: () => void;
  /** A game was postponed or cancelled: the message to both teams, ready to send. */
  onTold?: (p: MessagePrefill) => void;
  c: CommunityDetail;
  org: Org;
  league: OrgLeague;
  manage: boolean;
  teams: OrgTeam[];
  games: OrgGame[];
  standings: OrgGames['standings'][number];
  act: OrgPanelProps['act'];
  actGames: (fn: () => Promise<OrgGames>, done?: string) => Promise<boolean>;
  onCoach: (t: OrgTeam) => void;
  onGame: (g: OrgGame | null) => void;
  onBuild: () => void;
  openTeam: (t: OrgTeam) => void;
  onTeam: (t: OrgTeam) => void;
}) {
  const [view, setView] = useState<'teams' | 'schedule' | 'standings'>('teams');
  /** What is typed to find a team, by its name or a coach's. */
  const [find, setFind] = useState('');
  const [names, setNames] = useState('');
  const [past, setPast] = useState(false);
  const [who, setWho] = useState(false);
  const [coloring, setColoring] = useState<OrgTeam | null>(null);
  const today = todayISO();
  const upcoming = games.filter((g) => g.date >= today);
  const shown = past ? games : upcoming;
  const clashes = games.filter((g) => g.warnings.length > 0).length;
  const played = standings.some((s) => s.played > 0);
  const byDate = new Map<string, OrgGame[]>();
  for (const g of shown) byDate.set(g.date, [...(byDate.get(g.date) ?? []), g]);

  const leagueMenu: MenuItem[] = [
    {
      label: 'Rename',
      onSelect: async () => {
        const name = await promptDialog({ title: 'Rename the division', initial: league.name, confirmLabel: 'Rename' });
        if (name) act(() => api.orgUpdateLeague(c.id, league.id, { name, age_group: league.age_group }));
      },
    },
    {
      label: 'Change the age group',
      onSelect: async () => {
        const age = await promptDialog({ title: 'Age group', body: 'Such as "U12" or "5th and 6th grade". Announcements can be sent to one age group.', initial: league.age_group, confirmLabel: 'Save' });
        if (age !== null) act(() => api.orgUpdateLeague(c.id, league.id, { name: league.name, age_group: age }));
      },
    },
    { label: 'Boys, girls or co-ed', onSelect: () => setWho(true) },
    {
      label: 'Set how many players it has room for',
      onSelect: async () => {
        const n = await promptDialog({ title: `Spots in ${league.name}`, body: 'Once this many players have signed up, new sign-ups go to a waitlist. Type 0 for no limit.', initial: String(league.capacity || 0), confirmLabel: 'Save' });
        if (n !== null && /^\d+$/.test(n.trim())) act(() => api.orgUpdateLeague(c.id, league.id, { name: league.name, capacity: Number(n) }));
      },
    },
    { label: league.coach_scores ? 'Stop coaches submitting scores' : 'Let coaches submit scores', onSelect: () => act(() => api.orgUpdateLeague(c.id, league.id, { name: league.name, coach_scores: !league.coach_scores }), league.coach_scores ? `Scores in ${league.name} are entered by the people who run it.` : `Coaches in ${league.name} can submit scores from their schedules.`) },
    { label: league.standings ? 'Stop keeping standings' : 'Keep standings', onSelect: () => act(() => api.orgUpdateLeague(c.id, league.id, { name: league.name, standings: !league.standings }), league.standings ? `Standings are off for ${league.name}. Scores are still kept.` : `Standings are on for ${league.name}.`) },
    ...(teams.length === 0 ? [{ label: 'Delete this division', danger: true, onSelect: () => act(() => api.orgDeleteLeague(c.id, league.id), 'The division was deleted.') }] : []),
  ];
  const teamMenu = (t: OrgTeam): MenuItem[] => [
    {
      label: 'Rename',
      onSelect: async () => {
        const name = await promptDialog({ title: 'Rename the team', initial: t.name, confirmLabel: 'Rename' });
        if (name) act(() => api.orgRenameTeam(c.id, t.id, name));
      },
    },
    { label: 'Change its color', onSelect: () => setColoring(t) },
    {
      label: 'Delete this team',
      danger: true,
      onSelect: async () => {
        const typed = await promptDialog({
          title: `Delete ${t.name}?`,
          body: `Its roster, practices and games are deleted for good. Its coaches keep a copy of what they wrote, in their own accounts. Type the team's name to confirm.`,
          confirmLabel: 'Delete the team',
        });
        if (typed) act(() => api.orgDeleteTeam(c.id, t.id, typed), `${t.name} was deleted.`);
      },
    },
  ];
  const gameMenu = (g: OrgGame): MenuItem[] => [
    { label: 'Change the date, time or place', onSelect: () => onGame(g) },
    ...(g.status !== 'postponed' && g.status !== 'final' ? [{ label: 'Mark as postponed', onSelect: async () => (await actGames(() => api.orgUpdateGame(c.id, g.id, { status: 'postponed' }), 'Marked as postponed. Both coaches were told.')) && onTold?.(gameChangeMessage(g, 'postponed', g)) }] : []),
    ...(g.status !== 'cancelled' && g.status !== 'final' ? [{ label: 'Cancel the game', onSelect: async () => (await actGames(() => api.orgUpdateGame(c.id, g.id, { status: 'cancelled' }), 'The game was cancelled. Both coaches were told.')) && onTold?.(gameChangeMessage(g, 'cancelled', g)) }] : []),
    ...(g.status !== 'scheduled' ? [{ label: 'Put it back on the schedule', onSelect: () => actGames(() => api.orgUpdateGame(c.id, g.id, { status: 'scheduled', home_score: null, away_score: null })) }] : []),
    {
      label: 'Delete',
      danger: true,
      onSelect: async () => {
        if (await confirmDialog({ title: `Delete ${g.away} at ${g.home}?`, body: 'It comes off both teams’ calendars.', confirmLabel: 'Delete', danger: true })) actGames(() => api.orgDeleteGame(c.id, g.id));
      },
    },
  ];

  return (
    <div className="org-league-wrap">
      {/* The division's name and main button, then its three parts as the tabs of the page, then the part that is open. */}
      <PageHead eyebrow="Programs / Division" title={league.name} sub={[league.sport, GENDER_WORD[league.gender], league.age_group, plural(teams.length, 'team'), games.length ? plural(games.length, 'game') : '', league.capacity ? `room for ${league.capacity}` : '', league.standings ? '' : 'no standings'].filter(Boolean).join(' · ')}>
        {manage && onNewTeam && (
          <button type="button" className="btn primary" onClick={onNewTeam}>
            <Icon d={ICONS.plus} size={15} /> New team
          </button>
        )}
        {manage && <MoreMenu items={leagueMenu} label={`More for ${league.name}`} />}
      </PageHead>
      <TopTabs<'teams' | 'schedule' | 'standings'>
        tabs={[
          ['teams', 'Teams'],
          ['schedule', 'Schedule', manage ? clashes : 0],
          ['standings', 'Standings'],
        ]}
        value={view}
        onChange={setView}
        label={`${league.name} sections`}
      />
      <section className="card org-league" aria-label={league.name}>

      {view === 'teams' && (
        <>
          {teams.length === 0 && <p className="muted">No teams yet.</p>}
          {teams.length > 0 && (
            <div className="org-team-box">
              <input className="input" type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search teams or coaches" aria-label={`Search the teams of ${league.name}`} />
              <ul className="org-team-lines">
                {teams
                  .filter((t) => !find.trim() || `${t.name} ${t.coaches.map((s) => s.name).join(' ')}`.toLowerCase().includes(find.trim().toLowerCase()))
                  .map((t) => {
                    const row = standings.find((r) => r.team_id === t.id);
                    return (
                      <li key={t.id} className={t.mine ? 'mine' : ''}>
                        <span className="org-team-dot" style={t.color ? { background: t.color } : undefined} aria-hidden="true" />
                        <span className="org-team-line-main">
                          <span>
                            <button type="button" className="link org-team-name" onClick={() => onTeam(t)} title={`Open ${t.name}: its coaches, games and record`}>
                              {t.name}
                            </button>
                            {t.mine && <span className="kind">Your team</span>}
                          </span>
                          <span className="muted small">
                            {[manage && plural(t.players, 'player'), row && row.played > 0 ? `${row.won} won, ${row.lost} lost${row.tied ? `, ${row.tied} tied` : ''}` : 'No games played yet', manage && t.coaches.length > 0 && (t.plan_week ? 'Practice planned this week' : 'No practice planned this week')].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                        <span className="org-coaches">
                          {t.coaches.length === 0 && <span className="org-note warn">No coach yet</span>}
                          {t.coaches.map((s) => (
                            <span key={s.user_id} className={`chip ${s.head ? 'head' : ''}`}>
                              {s.name}
                              <span className="muted"> {s.head ? 'head coach' : 'assistant'}</span>
                              {manage && (
                                <button
                                  type="button"
                                  aria-label={`Take ${s.name} off ${t.name}`}
                                  onClick={async () => {
                                    if (await confirmDialog({ title: `Take ${s.name} off ${t.name}?`, body: 'They lose access to the team. What they wrote for it is copied to their own account, so they keep it. Their coach seat stays theirs.', confirmLabel: 'Take off', danger: true }))
                                      act(() => api.orgUnassignCoach(c.id, t.id, s.user_id), `${s.name} is off ${t.name}.`);
                                  }}
                                >
                                  ✕
                                </button>
                              )}
                            </span>
                          ))}
                        </span>
                        <span className="org-team-line-acts">
                          {manage && (
                            <button type="button" className="btn small" onClick={() => onCoach(t)}>
                              Assign a coach
                            </button>
                          )}
                          {t.can_open && (
                            <button type="button" className="btn small" onClick={() => openTeam(t)} title="Opens the team: its practices, roster and calendar">
                              <Icon d={ICONS.open} size={14} /> Open
                            </button>
                          )}
                          {manage && <MoreMenu items={teamMenu(t)} label={`More for ${t.name}`} />}
                        </span>
                      </li>
                    );
                  })}
              </ul>
              {find.trim() && !teams.some((t) => `${t.name} ${t.coaches.map((s) => s.name).join(' ')}`.toLowerCase().includes(find.trim().toLowerCase())) && <p className="muted small org-team-none">No team or coach matches "{find.trim()}".</p>}
            </div>
          )}
          {manage && (
            <form
              className="org-add-teams"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await act(() => api.orgAddTeams(c.id, league.id, names))) setNames('');
              }}
            >
              <textarea className="input" rows={names.includes('\n') ? 4 : 1} aria-label={`New teams for ${league.name}`} placeholder="Team name. For several, put one on each line" value={names} onChange={(e) => setNames(e.target.value)} />
              <button className="btn" disabled={!names.trim()}>
                Add {names.trim().includes('\n') ? 'teams' : 'team'}
              </button>
            </form>
          )}
        </>
      )}

      {view === 'schedule' && (
        <>
          <div className="org-schedule-bar">
            {manage && (
              <>
                <button type="button" className="btn" onClick={onBuild} disabled={teams.length < 2} title={teams.length < 2 ? 'Add at least two teams first' : undefined}>
                  <Icon d={ICONS.cal} size={15} /> Build the schedule
                </button>
                <button type="button" className="btn" onClick={() => onGame(null)} disabled={teams.length < 2}>
                  <Icon d={ICONS.plus} size={15} /> Add one game
                </button>
              </>
            )}
            {games.length > upcoming.length && (
              <label className="check org-past">
                <input type="checkbox" checked={past} onChange={(e) => setPast(e.target.checked)} /> Show games already played
              </label>
            )}
          </div>
          {shown.length === 0 && <p className="muted">{games.length ? 'No games still to come.' : manage ? 'No games yet. "Build the schedule" has every team play every other.' : 'The schedule has not been set yet.'}</p>}
          {[...byDate.entries()].map(([date, list]) => (
            <div key={date} className="org-day">
              <h3>{fmtDateShort(date)}</h3>
              <ul className="org-games">
                {list.map((g) => (
                  <li key={g.id} className={g.status}>
                    <span className="org-game-time">{clock(g.start_time)}</span>
                    <span className="org-game-teams">
                      <span className={g.status === 'final' && (g.away_score ?? 0) > (g.home_score ?? 0) ? 'won' : ''}>{g.away}</span>
                      <span className="muted"> at </span>
                      <span className={g.status === 'final' && (g.home_score ?? 0) > (g.away_score ?? 0) ? 'won' : ''}>{g.home}</span>
                      {g.venue && <span className="muted small"> · {g.venue}</span>}
                      {g.notes && <span className="muted small"> · {g.notes}</span>}
                    </span>
                    {g.status === 'final' ? (
                      <span className="org-score">
                        {g.away_score ?? '–'} – {g.home_score ?? '–'}
                      </span>
                    ) : (
                      STATUS_WORD[g.status] && <span className="kind warn">{STATUS_WORD[g.status]}</span>
                    )}
                    {manage && g.warnings.length > 0 && (
                      <span className="org-clash" title={g.warnings.join(' ')}>
                        <Icon d={ICONS.warn} size={15} /> <span className="small">{g.warnings[0]}</span>
                      </span>
                    )}
                    {manage && (
                      <span className="row-actions">
                        {g.status !== 'cancelled' && (
                          <ScoreButton
                            game={g}
                            save={(home, away) => actGames(() => api.orgUpdateGame(c.id, g.id, { status: 'final', home_score: home, away_score: away }), 'The result was recorded.')}
                          />
                        )}
                        <MoreMenu items={gameMenu(g)} label={`More for ${g.away} at ${g.home}`} />
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}

      {view === 'standings' &&
        (teams.length === 0 ? (
          <p className="muted">No teams yet.</p>
        ) : (
          <>
            <div className="table-scroll">
              <table className="table org-standings">
                <thead>
                  <tr>
                    <th>Team</th>
                    <th className="num">Played</th>
                    <th className="num">Won</th>
                    <th className="num">Lost</th>
                    <th className="num">Tied</th>
                    <th className="num">For</th>
                    <th className="num">Against</th>
                  </tr>
                </thead>
                <tbody>
                  {standings.map((s) => (
                    <tr key={s.team_id}>
                      <td>
                        <strong>{s.team}</strong>
                      </td>
                      <td className="num">{s.played}</td>
                      <td className="num">{s.won}</td>
                      <td className="num">{s.lost}</td>
                      <td className="num">{s.tied}</td>
                      <td className="num">{s.points_for}</td>
                      <td className="num">{s.points_against}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!played && <p className="muted small">Standings fill in as results are recorded on the schedule.</p>}
          </>
        ))}
      {coloring && (
        <Modal title={`Color for ${coloring.name}`} onClose={() => setColoring(null)}>
          <div className="org-swatches" role="group" aria-label="Team color">
            {org.team_colors.map((k) => (
              <button
                key={k.color}
                type="button"
                className={coloring.color === k.color ? 'on' : ''}
                style={{ background: k.color }}
                title={k.name}
                aria-label={k.name}
                aria-pressed={coloring.color === k.color}
                onClick={async () => (await act(() => api.orgColorTeam(c.id, coloring.id, coloring.name, k.color))) && setColoring(null)}
              />
            ))}
          </div>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={async () => (await act(() => api.orgColorTeam(c.id, coloring.id, coloring.name, ''))) && setColoring(null)}>
              No color
            </button>
          </div>
        </Modal>
      )}
      {who && (
        <Modal title={`${league.name}: boys, girls or co-ed`} onClose={() => setWho(false)}>
          <div className="fields stack">
            <div className="seg" role="group" aria-label="Who the division is for">
              {(['boys', 'girls', 'coed'] as const).map((g) => (
                <button key={g} type="button" className={league.gender === g ? 'on' : ''} aria-pressed={league.gender === g} onClick={() => act(() => api.orgUpdateLeague(c.id, league.id, { name: league.name, gender: g })).then(() => setWho(false))}>
                  {GENDER_WORD[g]}
                </button>
              ))}
            </div>
            {league.gender && (
              <div className="modal-actions">
                <button type="button" className="btn ghost" onClick={() => act(() => api.orgUpdateLeague(c.id, league.id, { name: league.name, gender: '' })).then(() => setWho(false))}>
                  Clear
                </button>
              </div>
            )}
          </div>
        </Modal>
      )}
      </section>
    </div>
  );
}

/** "Score" beside a game: two small boxes and a save, opened in place. */
function ScoreButton({ game, save }: { game: OrgGame; save: (home: number, away: number) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [home, setHome] = useState(String(game.home_score ?? ''));
  const [away, setAway] = useState(String(game.away_score ?? ''));
  if (!open)
    return (
      <button type="button" className="btn small" onClick={() => setOpen(true)}>
        {game.status === 'final' ? 'Change score' : 'Record score'}
      </button>
    );
  return (
    <form
      className="org-score-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await save(Number(home), Number(away))) setOpen(false);
      }}
    >
      <input className="input" type="number" min={0} max={999} required autoFocus aria-label={`${game.away} score`} placeholder={game.away} value={away} onChange={(e) => setAway(e.target.value)} />
      <span aria-hidden="true">–</span>
      <input className="input" type="number" min={0} max={999} required aria-label={`${game.home} score`} placeholder={game.home} value={home} onChange={(e) => setHome(e.target.value)} />
      <button className="btn small primary">Save</button>
      <button type="button" className="btn small" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </form>
  );
}

/** The "Fields & gyms" tab: the places games are played. */
export function OrgVenues({ c, org, act }: OrgPanelProps) {
  const manage = org.can.leagues && !org.org.lapsed;
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  /** The place a time is being added to. */
  const [slotFor, setSlotFor] = useState(0);
  /** The place whose name and address are being changed. */
  const [editing, setEditing] = useState<{ id: number; name: string; address: string } | null>(null);
  const [day, setDay] = useState(6);
  const [from, setFrom] = useState('09:00');
  const [to, setTo] = useState('13:00');
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const clock = (t: string) => fmtClock(parseClock(t));
  return (
    <div className="card org-card">
      <h2>Fields and gyms</h2>
      <p className="muted small">Where games are played, and when each place is yours. Putting games in a named place lets Dime Coach point out when two are booked there at the same time, and the times let a schedule be built to fit them.</p>
      {slotFor > 0 && (
        <Modal title={`When is ${org.venues.find((v) => v.id === slotFor)?.name ?? 'it'} yours?`} onClose={() => setSlotFor(0)}>
          <form
            className="fields stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await act(() => api.orgAddSlot(c.id, slotFor, { day, start_time: from, end_time: to }))) setSlotFor(0);
            }}
          >
            <Field label="Day">
              <select className="input" value={day} onChange={(e) => setDay(Number(e.target.value))}>
                {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </Field>
            <div className="ls-pair">
              <Field label="From">
                <input className="input" type="time" required value={from} onChange={(e) => setFrom(e.target.value)} />
              </Field>
              <Field label="Until">
                <input className="input" type="time" required value={to} onChange={(e) => setTo(e.target.value)} />
              </Field>
            </div>
            <div className="modal-actions">
              <button className="btn primary">Add the time</button>
            </div>
          </form>
        </Modal>
      )}
      {editing && (
        <Modal title="Change this field or gym" onClose={() => setEditing(null)}>
          <form
            className="fields stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await act(() => api.orgUpdateVenue(c.id, editing.id, { name: editing.name, address: editing.address }), `${editing.name} was saved.`)) setEditing(null);
            }}
          >
            <Field label="Name">
              <input className="input" required autoFocus maxLength={80} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            </Field>
            <Field label="Address (optional)">
              <input className="input" maxLength={200} value={editing.address} onChange={(e) => setEditing({ ...editing, address: e.target.value })} />
            </Field>
            <p className="muted small">Games already set here show the change on each team's calendar.</p>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button className="btn primary" disabled={!editing.name.trim()}>
                Save
              </button>
            </div>
          </form>
        </Modal>
      )}
      {org.venues.length === 0 && !manage && <p className="muted">{c.name} has not listed its fields and gyms yet.</p>}
      {org.venues.length > 0 && (
        <ul className="org-rows">
          {org.venues.map((v) => (
            <li key={v.id}>
              <div className="org-row-main">
                <strong>{v.name}</strong>
                {v.address && <span className="muted small">{v.address}</span>}
                <span className="org-slots">
                  {v.slots.length === 0 && <span className="muted small">No times set.</span>}
                  {v.slots.map((x) => (
                    <span key={x.id} className="chip">
                      {DAYS[x.day]} {clock(x.start_time)} to {clock(x.end_time)}
                      {manage && (
                        <button type="button" aria-label={`Remove ${DAYS[x.day]} ${clock(x.start_time)} at ${v.name}`} onClick={() => act(() => api.orgDeleteSlot(c.id, v.id, x.id))}>
                          ✕
                        </button>
                      )}
                    </span>
                  ))}
                  {manage && (
                    <button type="button" className="link small" onClick={() => setSlotFor(v.id)}>
                      + Add a time
                    </button>
                  )}
                </span>
              </div>
              {manage && (
                <span className="row-actions">
                  <button type="button" className="btn small" onClick={() => setEditing({ id: v.id, name: v.name, address: v.address || '' })}>
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn small danger"
                    onClick={async () => {
                      if (await confirmDialog({ title: `Remove ${v.name}?`, body: 'Games set there stay on the schedule, with no place named.', confirmLabel: 'Remove', danger: true })) act(() => api.orgDeleteVenue(c.id, v.id));
                    }}
                  >
                    Remove
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {manage && (
        <form
          className="org-add"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await act(() => api.orgAddVenue(c.id, { name, address }))) {
              setName('');
              setAddress('');
            }
          }}
        >
          <Field label="Name">
            <input className="input" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Lincoln Park, Field 2" />
          </Field>
          <Field label="Address (optional)" grow>
            <input className="input" maxLength={200} value={address} onChange={(e) => setAddress(e.target.value)} />
          </Field>
          <button className="btn">Add</button>
        </form>
      )}
    </div>
  );
}

/** Adds a sport to a season, ready for its divisions. */
function SportModal({ c, seasonId, seasonName, have, act, onClose }: { c: CommunityDetail; seasonId: number; seasonName: string; /** The sports the season already has. */ have: string[]; act: OrgPanelProps['act']; onClose: () => void }) {
  const free = SPORT_CHOICES.filter((s) => !have.some((h) => h.toLowerCase() === s.toLowerCase()));
  const [sport, setSport] = useState(free[0] ?? 'Other');
  const [other, setOther] = useState('');
  const chosen = (sport === 'Other' ? other : sport).trim();
  return (
    <Modal title={`Add a sport to ${seasonName}`} onClose={onClose}>
      <form
        className="fields stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await act(() => api.orgAddSport(c.id, seasonId, chosen), `${chosen} was added. Add its divisions next.`)) onClose();
        }}
      >
        <Field label="Sport">
          <select className="input" autoFocus value={sport} onChange={(e) => setSport(e.target.value)}>
            {free.map((s) => (
              <option key={s}>{s}</option>
            ))}
            <option>Other</option>
          </select>
        </Field>
        {sport === 'Other' && (
          <Field label="Which sport">
            <input className="input" required maxLength={40} value={other} onChange={(e) => setOther(e.target.value)} />
          </Field>
        )}
        <p className="muted small">Divisions go inside a sport, one for each age group. The sport decides which drills and categories its teams start with.</p>
        <div className="modal-actions">
          <button className="btn primary">Add sport</button>
        </div>
      </form>
    </Modal>
  );
}

/** When a program runs: its first and last day. */
function ProgramDatesModal({ program, onClose, save }: { program: OrgSport; onClose: () => void; save: (b: { starts_on: string; ends_on: string }) => void }) {
  const [starts, setStarts] = useState(program.starts_on);
  const [ends, setEnds] = useState(program.ends_on);
  return (
    <Modal title={`Dates for ${program.name}`} onClose={onClose}>
      <form
        className="fields stack"
        onSubmit={(e) => {
          e.preventDefault();
          save({ starts_on: starts, ends_on: ends });
        }}
      >
        <Field label="First day">
          <input className="input" type="date" value={starts} onChange={(e) => setStarts(e.target.value)} />
        </Field>
        <Field label="Last day">
          <input className="input" type="date" value={ends} onChange={(e) => setEnds(e.target.value)} />
        </Field>
        <div className="modal-actions">
          <button className="btn primary">Save</button>
        </div>
      </form>
    </Modal>
  );
}

/** Makes a division's teams, several at a time. */
function TeamsModal({ c, league, signedUp, act, onClose }: { c: CommunityDetail; league: OrgLeague; /** How many players signed up for the division. */ signedUp: number; act: OrgPanelProps['act']; onClose: () => void }) {
  const [names, setNames] = useState('');
  const count = names.split('\n').filter((n) => n.trim()).length;
  return (
    <Modal title={`Create teams for ${league.name}`} onClose={onClose}>
      <form
        className="fields stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await act(() => api.orgAddTeams(c.id, league.id, names), `${plural(count, 'team')} ${count === 1 ? 'was' : 'were'} added to ${league.name}.`)) onClose();
        }}
      >
        <Field label="Team names, one on each line">
          <textarea className="input" rows={5} autoFocus value={names} onChange={(e) => setNames(e.target.value)} placeholder={'Hawks\nOwls'} />
        </Field>
        {signedUp > 0 && (
          <p className="muted small">
            {plural(signedUp, 'player')} signed up for {league.name}. Once it has teams, put the players on them under "Players".
          </p>
        )}
        <div className="modal-actions">
          <button className="btn primary" disabled={!count}>
            {count > 1 ? `Create ${count} teams` : 'Create team'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function LeagueModal({ c, seasonId, seasonName, sport: first = '', leagues, teams, act, onClose }: { c: CommunityDetail; seasonId: number; seasonName: string; /** The sport it is being added to, when that is known. */ sport?: string; /** The season's divisions so far. */ leagues: OrgLeague[]; teams: OrgTeam[]; act: OrgPanelProps['act']; onClose: () => void }) {
  const [name, setName] = useState('');
  const [sport, setSport] = useState(!first ? SPORT_CHOICES[0] : SPORT_CHOICES.includes(first) ? first : 'Other');
  const [other, setOther] = useState(first && !SPORT_CHOICES.includes(first) ? first : '');
  const [age, setAge] = useState('');
  const [who, setWho] = useState<LeagueGender>('');
  const chosen = (sport === 'Other' ? other : sport).trim();
  // What the season already has in this sport, to see what is missing and avoid adding one twice.
  const same = leagues.filter((l) => l.sport.toLowerCase() === chosen.toLowerCase());
  const taken = same.some((l) => l.name.trim().toLowerCase() === name.trim().toLowerCase() && l.gender === who);
  return (
    <Modal title="Add a division" onClose={onClose} wide>
      <div className="league-add">
        <form
          className="fields stack"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await act(() => api.orgAddLeague(c.id, { season_id: seasonId, name, sport: chosen, age_group: age, gender: who }), `${name} was added. Add its teams next.`)) onClose();
          }}
        >
          <Field label="Sport">
            <select className="input" autoFocus value={sport} onChange={(e) => setSport(e.target.value)}>
              {SPORT_CHOICES.map((s) => (
                <option key={s}>{s}</option>
              ))}
              <option>Other</option>
            </select>
          </Field>
          {sport === 'Other' && (
            <Field label="Which sport">
              <input className="input" required maxLength={40} value={other} onChange={(e) => setOther(e.target.value)} />
            </Field>
          )}
          <Field label="Division name">
            <input className="input" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Boys 12 and under" />
          </Field>
          <Field label="Boys, girls or co-ed">
            <div className="seg" role="group" aria-label="Who the division is for">
              {(['boys', 'girls', 'coed'] as const).map((g) => (
                <button key={g} type="button" className={who === g ? 'on' : ''} aria-pressed={who === g} onClick={() => setWho(who === g ? '' : g)}>
                  {GENDER_WORD[g]}
                </button>
              ))}
            </div>
          </Field>
          {taken && <p className="error small">{seasonName} already has a {chosen} division with this name.</p>}
          <Field label="Age group (optional)">
            <input className="input" maxLength={40} value={age} onChange={(e) => setAge(e.target.value)} placeholder="U12" />
          </Field>
          <p className="muted small">The sport decides which drills and categories the division's teams start with, and cannot be changed later.</p>
          <div className="modal-actions">
            <button className="btn primary">Add division</button>
          </div>
        </form>
        <aside className="league-add-side" aria-label={`${chosen || 'Other'} divisions in ${seasonName}`}>
          <h3>
            {chosen || 'This sport'} in {seasonName}
          </h3>
          {same.length === 0 ? (
            <p className="muted small">{chosen ? `No ${chosen} divisions yet. This will be the first.` : 'Name the sport to see its divisions.'}</p>
          ) : (
            <ul>
              {same.map((l) => (
                <li key={l.id}>
                  <strong>{l.name}</strong>
                  <span className="muted small">{[GENDER_WORD[l.gender], l.age_group, plural(teams.filter((t) => t.league_id === l.id).length, 'team')].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </Modal>
  );
}

function RolloverModal({ c, season, act, onClose }: { c: CommunityDetail; season: Org['seasons'][number]; act: OrgPanelProps['act']; onClose: () => void }) {
  const [name, setName] = useState('');
  const [keep, setKeep] = useState(true);
  const [archive, setArchive] = useState(true);
  return (
    <Modal title={`Start the next season from ${season.name}`} onClose={onClose}>
      <form
        className="fields stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await act(() => api.orgRollover(c.id, season.id, { name, keep_coaches: keep, archive }), `${name} is ready, with the same divisions and teams.`)) onClose();
        }}
      >
        <p className="muted small">
          The new season gets the same divisions and the same teams, new and empty. Rosters, practices and games are not carried over, since players move up: the old teams keep theirs.
        </p>
        {/* Not a label: pressing between the choices would press the first of them. */}
        <div className="field">
          <span className="field-label">Name of the new season</span>
          <SeasonPicker value={name} onChange={setName} label="Name of the new season" />
        </div>
        <label className="check">
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Keep each team's coaches
        </label>
        <label className="check">
          <input type="checkbox" checked={archive} onChange={(e) => setArchive(e.target.checked)} /> Archive {season.name}
        </label>
        <div className="modal-actions">
          <button className="btn primary" disabled={!name.trim()}>
            Start the season
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CoachModal({ c, org, team, act, onClose }: { c: CommunityDetail; org: Org; team: OrgTeam; act: OrgPanelProps['act']; onClose: () => void }) {
  const on = new Set(team.coaches.map((s) => s.user_id));
  const choices = org.people.filter((p) => !on.has(p.id));
  const [userId, setUserId] = useState(0);
  const [title, setTitle] = useState(team.coaches.some((s) => s.head) ? ASSISTANT : HEAD);
  const person = choices.find((p) => p.id === userId);
  const left = org.org.seats - org.org.seats_used;
  return (
    <Modal title={`Assign a coach to ${team.name}`} onClose={onClose}>
      <form
        className="fields stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (person && (await act(() => api.orgAssignCoach(c.id, team.id, person.id, title), `${person.name} is now ${title.toLowerCase()} of ${team.name}. They have been told.`))) onClose();
        }}
      >
        <Field label="Who">
          <select className="input" required value={userId} onChange={(e) => setUserId(Number(e.target.value))}>
            <option value={0}>Choose someone in {c.name}</option>
            {choices.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.coach ? '' : ' (will use a seat)'}
              </option>
            ))}
          </select>
        </Field>
        <Field label="As">
          <select className="input" value={title} onChange={(e) => setTitle(e.target.value)}>
            <option>{HEAD}</option>
            <option>{ASSISTANT}</option>
          </select>
        </Field>
        <p className="muted small">
          {title === HEAD
            ? 'A head coach plans practices, keeps the roster and can link the team’s calendar.'
            : 'An assistant plans practices and adds drills and plays, and sees the roster without changing it.'}
        </p>
        {person && !person.coach && <p className={`org-note ${left > 0 ? '' : 'warn'}`}>{left > 0 ? `${person.name} has no coach seat yet. Assigning them uses one of the ${left} left.` : `${person.name} has no coach seat, and none are left.`}</p>}
        <p className="muted small">Not in the list? Add them under "Coaches" first. If they have no account yet, the invitation there can name this team.</p>
        <div className="modal-actions">
          <button className="btn primary" disabled={!person}>
            Assign
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function GameModal({ org, league, game, onClose, save }: { org: Org; league: OrgLeague; game: OrgGame | null; onClose: () => void; save: (b: Partial<OrgGame>) => void }) {
  const teams = org.teams.filter((t) => t.league_id === league.id);
  const [date, setDate] = useState(game?.date ?? todayISO());
  const [time, setTime] = useState(game?.start_time ?? '09:00');
  const [duration, setDuration] = useState(game?.duration_min ?? 60);
  const [home, setHome] = useState(game?.home_team_id ?? teams[0]?.id ?? 0);
  const [away, setAway] = useState(game?.away_team_id ?? teams[1]?.id ?? 0);
  const [venue, setVenue] = useState(game?.venue_id ?? 0);
  const [notes, setNotes] = useState(game?.notes ?? '');
  return (
    <Modal title={game ? `${game.away} at ${game.home}` : `Add a game to ${league.name}`} onClose={onClose}>
      <form
        className="fields stack"
        onSubmit={(e) => {
          e.preventDefault();
          save({ date, start_time: time, duration_min: duration, home_team_id: home, away_team_id: away, venue_id: venue || null, notes });
        }}
      >
        <div className="org-pair">
          <Field label="Away team">
            <select className="input" value={away} onChange={(e) => setAway(Number(e.target.value))}>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Home team">
            <select className="input" value={home} onChange={(e) => setHome(Number(e.target.value))}>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="org-pair three">
          <Field label="Date">
            <input className="input" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Starts">
            <input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </Field>
          <Field label="Minutes">
            <input className="input" type="number" min={10} max={600} value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
          </Field>
        </div>
        <Field label="Where">
          <select className="input" value={venue} onChange={(e) => setVenue(Number(e.target.value))}>
            <option value={0}>Not set</option>
            {org.venues.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Note for the coaches (optional)">
          <input className="input" maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Bring both jerseys" />
        </Field>
        <div className="modal-actions">
          <button className="btn primary" disabled={!home || !away || home === away}>
            {game ? 'Save' : 'Add game'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function BuildModal({
  org,
  league,
  teams,
  hasGames,
  onClose,
  build,
}: {
  org: Org;
  league: OrgLeague;
  teams: number;
  hasGames: boolean;
  onClose: () => void;
  build: (b: { start_date: string; every_days: number; times: string[]; venue_ids: number[]; duration_min: number; rounds: number; replace: boolean; use_slots: boolean }) => void;
}) {
  const [start, setStart] = useState(todayISO());
  const [every, setEvery] = useState(7);
  const [times, setTimes] = useState(['09:00']);
  // Where the places have times set, the games can be fitted into them.
  const hasSlots = org.venues.some((v) => v.slots.length > 0);
  const [useSlots, setUseSlots] = useState(hasSlots);
  const [venues, setVenues] = useState<number[]>(org.venues.map((v) => v.id));
  const [duration, setDuration] = useState(60);
  const [rounds, setRounds] = useState(1);
  const [replace, setReplace] = useState(hasGames);
  const days = (teams % 2 ? teams : teams - 1) * rounds;
  const perDay = Math.floor(teams / 2);
  const total = ((teams * (teams - 1)) / 2) * rounds;
  return (
    <Modal title={`Build the ${league.name} schedule`} onClose={onClose}>
      <form
        className="fields stack"
        onSubmit={(e) => {
          e.preventDefault();
          build({ start_date: start, every_days: every, times: times.filter(Boolean), venue_ids: venues, duration_min: duration, rounds, replace, use_slots: useSlots });
        }}
      >
        <p className="muted small">Every team plays every other team. You can change or move any game afterwards.</p>
        <Field label="Each team plays every other">
          <select className="input" value={rounds} onChange={(e) => setRounds(Number(e.target.value))}>
            <option value={1}>Once</option>
            <option value={2}>Twice, home and away</option>
          </select>
        </Field>
        <div className="org-pair three">
          <Field label="First game day">
            <input className="input" type="date" required value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="Days between">
            <input className="input" type="number" min={1} max={60} value={every} onChange={(e) => setEvery(Number(e.target.value))} />
          </Field>
          <Field label="Minutes a game">
            <input className="input" type="number" min={10} max={600} value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
          </Field>
        </div>
        {hasSlots && (
          <label className="check">
            <input type="checkbox" checked={useSlots} onChange={(e) => setUseSlots(e.target.checked)} />
            <span>Fit the games into the times set for each field and gym. A game there is no room for is left without a time and flagged.</span>
          </label>
        )}
        <div className="field" hidden={useSlots}>
          <span className="field-label">Start times on a game day</span>
          <div className="org-times">
            {times.map((t, i) => (
              <span key={i}>
                <input className="input" type="time" required={!useSlots} aria-label={`Start time ${i + 1}`} value={t} onChange={(e) => setTimes(times.map((x, j) => (j === i ? e.target.value : x)))} />
                {times.length > 1 && (
                  <button type="button" className="btn ghost" aria-label={`Remove start time ${i + 1}`} onClick={() => setTimes(times.filter((_, j) => j !== i))}>
                    ✕
                  </button>
                )}
              </span>
            ))}
            <button type="button" className="btn small" onClick={() => setTimes([...times, ''])}>
              Add a time
            </button>
          </div>
        </div>
        {org.venues.length > 0 ? (
          <div className="field">
            <span className="field-label">Played at</span>
            <div className="org-times">
              {org.venues.map((v) => (
                <label key={v.id} className="check">
                  <input type="checkbox" checked={venues.includes(v.id)} onChange={(e) => setVenues(e.target.checked ? [...venues, v.id] : venues.filter((x) => x !== v.id))} /> {v.name}
                </label>
              ))}
            </div>
          </div>
        ) : (
          <p className="muted small">No fields or gyms have been added, so the games will have no place named. You can add them on the "Fields & gyms" tab and set each game's place later.</p>
        )}
        {hasGames && (
          <label className="check">
            <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Replace the games not played yet. Results already recorded are kept.
          </label>
        )}
        <p className="org-note">
          {plural(total, 'game')} over {plural(days, 'game day')}, {plural(perDay, 'game')} a day{teams % 2 ? ', with one team resting each day' : ''}. Each lands on both teams' calendars, and their coaches are told.
        </p>
        <div className="modal-actions">
          <button className="btn primary">Build the schedule</button>
        </div>
      </form>
    </Modal>
  );
}

// --- Announcements ------------------------------------------------------------------
const AUDIENCES: [OrgAudience['kind'], string][] = [
  ['all', 'Everyone'],
  ['coaches', 'All coaches'],
  ['head', 'Head coaches only'],
  ['leagues', 'Coaches in certain divisions'],
  ['sport', 'Coaches of one sport'],
  ['age', 'Coaches of one age group'],
  ['admins', 'Admins only'],
  ['people', 'People I choose'],
];

export function OrgAnnouncements({ c, org, fail, say }: OrgPanelProps) {
  const app = useApp();
  const [list, setList] = useState<OrgAnnouncement[] | null>(null);
  const [writing, setWriting] = useState(false);
  useEffect(() => {
    api
      .orgAnnouncements(c.id)
      .then((first) => {
        // What was unread is shown as new this once, and counts as read from here on.
        setList(first);
        if (first.some((a) => a.unread)) api.orgAnnouncementsRead(c.id).then(() => app.setCommunityUnread()).catch(() => {});
      })
      .catch(fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id]);
  const actList = async (fn: () => Promise<OrgAnnouncement[]>, done = '') => {
    try {
      setList(await fn());
      say(done);
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  };
  const canSend = org.can.announce && !org.org.lapsed;
  return (
    <>
      {canSend && !writing && (
        <div className="org-announce-start">
          <button type="button" className="btn primary" onClick={() => setWriting(true)}>
            <Icon d={ICONS.plus} size={15} /> New announcement
          </button>
          <span className="muted small">Goes to people's Messages in Dime Coach. You choose who gets it, and whether it is emailed too.</span>
        </div>
      )}
      {canSend && writing && <Compose c={c} org={org} onClose={() => setWriting(false)} send={async (b) => (await actList(() => api.orgAnnounce(c.id, b), 'The announcement was sent.')) && setWriting(false)} />}
      {list === null && <p className="muted">Loading…</p>}
      {list?.length === 0 && (
        <div className="card org-empty">
          <p className="muted">{canSend ? 'Nothing has been announced yet.' : `No announcements from ${c.name} yet. When there are, they show here and in your Messages.`}</p>
        </div>
      )}
      {list?.map((a) => (
        <article key={a.id} className={`card org-announcement ${a.unread ? 'unread' : ''} ${a.pinned ? 'pinned' : ''}`}>
          <header>
            <h2>
              {a.pinned && (
                <span className="org-pin" title="Pinned">
                  <Icon d={ICONS.pin} size={15} />
                </span>
              )}
              {a.title}
              {a.unread && <span className="kind new">New</span>}
            </h2>
            {a.can_manage && canSend && (
              <MoreMenu
                label={`More for ${a.title}`}
                items={[
                  { label: a.pinned ? 'Unpin' : 'Pin to the top', onSelect: () => actList(() => api.orgPinAnnouncement(c.id, a.id, !a.pinned)) },
                  {
                    label: 'Delete',
                    danger: true,
                    onSelect: async () => {
                      if (await confirmDialog({ title: `Delete "${a.title}"?`, body: 'It disappears for everyone it was sent to.', confirmLabel: 'Delete', danger: true })) actList(() => api.orgDeleteAnnouncement(c.id, a.id));
                    },
                  },
                ]}
              />
            )}
          </header>
          <p className="org-announcement-body">
            <LinkedText text={a.body} />
          </p>
          <footer className="muted small">
            {a.by} · {ago(a.at)} · to {a.audience.toLowerCase()}
            {a.emailed && (
              <span title="Also sent by email">
                {' '}
                · <Icon d={ICONS.mail} size={13} /> emailed
              </span>
            )}
            {a.sent_to !== undefined && (
              <span className="org-seen">
                Seen by {a.seen_by} of {a.sent_to}
              </span>
            )}
          </footer>
        </article>
      ))}
    </>
  );
}

function Compose({ c, org, onClose, send }: { c: CommunityDetail; org: Org; onClose: () => void; send: (b: { title: string; body: string; audience: OrgAudience; pinned: boolean; email: boolean }) => void }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [kind, setKind] = useState<OrgAudience['kind']>('all');
  const [ids, setIds] = useState<number[]>([]);
  const [value, setValue] = useState('');
  const [pinned, setPinned] = useState(false);
  const [email, setEmail] = useState(false);
  const [reach, setReach] = useState<{ count: number; text: string } | null>(null);
  const open = new Set(org.seasons.filter((s) => !s.archived).map((s) => s.id));
  const leagues = org.leagues.filter((l) => open.has(l.season_id));
  const sports = [...new Set(leagues.map((l) => l.sport))];
  const ages = [...new Set(leagues.map((l) => l.age_group).filter(Boolean))];
  const audience: OrgAudience = useMemo(() => ({ kind, ids, value }), [kind, ids, value]);
  const kinds = AUDIENCES.filter(([k]) => (k === 'leagues' ? leagues.length > 0 : k === 'sport' ? sports.length > 1 : k === 'age' ? ages.length > 0 : k === 'people' ? org.people.length > 0 : true));
  useEffect(() => {
    let live = true;
    api
      .orgAudience(c.id, audience)
      .then((r) => live && setReach(r))
      .catch(() => live && setReach(null));
    return () => {
      live = false;
    };
  }, [c.id, audience]);
  const toggle = (id: number) => setIds(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  const pickKind = (k: OrgAudience['kind']) => {
    setKind(k);
    setIds([]);
    setValue(k === 'sport' ? sports[0] ?? '' : k === 'age' ? ages[0] ?? '' : '');
  };
  return (
    <form
      className="card org-compose"
      onSubmit={(e) => {
        e.preventDefault();
        send({ title, body, audience, pinned, email });
      }}
    >
      <h2>New announcement</h2>
      <Field label="Title">
        <input className="input" required autoFocus maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Gym closed this Friday" />
      </Field>
      <Field label="Message">
        <textarea className="input" required rows={5} maxLength={6000} value={body} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <div className="org-pair">
        <Field label="Send to">
          <select className="input" value={kind} onChange={(e) => pickKind(e.target.value as OrgAudience['kind'])}>
            {kinds.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        {kind === 'sport' && (
          <Field label="Sport">
            <select className="input" value={value} onChange={(e) => setValue(e.target.value)}>
              {sports.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
        )}
        {kind === 'age' && (
          <Field label="Age group">
            <select className="input" value={value} onChange={(e) => setValue(e.target.value)}>
              {ages.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
        )}
      </div>
      {kind === 'leagues' && (
        <div className="org-times" role="group" aria-label="Divisions">
          {leagues.map((l) => (
            <label key={l.id} className="check">
              <input type="checkbox" checked={ids.includes(l.id)} onChange={() => toggle(l.id)} /> {l.name}
            </label>
          ))}
        </div>
      )}
      {kind === 'people' && (
        <div className="org-times org-pick-people" role="group" aria-label="People">
          {org.people.map((p) => (
            <label key={p.id} className="check">
              <input type="checkbox" checked={ids.includes(p.id)} onChange={() => toggle(p.id)} /> {p.name}
            </label>
          ))}
        </div>
      )}
      <p className={`org-note ${reach && reach.count === 0 ? 'warn' : ''}`} role="status">
        {reach ? (reach.count === 0 ? 'Nobody matches that yet.' : `Goes to ${plural(reach.count, 'person', 'people')}: ${reach.text.toLowerCase()}.`) : 'Working out who gets it…'}
      </p>
      <label className="check">
        <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} /> Pin it to the top of the announcements
      </label>
      <label className="check">
        <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} /> Also send it by email{reach && reach.count > 1 ? ` (${reach.count} emails)` : ''}
      </label>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn primary" disabled={!reach || reach.count === 0}>
          Send
        </button>
      </div>
    </form>
  );
}

/** Pinned announcements for the caller, shown above the discussion. */
export function PinnedAnnouncements({ c, onOpen }: { c: CommunityDetail; onOpen: () => void }) {
  const [list, setList] = useState<OrgAnnouncement[]>([]);
  useEffect(() => {
    api
      .orgAnnouncements(c.id)
      .then((all) => setList(all.filter((a) => a.pinned || a.unread).slice(0, 3)))
      .catch(() => {});
  }, [c.id]);
  if (!list.length) return null;
  return (
    <ul className="org-pinned">
      {list.map((a) => (
        <li key={a.id}>
          <button type="button" onClick={onOpen}>
            <span className="org-pin">
              <Icon d={ICONS.pin} size={15} />
            </span>
            <span>
              <strong>{a.title}</strong>
              {a.unread && <span className="kind new">New</span>}
              <span className="muted small">
                {' '}
                {a.by} · {ago(a.at)}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

// --- The record of what admins did -----------------------------------------------------
export function OrgLog({ c, fail }: Pick<OrgPanelProps, 'c' | 'fail'>) {
  const [rows, setRows] = useState<{ id: number; by: string; text: string; at: string }[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    api.orgAudit(c.id).then(setRows).catch(fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id]);
  const shown = (rows ?? []).filter((r) => !q.trim() || `${r.by} ${r.text}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="card org-card">
      <div className="org-card-head">
        <h2>What admins did</h2>
        <input className="input org-log-search" type="search" placeholder="Search the log" aria-label="Search the log" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <p className="muted small">Invitations, seats, teams, coaches, games and announcements, newest first. Only admins of {c.name} see this.</p>
      {rows === null ? (
        <p className="muted">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="muted">{rows.length ? 'Nothing matches.' : 'Nothing yet.'}</p>
      ) : (
        <ul className="org-log">
          {shown.map((r) => (
            <li key={r.id}>
              <span className="org-log-when muted small">{new Date(r.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
              <span>
                <strong>{r.by}</strong> {r.text[0].toLowerCase() + r.text.slice(1)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// --- Who sees which sport, in Settings ---------------------------------------------------
export function OrgLibrarySettings({ c, org, act }: Pick<OrgPanelProps, 'c' | 'org' | 'act'>) {
  const scope = org.org.library_scope;
  const sports = [...new Set(org.leagues.map((l) => l.sport))];
  const choice = (value: 'all' | 'sport', title: string, hint: string) => (
    <label className={`org-choice ${scope === value ? 'on' : ''}`}>
      <input type="radio" name="library-scope" checked={scope === value} onChange={() => act(() => api.orgSetLibrary(c.id, value), value === 'sport' ? 'Coaches now see only the sports they coach.' : 'Everyone now sees every sport.')} />
      <span>
        <strong>{title}</strong>
        <span className="muted small">{hint}</span>
      </span>
    </label>
  );
  return (
    <div className="card org-card">
      <h2>Drills, plays and practices by sport</h2>
      <p className="muted small">
        {c.name} runs {sports.length > 1 ? sports.join(', ').replace(/, ([^,]*)$/, ' and $1') : 'more than one sport over time'}. Choose whether a coach sees the shared material for every sport, or only for the sports
        of the teams they coach.
      </p>
      <div className="org-choices" role="radiogroup" aria-label="Who sees which sport">
        {choice('all', 'Every sport, for everyone', 'A basketball coach also sees what was shared for baseball, football and the rest.')}
        {choice('sport', 'Only the sports each coach coaches', 'Someone who coaches basketball and baseball sees those two and nothing else. Admins, and members who coach no team, still see everything.')}
      </div>
      <p className="muted small">This covers the Shared library here, the "From a community" pickers, and the drills, plays and categories a coach sees when working in one of your teams.</p>
    </div>
  );
}

// --- The public page, in Settings ------------------------------------------------------
export function OrgPublicSettings({ c, org, act }: Pick<OrgPanelProps, 'c' | 'org' | 'act'>) {
  const [slug, setSlug] = useState(org.org.public_slug);
  const [color, setColor] = useState(org.org.brand_color || '#1c5cab');
  const address = `${window.location.origin}/o/${org.org.public_slug}`;
  const feed = `${window.location.origin}/api/public/orgs/${org.org.public_slug}/calendar.ics`;
  return (
    <div className="card org-card">
      <h2>
        <Icon d={ICONS.globe} size={18} /> Public schedule page
      </h2>
      <p className="muted small">
        A page anyone can open without an account, for parents and players: your divisions, teams, game times, results and standings, under your name, picture and color. It never shows coaches' names,
        rosters or anything about players.
      </p>
      <form
        className="org-add"
        onSubmit={(e) => {
          e.preventDefault();
          act(() => api.orgSetPublic(c.id, { public_slug: slug, brand_color: color }), 'Saved.');
        }}
      >
        <Field label="Web address" grow>
          <span className="org-slug">
            <span className="muted">{window.location.host}/o/</span>
            <input className="input" maxLength={40} value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="eastside-youth" />
          </span>
        </Field>
        <Field label="Your color">
          <input className="input org-color" type="color" value={color} onChange={(e) => setColor(e.target.value)} />
        </Field>
        <button className="btn" disabled={slug === org.org.public_slug && color === (org.org.brand_color || '#1c5cab')}>
          Save
        </button>
      </form>
      <label className="check setting">
        <input type="checkbox" checked={org.org.public_on} disabled={!org.org.public_slug} onChange={(e) => act(() => api.orgSetPublic(c.id, { public_on: e.target.checked }), e.target.checked ? 'The public page is on.' : 'The public page is off.')} />
        <span>
          <strong>Show the page to anyone with the link</strong>
          <span className="muted small"> {org.org.public_slug ? '' : 'Save a web address first.'}</span>
        </span>
      </label>
      {org.org.public_on && (
        <dl className="org-links">
          <div>
            <dt>The page</dt>
            <dd>
              <a href={address} target="_blank" rel="noreferrer">
                {address}
              </a>
              <CopyButton text={address} />
            </dd>
          </div>
          <div>
            <dt>Calendar feed</dt>
            <dd>
              <code>{feed}</code>
              <CopyButton text={feed} />
              <span className="muted small">Subscribing to this in Google Calendar, Apple Calendar or Outlook shows every game. The public page has a feed for each team too.</span>
            </dd>
          </div>
        </dl>
      )}
    </div>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: ReactNode }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn small"
      onClick={() => {
        navigator.clipboard?.writeText(text);
        setDone(true);
        window.setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? 'Copied' : label}
    </button>
  );
}
