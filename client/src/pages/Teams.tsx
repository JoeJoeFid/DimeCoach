import SeasonPicker from '../components/SeasonPicker';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import LogoPlacer from '../components/LogoPlacer';
import { useSearchParams } from 'react-router-dom';
import Papa from 'papaparse';
import { api, type SportPart, type TeamDeletion, type TeamContact, type TeamContacts } from '../api';
import { useApp } from '../App';
import type { Player, StaffMember, Team, TeamInvite, TeamPerm } from '../types';
import { Field, InfoTip, Modal } from '../components/bits';
import { TopTabs } from '../components/TopTabs';
import { AccessSign, FamilySign, OpponentsSign, RosterSign, SyncSign, WhistleSign } from '../components/TeamSigns';
import OpponentsCard from './TeamOpponents';
import InviteAsks from '../components/InviteAsks';
import RosterProfiles from '../components/PlayerProfiles';
import SportIcon from '../components/SportIcon';
import { StatusDot } from '../presence';
import PageTitle from '../components/PageTitle';
import { fmtSynced, roomyScreen } from '../util';
import { SPORT_CHOICES, sportKind, surfaceWord } from '../sports';
import { confirmDialog } from '../components/dialogs';
import ScheduleUpload from '../components/ScheduleUpload';
import { FamilyPageCard, usePortalPreview } from './TeamFamily';
import { deleteLater, usePendingDeletes, Done } from '../components/toasts';

type Cell = string | number | boolean | Date | null | undefined;
type NewPlayer = Partial<Player> & { name: string };

const COLUMNS: { key: keyof Player; label: string; headers: string[] }[] = [
  { key: 'name', label: 'Name', headers: ['name', 'player', 'playername', 'fullname'] },
  { key: 'number', label: 'Number', headers: ['number', 'no', 'num', 'jersey', 'jerseynumber'] },
  { key: 'position', label: 'Position', headers: ['position', 'pos'] },
  { key: 'grade', label: 'Grade', headers: ['grade', 'year', 'class'] },
  { key: 'parent_name', label: 'Parent name', headers: ['parent', 'parentname', 'guardian', 'guardianname'] },
  { key: 'parent_email', label: 'Parent email', headers: ['email', 'parentemail', 'guardianemail', 'emailaddress'] },
  { key: 'notes', label: 'Notes (coach only)', headers: ['notes', 'note', 'comments'] },
];
const TEMPLATE =
  'data:text/csv;charset=utf-8,' +
  encodeURIComponent('Name,Number,Position,Grade,Parent name,Parent email,Notes\nJordan Smith,12,PG,5,Pat Smith,pat@example.com,\n');

/** Turns spreadsheet rows into players. Understands a header row in any column order. */
function rowsToPlayers(rows: Cell[][]): NewPlayer[] {
  const text = (c: Cell) => (c == null ? '' : String(c).trim());
  const norm = (c: Cell) => text(c).toLowerCase().replace(/[^a-z]/g, '');
  const data = rows.filter((r) => r.some((c) => text(c)));
  if (data.length === 0) return [];
  const head = data[0].map(norm);
  const first = head.findIndex((h) => ['first', 'firstname'].includes(h));
  const last = head.findIndex((h) => ['last', 'lastname'].includes(h));
  const index: Partial<Record<keyof Player, number>> = {};
  for (const col of COLUMNS) {
    const i = head.findIndex((h) => col.headers.includes(h));
    if (i >= 0) index[col.key] = i;
  }
  const hasHeader = index.name !== undefined || first >= 0;
  // Without a recognizable header, treat the sheet as the standard column order.
  if (!hasHeader) COLUMNS.forEach((c, i) => (index[c.key] = i));
  return data
    .slice(hasHeader ? 1 : 0)
    .map((r) => {
      const p: NewPlayer = { name: '' };
      for (const col of COLUMNS) {
        const i = index[col.key];
        if (i !== undefined) (p as unknown as Record<string, string>)[col.key] = text(r[i]);
      }
      if (!p.name && first >= 0) p.name = [text(r[first]), last >= 0 ? text(r[last]) : ''].filter(Boolean).join(' ');
      return p;
    })
    .filter((p) => p.name);
}

async function readRosterFile(file: File): Promise<NewPlayer[]> {
  if (/\.xlsx$/i.test(file.name)) {
    const { readSheet } = await import('read-excel-file/browser');
    return rowsToPlayers((await readSheet(file)) as Cell[][]);
  }
  if (/\.xls$/i.test(file.name)) throw new Error('Old .xls files are not supported. Save the sheet as .xlsx or .csv and try again.');
  return new Promise((resolve, reject) =>
    Papa.parse<string[]>(file, {
      skipEmptyLines: true,
      complete: (r) => resolve(rowsToPlayers(r.data)),
      error: (e) => reject(new Error(e.message)),
    }),
  );
}

export default function Teams() {
  const app = useApp();
  const [error, setError] = useState('');
  // A team deleted a moment ago is gone from the screen, though the delete can still be undone.
  const gone = usePendingDeletes();
  const team = app.team!;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <PageTitle
            about={{
              tour: 'team',
              lead: 'This team’s details and the people around it.',
              points: ['Its roster, who helps coach it, its parents and family, and its schedule link.', 'To work on another team, use "Switch team" at the top of the menu.'],
            }}
          >
            Team
          </PageTitle>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {gone.has(`team:${team.id}`) ? (
        <div className="empty">
          <h2>{team.name} is being deleted</h2>
          <p>Use Undo in the corner to keep it. Otherwise you will be asked to choose another team in a moment.</p>
        </div>
      ) : (
        <TeamPanel key={team.id} team={team} onError={setError} />
      )}
    </div>
  );
}

/** What a helper can be allowed to change. */
const PERM_LABELS: [TeamPerm, string][] = [
  ['plans', 'Practices'],
  ['drills', 'Drills'],
  ['plays', 'Playbook'],
  ['resources', 'Resources'],
  ['roster', 'Roster'],
  ['schedule', 'Schedule'],
];

const KIND_WORDS: Record<TeamContact['kind'], string> = { parent: 'Parent or guardian', family: 'Family', friend: 'Friend of the team', guest: 'Guest (sees only video shared with them)' };
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/**
 * The people around a team who do not coach it: parents, family and friends, listed under the
 * player each one is here for. A parent written on the roster file is under their player too.
 * Anyone tied to the team and to no player is in a group of their own at the bottom.
 */
function FamilyCard({ team, players, canSee, canEdit, onClearOwn }: { team: Team; players: Player[] | null; canSee: boolean; canEdit: boolean; /** Takes off a parent who is only written on the player. */ onClearOwn: (p: Player) => void }) {
  const [data, setData] = useState<TeamContacts | null>(null);
  const seeAsParent = usePortalPreview();
  const [error, setError] = useState('');
  const [said, setSaid] = useState('');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [kind, setKind] = useState<TeamContact['kind']>('parent');
  const [invite, setInvite] = useState(true);
  // The players the new person is tied to from the start.
  const [forPlayers, setForPlayers] = useState<number[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [linking, setLinking] = useState<TeamContact | null>(null);
  // The player someone is being added for.
  const [addingTo, setAddingTo] = useState<Player | null>(null);
  useEffect(() => {
    setData(null);
    if (canSee) api.teamContacts(team.id).then(setData, (e) => setError((e as Error).message));
  }, [team.id, canSee]);
  const act = async (work: () => Promise<TeamContacts>, done = '') => {
    setBusy(true);
    try {
      const next = await work();
      setData(next);
      setError('');
      setSaid(next.warning || done);
      setBusy(false);
      return true;
    } catch (e) {
      setSaid('');
      setError((e as Error).message);
      setBusy(false);
      return false;
    }
  };
  const roster = (players || []).filter((pl) => pl.active);
  // Parents written on the roster who have not been added here by the same address.
  const listed = new Set((data?.contacts ?? []).map((c) => c.email).filter(Boolean));
  const fromRoster = (players || []).filter((pl) => (pl.parent_name.trim() || pl.parent_email.trim()) && !listed.has(pl.parent_email.trim().toLowerCase()));
  const contacts = data?.contacts ?? [];
  const total = contacts.length + fromRoster.length;
  const emails = [...new Set([...contacts.map((c) => c.email), ...fromRoster.map((pl) => pl.parent_email.trim())].filter(Boolean))];
  // The players in jersey order, each with their people. Someone here for two players is under both.
  const inOrder = [...roster].sort((a, b) => {
    const x = a.number.trim();
    const y = b.number.trim();
    if (!x || !y) return x || y ? (x ? -1 : 1) : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    return x.localeCompare(y, undefined, { numeric: true }) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
  const onRoster = new Set(roster.map((pl) => pl.id));
  // Tied to the team and to no player on it: friends, guests, and anyone not linked yet.
  const loose = contacts.filter((c) => !c.player_ids.some((id) => onRoster.has(id)));
  const ownLoose = fromRoster.filter((pl) => !onRoster.has(pl.id));
  /** A person on the list, as a line under a player or in the group at the bottom. */
  const personRow = (c: TeamContact, key: string) => (
    <tr key={key}>
      <td>
        <strong>{c.name || c.email}</strong>
        {c.name && c.email && (
          <div className="small">
            <a href={`mailto:${c.email}`}>{c.email}</a>
          </div>
        )}
      </td>
      <td>
        {/* What they are to the team is changed right here: a guest made a parent, say. */}
        {canEdit ? (
          <select
            className="input fam-role"
            aria-label={`What ${c.name || c.email} is to the team`}
            value={c.kind}
            disabled={busy}
            onChange={(e) => {
              const k = e.target.value as TeamContact['kind'];
              act(() => api.updateTeamContact(team.id, c.id, { name: c.name, email: c.email, kind: k, player_ids: c.player_ids }), `${c.name || c.email} is now listed as: ${KIND_WORDS[k]}.`);
            }}
          >
            {(Object.keys(KIND_WORDS) as TeamContact['kind'][]).map((k) => (
              <option key={k} value={k}>
                {KIND_WORDS[k]}
              </option>
            ))}
          </select>
        ) : (
          KIND_WORDS[c.kind]
        )}
      </td>
      <td>
        {c.joined ? (
          <span className="fam-joined">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.800" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12.500l4.500 4.500L19 7.500" />
            </svg>
            Has an account
          </span>
        ) : c.invited_at ? (
          <span className="muted small">Sent {fmtDay(c.invited_at)}</span>
        ) : (
          <span className="muted small">Not invited</span>
        )}
        {canEdit && data?.mail && c.email && !c.joined && (
          <>
            {' '}
            <button type="button" className="btn small fam-invite" disabled={busy} onClick={() => act(() => api.inviteTeamContact(team.id, c.id, ''), `An invitation was sent to ${c.name || c.email}.`)}>
              {c.invited_at ? 'Send again' : 'Invite'}
            </button>
          </>
        )}
      </td>
      <td className="fam-acts">
        {canEdit && (
          <>
            <button type="button" className="link small" onClick={() => setLinking(c)} title="Choose which players they are here for">
              {c.player_ids.some((id) => onRoster.has(id)) ? 'Change players' : 'Link to players'}
            </button>
            <button
              type="button"
              className="link small danger"
              onClick={async () => {
                if (await confirmDialog({ title: `Take ${c.name || c.email} off the list?`, body: 'They stop being listed with this team. Nothing is sent to them.', confirmLabel: 'Take off', danger: true }))
                  act(() => api.removeTeamContact(team.id, c.id));
              }}
            >
              Remove
            </button>
          </>
        )}
      </td>
    </tr>
  );
  /** A parent who is only written on the player, from the roster file. */
  const ownRow = (pl: Player) => (
    <tr key={`own${pl.id}`}>
      <td>
        <strong>{pl.parent_name || 'Parent'}</strong>
        {pl.parent_email && (
          <div className="small">
            <a href={`mailto:${pl.parent_email}`}>{pl.parent_email}</a>
          </div>
        )}
      </td>
      <td>{KIND_WORDS.parent}</td>
      <td>
        <span className="muted small">From the roster file{onRoster.has(pl.id) ? '' : ` · ${pl.name}`}</span>
        {canEdit && data?.mail && pl.parent_email.trim() && (
          <>
            {' '}
            <button
              type="button"
              className="btn small fam-invite"
              disabled={busy}
              onClick={() => act(() => api.addTeamContact(team.id, { name: pl.parent_name, email: pl.parent_email, kind: 'parent', player_ids: [pl.id], invite: true, note: '' }), `An invitation was sent to ${pl.parent_name || pl.parent_email}.`)}
            >
              Invite
            </button>
          </>
        )}
      </td>
      <td className="fam-acts">
        {canEdit && (
          <button
            type="button"
            className="link small danger"
            onClick={async () => {
              if (await confirmDialog({ title: `Take ${pl.parent_name || pl.parent_email} off ${pl.name}?`, body: 'They were written on the player in the roster. Nothing is sent to them.', confirmLabel: 'Take off', danger: true })) onClearOwn(pl);
            }}
          >
            Remove
          </button>
        )}
      </td>
    </tr>
  );
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const sending = invite && !!data?.mail && !!email.trim();
    if (await act(() => api.addTeamContact(team.id, { name, email, kind, player_ids: kind === 'guest' ? [] : forPlayers, invite: sending, note }), sending ? `${name || email} was added and sent an invitation.` : `${name || email} was added.`)) {
      setForPlayers([]);
      setName('');
      setEmail('');
      setNote('');
      setAdding(false);
    }
  };
  return (
    <div className="card">
      <div className="card-head">
        <h2>Parents, family &amp; friends {canSee && total > 0 && <span className="muted">({total})</span>}</h2>
        {canSee && (
          <span className="row-actions">
            <button type="button" className="btn small" title="See the team's page as a parent does. Nothing you do there is saved." onClick={() => seeAsParent(team.id)}>
              Preview portal
            </button>
            {emails.length > 0 && (
              <a className="btn small" href={`mailto:?bcc=${encodeURIComponent(emails.join(','))}`}>
                Email everyone
              </a>
            )}
            {canEdit && (
              <button type="button" className="btn small primary" onClick={() => setAdding(!adding)}>
                {adding ? 'Close' : '+ Add or invite someone'}
              </button>
            )}
          </span>
        )}
      </div>
      {!canSee ? (
        <p className="muted small">Parent and family contacts are hidden for you on this team.</p>
      ) : (
        <>
          <InviteAsks teamId={team.id} teamName={team.name} onAnswered={() => api.teamContacts(team.id).then(setData, () => {})} />
          {error && <p className="error">{error}</p>}
          <Done text={said} clear={() => setSaid('')} />
          {adding && (
            <form className="family-add" onSubmit={add}>
              <Field label="Name">
                <input className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label="Email">
                <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
              <Field label="They are">
                <select className="input" value={kind} onChange={(e) => setKind(e.target.value as TeamContact['kind'])}>
                  {(Object.keys(KIND_WORDS) as TeamContact['kind'][]).map((k) => (
                    <option key={k} value={k}>
                      {KIND_WORDS[k]}
                    </option>
                  ))}
                </select>
              </Field>
              {kind !== 'guest' && roster.length > 0 && (
                <div className="family-wide">
                  <span className="field-label">Connected to (optional)</span>
                  <div className="chips" role="group" aria-label="The players they are connected to">
                    {roster.map((pl) => {
                      const on = forPlayers.includes(pl.id);
                      return (
                        <button key={pl.id} type="button" className={`chip toggle ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setForPlayers(on ? forPlayers.filter((x) => x !== pl.id) : [...forPlayers, pl.id])}>
                          {pl.name}
                        </button>
                      );
                    })}
                  </div>
                  <span className="muted small">Choose their player, or leave it empty for the whole team. The invitation names the player.</span>
                </div>
              )}
              {data?.mail ? (
                <label className="check family-wide">
                  <input type="checkbox" checked={invite} onChange={(e) => setInvite(e.target.checked)} /> Send them an invitation by email, saying you added them to {team.name}
                </label>
              ) : (
                <p className="muted small family-wide">Email is not set up on this site, so they are added to the list without an invitation.</p>
              )}
              {data?.mail && invite && (
                <label className="family-wide">
                  <span className="field-label">Add a note to the invitation (optional)</span>
                  <textarea className="input" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
                </label>
              )}
              <div className="family-wide">
                <button className="btn primary" disabled={busy || (!name.trim() && !email.trim())}>
                  {invite && data?.mail && email.trim() ? 'Add and invite' : 'Add'}
                </button>
              </div>
            </form>
          )}
          {data === null || players === null ? (
            <p className="muted small">Loading…</p>
          ) : total === 0 && roster.length === 0 ? (
            <p className="muted small">Nobody yet. Add a parent, a relative or a friend of the team here. Once the roster has players, each one gets a list of their own.</p>
          ) : (
            <div className="table-scroll">
              <table className="table family fam-groups">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th>They are</th>
                    <th>Invitation</th>
                    <th />
                  </tr>
                </thead>
                {inOrder.map((pl) => {
                  const people = contacts.filter((c) => c.player_ids.includes(pl.id));
                  const own = fromRoster.find((x) => x.id === pl.id);
                  return (
                    <tbody key={pl.id}>
                      <tr className="fam-group">
                        <th colSpan={3} scope="rowgroup">
                          {pl.number.trim() && <span className="fam-group-num">#{pl.number.trim()}</span>}
                          {pl.name}
                          {people.length + (own ? 1 : 0) === 0 && <span className="muted small fam-group-none">Nobody yet</span>}
                        </th>
                        <td className="fam-acts">
                          {canEdit && (
                            <button type="button" className="btn small" aria-label={`Add a parent or family member for ${pl.name}`} onClick={() => setAddingTo(pl)}>
                              + Add
                            </button>
                          )}
                        </td>
                      </tr>
                      {own && ownRow(own)}
                      {people.map((c) => personRow(c, `${pl.id}:${c.id}`))}
                    </tbody>
                  );
                })}
                {(loose.length > 0 || ownLoose.length > 0) && (
                  <tbody>
                    <tr className="fam-group">
                      <th colSpan={4} scope="rowgroup">
                        The whole team
                        <span className="muted small fam-group-none">Not linked to a player</span>
                      </th>
                    </tr>
                    {ownLoose.map(ownRow)}
                    {loose.map((c) => personRow(c, `t:${c.id}`))}
                  </tbody>
                )}
              </table>
            </div>
          )}
        </>
      )}
      {addingTo && <AddPlayerFamily team={team} player={addingTo} data={data} onClose={() => setAddingTo(null)} act={act} />}
      {linking && (
        <LinkPlayers
          contact={linking}
          players={roster}
          onClose={() => setLinking(null)}
          save={async (ids, k) => {
            if (await act(() => api.updateTeamContact(team.id, linking.id, { name: linking.name, email: linking.email, kind: k, player_ids: ids }), 'Saved.')) setLinking(null);
          }}
        />
      )}
    </div>
  );
}

/** Choosing which players a person belongs to, and what they are to the team. */
function LinkPlayers({ contact, players, onClose, save }: { contact: TeamContact; players: Player[]; onClose: () => void; save: (ids: number[], kind: TeamContact['kind']) => void }) {
  const [ids, setIds] = useState<number[]>(contact.player_ids);
  const [kind, setKind] = useState(contact.kind);
  return (
    <Modal title={`Who is ${contact.name || contact.email} here for?`} onClose={onClose}>
      <Field label="They are">
        <select className="input" value={kind} onChange={(e) => setKind(e.target.value as TeamContact['kind'])}>
          {(Object.keys(KIND_WORDS) as TeamContact['kind'][]).map((k) => (
            <option key={k} value={k}>
              {KIND_WORDS[k]}
            </option>
          ))}
        </select>
      </Field>
      <p className="muted small">Tick their players. Leave them all unticked for a friend of the whole team, or to decide later.</p>
      {players.length === 0 ? (
        <p className="muted small">There are no players on the roster yet.</p>
      ) : (
        <ul className="share-people">
          {players.map((pl) => (
            <li key={pl.id}>
              <label className="check">
                <input type="checkbox" checked={ids.includes(pl.id)} onChange={(e) => setIds((list) => (e.target.checked ? [...list, pl.id] : list.filter((id) => id !== pl.id)))} />
                <span>
                  {pl.name}
                  {pl.number && <span className="muted small"> · #{pl.number}</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn primary" onClick={() => save(ids, kind)}>
          Save
        </button>
      </div>
    </Modal>
  );
}

const CalIcon = ({ d }: { d: string }) => (
  <svg className="cal-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.700" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

/** The owner's list of people the team is shared with, and what each one may change. */
function StaffCard({ team }: { team: Team }) {
  const { user: me } = useApp();
  const [staff, setStaff] = useState<StaffMember[] | null>(null);
  // People invited by email who have not made their account yet.
  const [invites, setInvites] = useState<TeamInvite[]>([]);
  const [note, setNote] = useState('');
  const [email, setEmail] = useState('');
  const [title, setTitle] = useState('Assistant coach');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const run = useCallback(async (fn: () => Promise<StaffMember[]>, after?: () => void) => {
    setBusy(true);
    try {
      setStaff(await fn());
      setError('');
      after?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    run(() => api.staff(team.id));
    api.invites(team.id).then(setInvites, () => {});
  }, [run, team.id]);
  const invite = async (fn: () => Promise<TeamInvite[]>, done: string) => {
    setBusy(true);
    setNote('');
    try {
      setInvites(await fn());
      setError('');
      setNote(done);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const share = () => {
    const to = email.trim();
    setNote('');
    run(
      () => api.addStaff(team.id, { email: to, title }),
      () => {
        setEmail('');
        // Someone with no account yet shows up as an invitation instead.
        api.invites(team.id).then((list) => {
          setInvites(list);
          if (list.some((i) => i.email === to.toLowerCase())) setNote(`Invitation emailed to ${to}. They join the team once they have created their account.`);
        }, () => {});
      },
    );
  };

  const setPerm = (m: StaffMember, perm: TeamPerm, on: boolean) => {
    const perms = { ...m.perms, [perm]: on };
    // Changing the roster means seeing all of it.
    if (perm === 'roster' && on) perms.contacts = true;
    if (perm === 'contacts' && !on) perms.roster = false;
    setStaff((list) => (list || []).map((x) => (x.user_id === m.user_id ? { ...x, perms } : x)));
    run(() => api.updateStaff(team.id, m.user_id, { perms }));
  };
  /** Handing over the team itself is asked about first: it includes deleting it. */
  const setManage = async (m: StaffMember, on: boolean) => {
    if (on) {
      const ok = await confirmDialog({
        title: `Let ${m.name} manage ${team.name}?`,
        body: `${m.name} will be able to rename the team, delete it with its practices and roster, and add, remove or change the other coaches and helpers.`,
        confirmLabel: 'Allow',
      });
      if (!ok) return;
    }
    setPerm(m, 'manage', on);
  };
  const remove = async (m: StaffMember) => {
    const ok = await confirmDialog({ title: `Stop sharing with ${m.name}?`, body: `${m.name} will no longer see ${team.name}. What they added stays.`, confirmLabel: 'Stop sharing', danger: true });
    if (ok) run(() => api.removeStaff(team.id, m.user_id));
  };

  const add = (
    <form
      className="add-row staff-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (email.trim()) share();
      }}
    >
      <input className="input grow" type="email" aria-label="Email of the person to add" placeholder="Email address" value={email} onChange={(e) => setEmail(e.target.value)} />
      <input className="input" aria-label="Their title" placeholder="Title, such as Assistant coach" maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} />
      <button className="btn primary" disabled={busy || !email.trim()}>
        Share team
      </button>
    </form>
  );

  return (
    <div className="card">
      <div className="card-head">
        <h2>Coaches and helpers {staff && staff.length > 0 && <span className="muted">({staff.length})</span>}</h2>
      </div>
      {add}
      <p className="muted small">
        If they already have a Dime Coach account, use the exact email they sign in with. Anyone else is emailed an invitation to create an account. Manage team covers renaming, deleting and
        sharing the team.
      </p>
      {error && <p className="error">{error}</p>}
      <Done text={note} clear={() => setNote('')} />

      {invites.length > 0 && (
        <ul className="staff-list compact invite-list" aria-label="Invitations waiting">
          {invites.map((i) => (
            <li key={i.id} className="staff-row invite-row">
              <div className="staff-top">
                <span className="staff-who">
                  <strong>{i.email}</strong>
                  <span className="kind">{i.expired ? 'Invitation expired' : 'Invited'}</span>
                  <span className="muted small">
                    {i.title} · {i.expired ? 'send it again to give them a new link' : 'waiting for them to create an account'}
                  </span>
                </span>
                <button className="btn small" disabled={busy} onClick={() => invite(() => api.resendInvite(team.id, i.id), `Invitation sent to ${i.email} again.`)}>
                  Send again
                </button>
                <button className="btn small danger" disabled={busy} onClick={() => invite(() => api.cancelInvite(team.id, i.id), `Invitation to ${i.email} cancelled.`)}>
                  Cancel
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {staff && staff.length > 0 && (
        <ul className="staff-list compact">
          {staff.map((m) => {
            // Someone managing a team that is not theirs can change other people, not themselves.
            const self = m.user_id === me.id;
            const chip = (perm: TeamPerm, label: string, extra = '') => (
              <button
                key={perm}
                type="button"
                className={`chip toggle perm-chip ${extra} ${m.perms[perm] ? 'on' : ''}`}
                aria-pressed={m.perms[perm]}
                disabled={self}
                onClick={() => (perm === 'manage' ? setManage(m, !m.perms.manage) : setPerm(m, perm, !m.perms[perm]))}
              >
                <span aria-hidden="true">{m.perms[perm] ? '✓' : '–'}</span>
                {label}
              </button>
            );
            return (
              <li key={m.user_id} className="staff-row">
                <div className="staff-top">
                  <span className="staff-who">
                    <StatusDot id={m.user_id} />
                    <strong>{m.name}</strong>
                    {self && <span className="kind">You</span>}
                    <span className="muted small">{m.email}</span>
                  </span>
                  <input
                    className="input staff-title"
                    aria-label={`Title for ${m.name}`}
                    defaultValue={m.title}
                    maxLength={60}
                    disabled={self}
                    onBlur={(e) => e.target.value.trim() !== m.title && run(() => api.updateStaff(team.id, m.user_id, { title: e.target.value }))}
                  />
                  {!self && (
                    <button className="btn small danger" onClick={() => remove(m)}>
                      Remove
                    </button>
                  )}
                </div>
                <div className="staff-perms" role="group" aria-label={`What ${m.name} can do`}>
                  <span className="perm-head">Can change</span>
                  {PERM_LABELS.map(([perm, label]) => chip(perm, label))}
                  <span className="perm-sep" aria-hidden="true" />
                  <span className="perm-head">Can see</span>
                  {chip('contacts', 'Parent contacts')}
                  <span className="perm-sep" aria-hidden="true" />
                  {chip('manage', 'Manage team', 'manage')}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The question asked before a team is deleted: everything that goes with it, counted, and what happens next. */
function DeleteTeamDialog({ team, what, onClose, onDelete }: { team: Team; what: TeamDeletion; onClose: () => void; onDelete: () => Promise<void> }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const n = (count: number, one: string, many: string) => (count > 0 ? `${count} ${count === 1 ? one : many}` : '');
  const mb = what.file_bytes >= 1024 * 1024 ? `${Math.round(what.file_bytes / 1024 / 1024)} MB` : `${Math.max(1, Math.round(what.file_bytes / 1024))} KB`;
  const goes = [
    n(what.players, 'player on the roster', 'players on the roster'),
    n(what.practices, 'practice', 'practices'),
    n(what.games, 'game, with its score and stats', 'games, with their scores and stats'),
    n(what.homework, 'homework sheet', 'homework sheets'),
    n(what.templates, 'practice template', 'practice templates'),
    n(what.notes, 'coach note or rating on players', 'coach notes and ratings on players'),
    n(what.videos, 'saved game video, with its clips', 'saved game videos, with their clips'),
    what.files > 0 ? `${n(what.files, 'uploaded picture or video', 'uploaded pictures and videos')} used only by this team (${mb})` : '',
    'The schedule, announcements, chat and everything else written for this team',
  ].filter(Boolean);
  const lose = [n(what.helpers, 'coach or helper', 'coaches and helpers'), n(what.followers, 'parent, family member or friend', 'parents, family members and friends')].filter(Boolean);
  const ok = typed.trim().toLowerCase() === team.name.trim().toLowerCase();
  return (
    <Modal title={`Delete "${team.name}"?`} onClose={onClose}>
      <div className="del-team">
        <p className="del-team-lead">This deletes the whole team, for everyone.</p>
        <h4>What is deleted</h4>
        <ul>
          {goes.map((g) => (
            <li key={g}>{g}</li>
          ))}
        </ul>
        <h4>Who loses access, right away</h4>
        <ul>
          <li>You, and anyone else who coaches this team</li>
          {lose.map((g) => (
            <li key={g}>{g}</li>
          ))}
        </ul>
        <h4>What is kept</h4>
        <ul>
          <li>Your drills, plays and categories, which belong to your account</li>
          <li>Resources that are also used by another team, a drill or a play</li>
          <li>Your other teams</li>
        </ul>
        <p className="del-team-after">
          The team is kept for {what.keep_days} days and then removed for good. During that time <strong>only the system administrator can bring it back</strong>. You cannot undo this yourself.
        </p>
        <label className="field">
          <span className="field-label">Type the team's name to delete it</span>
          <input className="input" autoFocus placeholder={team.name} value={typed} onChange={(e) => setTyped(e.target.value)} />
        </label>
      </div>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose}>
          Keep the team
        </button>
        <button
          type="button"
          className="btn danger"
          disabled={!ok || busy}
          onClick={async () => {
            setBusy(true);
            await onDelete();
            setBusy(false);
          }}
        >
          Delete team
        </button>
      </div>
    </Modal>
  );
}

/** What follows a team's sport, each of which the system administrator can move to another sport by itself. */
const SPORT_PART_CHOICES: { id: SportPart; label: string; hint: string }[] = [
  { id: 'name', label: 'Name and ball', hint: 'What the team is shown as, and its pictures' },
  { id: 'library', label: 'Categories and drills', hint: 'The library its practices are built from' },
  { id: 'playbook', label: 'Playbook', hint: 'Its plays, and the court or field they are drawn on' },
  { id: 'scoring', label: 'Scoring and stats', hint: 'The scoring pad and the numbers it keeps' },
  { id: 'game', label: 'Positions and game plan', hint: 'Position names, lineups and how a game is divided' },
];

/**
 * The system administrator's way to change a team's sport. Picking another sport asks which parts
 * of the team move to it: any that are left out stay exactly as they are.
 */
function TeamSport({ team }: { team: Team }) {
  const app = useApp();
  const real = app.sports.find((s) => s.id === team.sport_id)?.name || '';
  const now = team.sport_label || real;
  // Which sport each part follows today.
  const at: Record<SportPart, string> = { name: now, library: real, playbook: app.playSport?.name || real, scoring: app.scoreSport || real, game: app.gameSport || real };
  const mixed = SPORT_PART_CHOICES.filter((p) => at[p.id].toLowerCase() !== now.toLowerCase());
  const choices = [...new Set([...SPORT_CHOICES, ...app.sports.map((s) => s.name), ...Object.values(at)].filter(Boolean).map((n) => SPORT_CHOICES.find((c) => c.toLowerCase() === n.toLowerCase()) ?? n))];
  // The sport picked from the list, while it is asked which parts move to it.
  const [to, setTo] = useState('');
  const [parts, setParts] = useState<SportPart[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const there = (p: SportPart) => at[p].toLowerCase() === to.toLowerCase();
  const change = async () => {
    setBusy(true);
    try {
      await api.setTeamSport(team.id, to, parts);
      await app.reload();
      setTo('');
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <>
      <span className="sport-pick">
      <select
        className="input"
        aria-label="Sport"
        title="Only the system administrator can change a team's sport"
        // It always shows the team's sport. Picking one only opens the question.
        value={to || (choices.find((c) => c.toLowerCase() === now.toLowerCase()) ?? now)}
        onChange={(e) => {
          setError('');
          setParts([]);
          setTo(e.target.value);
        }}
      >
        {choices.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
        {/* Only a team whose parts follow different sports has anything to say here. */}
        {mixed.length > 0 && (
          <InfoTip about="What this team takes from another sport">
            Shown as {now}, with these from another sport:
            {mixed.map((p) => (
              <span key={p.id} className="sport-mixed-line">
                {p.label}: <strong>{at[p.id]}</strong>
              </span>
            ))}
          </InfoTip>
        )}
      </span>
      {to && (
        <Modal title={`Change ${team.name} to ${to}`} onClose={() => setTo('')}>
          {error && <p className="error">{error}</p>}
          <p className="muted small res-add-lead">Tick what moves to {to}. Anything left unticked stays exactly as the team has it now. The roster, practices, games and notes are never changed.</p>
          <div className="sport-parts">
            {SPORT_PART_CHOICES.map((p) => (
              <label key={p.id} className={`check sport-part ${there(p.id) ? 'there' : ''}`}>
                <input type="checkbox" disabled={there(p.id)} checked={there(p.id) || parts.includes(p.id)} onChange={(e) => setParts((ps) => (e.target.checked ? [...ps, p.id] : ps.filter((x) => x !== p.id)))} />
                <span>
                  <strong>{p.label}</strong>
                  <span className="muted small">{there(p.id) ? `Already ${to}` : `${p.hint}. Now ${at[p.id]}.`}</span>
                </span>
              </label>
            ))}
          </div>
          <div className="modal-actions">
            <button type="button" className="btn small sport-parts-all" onClick={() => setParts(SPORT_PART_CHOICES.map((p) => p.id).filter((p) => !there(p)))}>
              Tick all
            </button>
            <button type="button" className="btn" onClick={() => setTo('')}>
              Cancel
            </button>
            <button type="button" className="btn primary" disabled={busy || parts.length === 0} onClick={change}>
              Change
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

/** The steps for making a team: its sport first, then its details. Opened from the team-choosing screen. */
export function NewTeam({ onClose, onCreated }: { onClose: () => void; onCreated: (t: Team) => void }) {
  const app = useApp();
  const [name, setName] = useState('');
  const [season, setSeason] = useState('');
  // The sports with starters first, then any other sport this workspace already has. '' means a new one.
  const choices = [...SPORT_CHOICES, ...app.sports.map((s) => s.name).filter((n) => !SPORT_CHOICES.some((c) => c.toLowerCase() === n.toLowerCase()))];
  // Null until a sport is picked on the first screen. '' is "another sport", named on the second.
  const [sportName, setSportName] = useState<string | null>(null);
  const [newSport, setNewSport] = useState('');
  const chosen = (sportName || newSport).trim();
  const other = sportName === '';
  const have = app.sports.find((s) => s.name.toLowerCase() === chosen.toLowerCase());
  const kind = sportKind(chosen);
  const [error, setError] = useState('');

  const save = async () => {
    try {
      if (!chosen) return setError('Name the sport.');
      // A sport new to this account is added on the way, with its starter categories and drills.
      const sid = have?.id ?? (await api.createSport(chosen)).id;
      const t = await api.createTeam({ name, season, sport_id: sid });
      await app.reload();
      // The new team's setup checklist is kept with the account.
      app.refreshUser();
      onCreated(t);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (sportName === null)
    return (
      <Modal title="New team" onClose={onClose}>
        <p className="wizard-step muted small">Step 1 of 2</p>
        <h3 className="wizard-title">Which sport?</h3>
        <div className="sport-tiles">
          {choices.map((c) => (
            <button key={c} type="button" className="sport-tile" onClick={() => setSportName(c)}>
              <SportIcon sport={c} size={40} colored />
              {c}
            </button>
          ))}
          <button type="button" className="sport-tile" onClick={() => setSportName('')}>
            <SportIcon sport="" size={40} colored />
            Another sport
          </button>
        </div>
      </Modal>
    );
  return (
    <Modal title="New team" onClose={onClose}>
      <p className="wizard-step muted small">Step 2 of 2</p>
      <div className="wizard-sport">
        <SportIcon sport={chosen} size={30} colored />
        <strong>{other ? chosen || 'Another sport' : sportName}</strong>
        <button
          type="button"
          className="link small"
          onClick={() => {
            setSportName(null);
            setError('');
          }}
        >
          Change sport
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="fields stack">
        {other && (
          <Field label="Sport name">
            <input className="input" autoFocus={roomyScreen()} placeholder="Soccer" value={newSport} onChange={(e) => setNewSport(e.target.value)} />
          </Field>
        )}
        <Field label="Team name">
          <input className="input" autoFocus={!other && roomyScreen()} placeholder={/softball/i.test(chosen) ? '5th grade girls' : '5th grade boys'} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {/* Not a label: pressing between the choices would press the first of them. */}
        <div className="field">
          <span className="field-label">Season or year</span>
          <SeasonPicker value={season} onChange={setSeason} label="Season or year" />
        </div>
      </div>
      {!have && kind && (
        <p className="muted small">
          {chosen} comes with its own starter categories and drills, and a playbook that draws plays on a {kind} {surfaceWord(kind)}.
        </p>
      )}
      {!have && !kind && chosen && <p className="muted small">This sport starts with no categories or drills, and has no playbook yet. Add categories on the Categories page.</p>}
      <div className="modal-foot">
        <button className="btn" onClick={() => setSportName(null)}>
          Back
        </button>
        <button className="btn primary" onClick={save} disabled={!name.trim() || !chosen}>
          Create team
        </button>
      </div>
    </Modal>
  );
}

type TeamTab = 'team' | 'people' | 'family' | 'access' | 'opponents' | 'schedule';
const TABS: [TeamTab, string][] = [
  ['team', 'Team info & roster'],
  ['people', 'Coaches & helpers'],
  ['family', 'Parents & family'],
  ['access', 'Access & permissions'],
  ['opponents', 'Opponents'],
  ['schedule', 'Schedule integration'],
];

function TeamPanel({ team, onError }: { team: Team; onError: (msg: string) => void }) {
  const app = useApp();
  // The tab is in the address, so a link (or the welcome tour) can open a particular one.
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab') as TeamTab | null;
  // An older link to the announcements or the board, from when they were under Parents & family, still lands on them.
  const tab: TeamTab = asked === 'family' && params.get('view') ? 'access' : TABS.some(([id]) => id === asked) ? asked! : 'team';
  const setTab = (id: TeamTab) => setParams(id === 'team' ? {} : { tab: id }, { replace: true });
  const [name, setName] = useState(team.name);
  const [season, setSeason] = useState(team.season);
  const [players, setPlayers] = useState<Player[] | null>(null);
  const [pending, setPending] = useState<NewPlayer[] | null>(null);
  const [notice, setNotice] = useState('');
  /** Where the roster box's heading takes its main button. */
  const [rosterHead, setRosterHead] = useState<HTMLElement | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const gone = usePendingDeletes();
  const load = useCallback(async () => {
    try {
      setPlayers(await api.players(team.id));
      onError('');
    } catch (e) {
      onError((e as Error).message);
    }
  }, [team.id, onError]);
  useEffect(() => {
    load();
  }, [load]);

  const guard = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      onError('');
    } catch (e) {
      onError((e as Error).message);
    }
  };
  const logoInput = useRef<HTMLInputElement>(null);
  // The picture just chosen for the logo, while it is being placed in its frame.
  const [placing, setPlacing] = useState<File | null>(null);
  const saveTeam = () => {
    if (!name.trim()) return setName(team.name);
    if (name.trim() !== team.name || season !== team.season)
      guard(async () => {
        await api.updateTeam({ ...team, name: name.trim(), season });
        await app.reload();
      });
  };
  // What deleting the team would take with it, while that is being asked about.
  const [deleting, setDeleting] = useState<TeamDeletion | null>(null);
  const deleteTeam = async () => {
    try {
      setDeleting(await api.teamDeletion(team.id));
    } catch (e) {
      onError((e as Error).message);
    }
  };
  const reallyDelete = async () => {
    try {
      await api.deleteTeam(team.id);
      setDeleting(null);
      // There is no team open any more: back to the choosing screen.
      await app.reload();
      app.pickTeam();
    } catch (e) {
      setDeleting(null);
      onError((e as Error).message);
    }
  };
  const savePlayer = (p: Player) =>
    guard(async () => {
      const saved = await api.updatePlayer(p);
      setPlayers((ps) => (ps || []).map((x) => (x.id === saved.id ? saved : x)));
    });
  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const found = await readRosterFile(file);
      if (found.length === 0) onError('No players found in that file. It needs a Name column.');
      else setPending(found);
    } catch (e) {
      onError(`Could not read that file: ${(e as Error).message}`);
    }
    if (fileInput.current) fileInput.current.value = '';
  };
  const doImport = (replace: boolean) =>
    guard(async () => {
      const r = await api.importPlayers(team.id, pending!, replace);
      setPending(null);
      setNotice(`Imported ${r.imported} players.`);
      await load();
    });

  return (
    <div className="team-panel">
      <TopTabs fold tabs={TABS} value={tab} onChange={setTab} label="Parts of this team" signs={{ team: <RosterSign />, people: <WhistleSign />, family: <FamilySign />, access: <AccessSign />, schedule: <SyncSign />, opponents: <OpponentsSign sport={app.sports.find((s) => s.id === team.sport_id)?.name} /> }} />

      {tab === 'team' && (
      <div className="card">
        <div className="fields team-info-fields">
          <Field label="Team name" grow>
            <input className="input" disabled={!app.can('manage')} value={name} onChange={(e) => setName(e.target.value)} onBlur={saveTeam} />
          </Field>
          <Field label="Season or year">
            <input className="input" disabled={!app.can('manage')} value={season} onChange={(e) => setSeason(e.target.value)} onBlur={saveTeam} />
          </Field>
          <Field label="Sport">
            {app.user.is_system_admin ? (
              <TeamSport team={team} />
            ) : (
              <input className="input" disabled value={app.sports.find((s) => s.id === team.sport_id)?.name || ''} />
            )}
          </Field>
          {/* The team's logo, beside its sport: the picture, and the buttons that change it or take it away. */}
          {(app.can('manage') || team.logo) && (
            <div className="field team-logo-field">
              <span className="field-label">Team logo</span>
              <span className="team-logo-actions">
                {team.logo ? <img className="team-logo-preview" src={team.logo} alt={`${team.name} logo`} /> : <span className="team-logo-preview none" aria-hidden="true" />}
                {app.can('manage') && (
                  <>
                    <input
                      ref={logoInput}
                      type="file"
                      accept="image/*"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) setPlacing(file);
                      }}
                    />
                    {placing && (
                      <LogoPlacer
                        file={placing}
                        onCancel={() => setPlacing(null)}
                        onSave={async (logo) => {
                          await api.setTeamLogo(team.id, logo);
                          await app.reload();
                          setPlacing(null);
                        }}
                      />
                    )}
                    <button type="button" className="btn small icon-btn" aria-label={team.logo ? 'Change the logo' : 'Upload a logo'} title={team.logo ? 'Change the logo' : 'Upload a logo'} onClick={() => logoInput.current?.click()}>
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.800" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        {team.logo ? <path d="M4 20h4L19 9l-4-4L4 16v4ZM13.500 6.500l4 4" /> : <path d="M12 16V5M7.500 9.500 12 5l4.500 4.500M5 19.500h14" />}
                      </svg>
                    </button>
                    {team.logo && (
                      <button
                        type="button"
                        className="btn small icon-btn"
                        aria-label="Remove the logo"
                        title="Remove the logo"
                        onClick={() =>
                          guard(async () => {
                            await api.setTeamLogo(team.id, '');
                            await app.reload();
                          })
                        }
                      >
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.800" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M5 7h14M10 7V4.500h4V7M7 7l.800 12.500h8.400L17 7M10 11v5M14 11v5" />
                        </svg>
                      </button>
                    )}
                  </>
                )}
              </span>
            </div>
          )}
          <div className="field end">
            {app.can('manage') && (
              <button className="btn danger" onClick={deleteTeam}>
                Delete team
              </button>
            )}
          </div>
        </div>
        {deleting && <DeleteTeamDialog team={team} what={deleting} onClose={() => setDeleting(null)} onDelete={reallyDelete} />}
        {/* Demo teams made before this was dropped still carry the old sample-data line: it is not shown. */}
        {team.notes && !team.notes.startsWith('Sample data.') && <p className="muted small">{team.notes}</p>}
      </div>
      )}

      {tab === 'people' && (
        <>
          {app.can('manage') ? (
            <StaffCard team={team} />
          ) : (
            <div className="card">
              <h2>Coaches and helpers</h2>
              <p className="muted small">{app.access?.owner_name} decides who this team is shared with.</p>
            </div>
          )}
        </>
      )}

      {tab === 'family' && (
        <>
          <FamilyCard team={team} players={players} canSee={app.can('contacts')} canEdit={app.can('roster')} onClearOwn={(p) => savePlayer({ ...p, parent_name: '', parent_email: '' })} />
        </>
      )}
      {/* What coaches, parents, family and friends can each see and do, with the announcements and the live video settings beside it. */}
      {tab === 'access' && <FamilyPageCard team={team} canEdit={app.can('roster')} />}

      {tab === 'opponents' && <OpponentsCard team={team} canEdit={app.can('plans')} />}

      {tab === 'schedule' && (
        <fieldset className="plain" disabled={!app.can('schedule')}>
          <CalendarCard team={team} />
          <ScheduleUpload team={team} />
        </fieldset>
      )}

      {tab === 'team' && (
      <fieldset className="plain" disabled={!app.can('roster')}>
      <div className="card">
        <div className="card-head">
          <h2>Roster &amp; profiles {players && <span className="muted">({players.length})</span>}</h2>
          <span className="pp-head-slot" ref={setRosterHead} />
        </div>
        <Done text={notice} clear={() => setNotice('')} />
        {!app.can('roster') && (
          <p className="banner">
            View only. {app.access?.owner_name} has not given you permission to change the roster
            {app.can('contacts') ? '.' : ', and parent contacts and player notes are hidden.'}
          </p>
        )}

        {players === null ? (
          <p className="muted">Loading…</p>
        ) : (
          <RosterProfiles
            team={team}
            players={players.filter((p) => !gone.has(`player:${p.id}`))}
            canEdit={app.can('roster')}
            canSee={app.can('contacts')}
            headSlot={rosterHead}
            below={
              app.can('roster') && (
                <>
                  <input ref={fileInput} type="file" accept=".csv,.xlsx,.xls" hidden onChange={(e) => onFile(e.target.files?.[0])} />
                  <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
                    Upload roster (CSV or Excel)
                  </button>
                  <a className="btn" href={TEMPLATE} download="roster-template.csv">
                    Download a template
                  </a>
                </>
              )
            }
            onSave={savePlayer}
            onAdd={(name) =>
              guard(async () => {
                await api.createPlayer(team.id, { name });
                await load();
              })
            }
            onDelete={async (p) => {
              const ok = await confirmDialog({
                title: `Remove ${p.name} from the roster?`,
                body: 'They also disappear from groups and player notes in existing practices. Their profile, with its notes and ratings, is deleted too.',
                confirmLabel: 'Remove player',
                danger: true,
              });
              if (ok) deleteLater({ key: `player:${p.id}`, message: `Removed ${p.name} from the roster.`, run: () => api.deletePlayer(p.id), done: load, failed: onError });
            }}
          />
        )}
      </div>
      </fieldset>
      )}

      {pending && (
        <Modal title={`Import ${pending.length} players?`} onClose={() => setPending(null)} wide>
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  {COLUMNS.slice(0, 6).map((c) => (
                    <th key={c.key}>{c.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pending.slice(0, 8).map((p, i) => (
                  <tr key={i}>
                    {COLUMNS.slice(0, 6).map((c) => (
                      <td key={c.key}>{String(p[c.key] ?? '')}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pending.length > 8 && <p className="muted small">And {pending.length - 8} more.</p>}
          <div className="modal-foot">
            <button className="btn" onClick={() => setPending(null)}>
              Cancel
            </button>
            {(players?.length || 0) > 0 && (
              <button
                className="btn danger"
                onClick={async () => {
                  const ok = await confirmDialog({
                    title: 'Replace the whole roster?',
                    body: 'Existing players are removed from groups and notes in past practices.',
                    confirmLabel: 'Replace roster',
                    danger: true,
                  });
                  if (ok) doImport(true);
                }}
              >
                Replace current roster
              </button>
            )}
            <button className="btn primary" onClick={() => doImport(false)}>
              Add to roster
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

const CAL_ICONS = {
  phone: 'M7 3.500h10a1.500 1.500 0 0 1 1.500 1.500v14a1.500 1.500 0 0 1-1.500 1.500H7A1.500 1.500 0 0 1 5.500 19V5A1.500 1.500 0 0 1 7 3.500ZM10.500 17.500h3',
  screen: 'M4 5h16v11H4ZM9 20h6M12 16v4',
  team: 'M9 11.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7ZM2.500 20c.600-3.300 3.200-5 6.500-5s5.900 1.700 6.500 5M16 4.700a3.500 3.500 0 0 1 0 6.600M18 15.300c1.900.700 3.100 2.300 3.500 4.700',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM12 3v2.500M12 18.500V21M3 12h2.500M18.500 12H21M5.600 5.600l1.800 1.800M16.600 16.600l1.800 1.800M5.600 18.400l1.800-1.800M16.600 7.400l1.800-1.800',
  calendar: 'M5 6h14v14H5ZM5 10h14M9 3.500V7M15 3.500V7',
  link: 'M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1',
  paste: 'M9 4.500h6v3H9ZM9 6H6.500v14.500h11V6H15M12 11v6M9.500 14.500 12 17l2.500-2.500',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11v5.500M12 7.700v.200',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6Z',
};
type CalAppId = 'gamechanger' | 'teamsnap' | 'sportsengine' | 'google';
/** Where each team app keeps its calendar link. The last step, pasting it here, is the same for all of them. */
const CAL_APPS: { id: CalAppId; name: string; badge: string; color: string; /** Recognises a link from this app. */ match: RegExp; steps: [keyof typeof CAL_ICONS, ReactNode][]; notes: string[] }[] = [
  {
    id: 'gamechanger',
    name: 'GameChanger',
    badge: 'GC',
    color: '#1f8a4c',
    match: /gc\.com|gamechanger/i,
    steps: [
      ['phone', <>In the <strong>GameChanger</strong> app, open the team.</>],
      ['gear', <>Tap the <strong>gear</strong> icon.</>],
      ['calendar', <>Tap <strong>Schedule Sync</strong>, then <strong>Sync Schedule to Your Calendar</strong>.</>],
      ['link', <><strong>Copy</strong> the calendar link.</>],
    ],
    notes: [],
  },
  {
    id: 'teamsnap',
    name: 'TeamSnap',
    badge: 'TS',
    color: '#f26a21',
    match: /teamsnap/i,
    steps: [
      ['screen', <>Sign in at <strong>teamsnap.com</strong> in a web browser. The link is not offered in the phone app.</>],
      ['team', <>Open the team.</>],
      ['calendar', <>Open the <strong>Schedule</strong> tab, then <strong>Settings</strong>.</>],
      ['gear', <>Click <strong>Sync Calendar / Export</strong>.</>],
      ['link', <><strong>Copy</strong> the calendar link shown there.</>],
    ],
    notes: [],
  },
  {
    id: 'sportsengine',
    name: 'SportsEngine',
    badge: 'SE',
    color: '#0b5cab',
    match: /sportsengine|sportngin/i,
    steps: [
      ['screen', <>Open your team's page on the <strong>SportsEngine website</strong> in a web browser.</>],
      ['calendar', <>Go to its <strong>calendar</strong> or event list.</>],
      ['gear', <>Click the <strong>iCal</strong> icon, or <strong>Subscribe to iCal Feed</strong>.</>],
      ['link', <><strong>Copy</strong> the iCal feed link.</>],
    ],
    notes: ['The iCal option only appears once the calendar has events on it.', 'A change made in SportsEngine can take up to a day to reach its calendar link.'],
  },
  {
    id: 'google',
    name: 'Google Calendar',
    badge: 'G',
    color: '#4285f4',
    match: /google\.com/i,
    steps: [
      ['screen', <>Open <strong>calendar.google.com</strong> on a computer.</>],
      ['gear', <>Click the <strong>gear</strong> at the top right, then <strong>Settings</strong>.</>],
      ['calendar', <>Under <strong>Settings for my calendars</strong>, click the team's calendar.</>],
      ['team', <>Click <strong>Integrate calendar</strong>.</>],
      ['link', <><strong>Copy</strong> the <strong>Secret address in iCal format</strong>.</>],
    ],
    notes: ['Anyone with the secret address can read that calendar, so use one that holds only the team schedule.'],
  },
];

function CalendarCard({ team }: { team: Team }) {
  const app = useApp();
  const [url, setUrl] = useState(team.calendar_url);
  // Which app's steps are showing. A linked calendar's address usually says which app it came from.
  const [appId, setAppId] = useState<CalAppId>(() => CAL_APPS.find((x) => x.match.test(team.calendar_url))?.id ?? 'gamechanger');
  const calApp = CAL_APPS.find((x) => x.id === appId)!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const run = async (fn: () => Promise<{ count: number }>, done: (count: number) => string) => {
    setBusy(true);
    setNotice('');
    try {
      const r = await fn();
      await app.reload();
      setError('');
      setNotice(done(r.count));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const save = () => run(() => api.setCalendar(team.id, url.trim()), (n) => (url.trim() ? `Linked. Found ${n} events.` : 'Calendar unlinked.'));

  return (
    <div className="card" data-tour="calendar">
      <div className="card-head">
        <h2>Schedule from your team app</h2>
        {team.calendar_url && <span className="muted small">Last synced {fmtSynced(team.calendar_synced_at)}</span>}
      </div>
      <p className="muted small">Link the team's calendar to show its games and practices on your dashboard. Choose the app your team uses:</p>
      <div className="cal-apps" role="group" aria-label="The app your team uses">
        {CAL_APPS.map((x) => (
          <button key={x.id} type="button" className={`cal-app ${x.id === appId ? 'on' : ''}`} aria-pressed={x.id === appId} onClick={() => setAppId(x.id)}>
            <span className="cal-app-badge" style={{ background: x.color }} aria-hidden="true">
              {x.badge}
            </span>
            {x.name}
          </button>
        ))}
      </div>
      <ol className="cal-steps" aria-label={`Steps for ${calApp.name}`}>
        {calApp.steps.map(([icon, text], i) => (
          <li key={i}>
            <CalIcon d={CAL_ICONS[icon]} />
            <span>{text}</span>
          </li>
        ))}
        <li>
          <CalIcon d={CAL_ICONS.paste} />
          <span>
            <strong>Paste</strong> it in the box below and save it.
          </span>
        </li>
      </ol>
      <ul className="cal-notes muted small">
        {calApp.notes.map((n) => (
          <li key={n}>
            <CalIcon d={CAL_ICONS.info} />
            {n}
          </li>
        ))}
        <li>
          <CalIcon d={CAL_ICONS.lock} />
          The schedule is read-only here. Changes still happen in {calApp.name}.
        </li>
      </ul>
      {error && <p className="error">{error}</p>}
      <Done text={notice} clear={() => setNotice('')} />
      <form
        className="add-row"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <input className="input grow" aria-label="Calendar link" placeholder="webcal://..." value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="btn primary" type="submit" disabled={busy || url.trim() === team.calendar_url}>
          {busy ? 'Working…' : url.trim() ? 'Save and sync' : 'Unlink'}
        </button>
        {team.calendar_url && (
          <button className="btn" type="button" disabled={busy} onClick={() => run(() => api.syncCalendar(team.id), (n) => `Synced. Found ${n} events.`)}>
            Sync now
          </button>
        )}
      </form>
    </div>
  );
}

/** Adding a parent or family member to one player: someone new, or someone already on the team's list. */
function AddPlayerFamily({ team, player, data, onClose, act }: { team: Team; player: Player; data: TeamContacts | null; onClose: () => void; act: (work: () => Promise<TeamContacts>, done?: string) => Promise<boolean> }) {
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const name = [first.trim(), last.trim()].filter(Boolean).join(' ');
  const [email, setEmail] = useState('');
  const [kind, setKind] = useState<TeamContact['kind']>('parent');
  const [invite, setInvite] = useState(true);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState(0);
  const others = (data?.contacts ?? []).filter((c) => !c.player_ids.includes(player.id));
  // The team's coaches who are not on its list yet: one of them may be this player's parent.
  const coaches = (data?.coaches ?? []).filter((k) => !(data?.contacts ?? []).some((c) => c.email.toLowerCase() === k.email));
  const [coach, setCoach] = useState('');
  const sending = invite && !!data?.mail && !!email.trim();
  const run = async (work: () => Promise<TeamContacts>, done: string) => {
    setBusy(true);
    const ok = await act(work, done);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Modal title={`Add a parent or family member for ${player.name}`} onClose={onClose}>
      <form
        className="family-add roster-add-form"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => api.addTeamContact(team.id, { name, email, kind, player_ids: [player.id], invite: sending, note }), sending ? `${name || email} was added for ${player.name} and sent an invitation.` : `${name || email} was added for ${player.name}.`);
        }}
      >
        <Field label="First name">
          <input className="input" autoFocus autoComplete="off" value={first} maxLength={60} onChange={(e) => setFirst(e.target.value)} />
        </Field>
        <Field label="Last name">
          <input className="input" autoComplete="off" value={last} maxLength={60} onChange={(e) => setLast(e.target.value)} />
        </Field>
        <Field label="Email">
          <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="They are">
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value as TeamContact['kind'])}>
            {(Object.keys(KIND_WORDS) as TeamContact['kind'][]).map((k) => (
              <option key={k} value={k}>
                {KIND_WORDS[k]}
              </option>
            ))}
          </select>
        </Field>
        {data?.mail ? (
          <label className="check family-wide">
            <input type="checkbox" checked={invite} onChange={(e) => setInvite(e.target.checked)} /> Send them an invitation by email, saying you added them to {team.name}
          </label>
        ) : (
          <p className="muted small family-wide">Email is not set up on this site, so they are added without an invitation.</p>
        )}
        {data?.mail && invite && (
          <label className="family-wide family-note">
            <span className="field-label">Add a note to the invitation (optional)</span>
            <textarea className="input" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        )}
        <p className="muted small family-wide">A player can have as many people as they need.</p>
        <div className="modal-actions family-wide">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || (!name && !email.trim())}>
            {sending ? 'Add and invite' : 'Add'}
          </button>
        </div>
      </form>
      {(others.length > 0 || coaches.length > 0) && (
        <div className="roster-add-existing">
          <span className="field-label">Or link someone already on the team</span>
          <div className="add-row">
            <select
              className="input"
              aria-label="Someone already on the team"
              value={coach ? `k:${coach}` : pick || ''}
              onChange={(e) => {
                const v = e.target.value;
                setCoach(v.startsWith('k:') ? v.slice(2) : '');
                setPick(v.startsWith('k:') ? 0 : Number(v));
              }}
            >
              <option value="">Choose a person…</option>
              {coaches.length > 0 && (
                <optgroup label="Coaches">
                  {coaches.map((k) => (
                    <option key={k.email} value={`k:${k.email}`}>
                      {k.name} ({k.email})
                    </option>
                  ))}
                </optgroup>
              )}
              {others.length > 0 && (
                <optgroup label="Parents, family and friends">
                  {others.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name || c.email}
                      {c.name && c.email ? ` (${c.email})` : ''}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <button
              type="button"
              className="btn"
              disabled={busy || (!pick && !coach)}
              onClick={() => {
                // A coach goes on the list as the player's parent. They have an account already, so nothing is sent.
                const k = coaches.find((o) => o.email === coach);
                if (k) return void run(() => api.addTeamContact(team.id, { name: k.name, email: k.email, kind: 'parent', player_ids: [player.id], invite: false, note: '' }), `${k.name} is now linked to ${player.name} as a parent.`);
                const c = others.find((o) => o.id === pick);
                if (c) run(() => api.updateTeamContact(team.id, c.id, { name: c.name, email: c.email, kind: c.kind, player_ids: [...c.player_ids, player.id] }), `${c.name || c.email} is now linked to ${player.name}.`);
              }}
            >
              Link to {player.name}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
