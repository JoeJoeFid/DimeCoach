// An organization's settings: who can do what, and the plan it is on.
import { useState } from 'react';
import { api, type CommunityDetail } from '../api';
import { usePortalPreview } from './TeamFamily';
import { Field } from '../components/bits';
import { confirmDialog } from '../components/dialogs';
import { Pill } from '../components/cx';
import { fmtDateShort } from '../util';
import type { OrgPanelProps } from './OrgPanels';

/**
 * Who runs the organization. The owner and the admins can do everything in all of it. A role on one
 * program or one division reaches that part and what is beneath it. Coaches are looked after under People.
 */
export function OrgRolesCard({ c, org, act, run, meId }: Pick<OrgPanelProps, 'c' | 'org' | 'act'> & { /** Runs a change to the community itself, and loads it again. */ run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>; meId: number }) {
  const [adminId, setAdminId] = useState(0);
  const [userId, setUserId] = useState(0);
  const [kind, setKind] = useState(org.role_kinds[0]?.key ?? '');
  const [placeId, setPlaceId] = useState(0);
  const active = c.people.filter((p) => p.status === 'active');
  const owner = active.filter((p) => p.role === 'creator');
  const admins = active.filter((p) => p.role === 'admin');
  const members = active.filter((p) => p.role === 'member');
  const owns = c.role === 'creator';
  const closed = org.org.lapsed;
  const role = org.role_kinds.find((k) => k.key === kind);
  const seasonName = (id: number) => org.seasons.find((s) => s.id === id)?.name ?? '';
  // What a role can be on: a sport in a season for a program, a division for a division.
  const places =
    role?.scope === 'program'
      ? org.sports.map((s) => ({ id: s.id, name: `${s.name}, ${seasonName(s.season_id)}` }))
      : org.leagues.map((l) => ({ id: l.id, name: `${l.name} (${l.sport}, ${seasonName(l.season_id)})` }));
  const names = (list: CommunityDetail['people']) => list.map((p) => p.name).join(', ');

  const demote = async (p: CommunityDetail['people'][number]) => {
    if (await confirmDialog({ title: `Stop ${p.name} being an admin?`, body: `They stay in ${c.name} as a member, and keep any teams they coach.`, confirmLabel: 'Make a member', danger: true }))
      run(() => api.setMemberRole(c.id, p.id, 'member'), `${p.name} is a member now.`);
  };

  return (
    <div className="card">
      <h2>Roles</h2>
      <p className="muted small">A role applies to one part of your program tree and everything beneath it. The owner and admins reach all of it.</p>
      <div className="table-scroll">
        <table className="table org-roles">
          <thead>
            <tr>
              <th>Role</th>
              <th>Reach</th>
              <th>Can do</th>
              <th>People</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <strong>Owner</strong>
              </td>
              <td className="muted">Whole organization</td>
              <td>Everything, including removing admins and deleting the organization</td>
              <td>{names(owner)}</td>
            </tr>
            <tr>
              <td>
                <strong>Admin</strong>
              </td>
              <td className="muted">Whole organization</td>
              <td>Everything else, including adding other admins</td>
              <td>
                {admins.length === 0 && <span className="muted">Nobody yet</span>}
                {admins.map((p) => (
                  <span key={p.id} className="org-role-person">
                    {p.name}
                    {owns && !closed && p.id !== meId && (
                      <button type="button" className="link small" onClick={() => demote(p)}>
                        Remove
                      </button>
                    )}
                  </span>
                ))}
              </td>
            </tr>
            {org.role_kinds.map((k) => {
              const held = org.roles.filter((r) => r.role === k.key);
              return (
                <tr key={k.key}>
                  <td>
                    <strong>{k.label}</strong>
                  </td>
                  <td className="muted">{k.scope === 'program' ? 'One sport in one season' : 'One division'}</td>
                  <td>{k.scope === 'program' ? 'Its divisions, teams, schedule and messages' : 'Its teams, rosters, coaches, schedule and messages'}</td>
                  <td>
                    {held.length === 0 && <span className="muted">Nobody yet</span>}
                    {held.map((r) => (
                      <span key={r.id} className="org-role-person">
                        {r.name} <span className="muted">· {r.place}</span>
                        {!closed && (
                          <button type="button" className="link small" onClick={() => act(() => api.orgTakeRole(c.id, r.id), `${r.name} is no longer ${r.label.toLowerCase()} of ${r.place}.`)}>
                            Remove
                          </button>
                        )}
                      </span>
                    ))}
                  </td>
                </tr>
              );
            })}
            <tr>
              <td>
                <strong>Coaches</strong>
              </td>
              <td className="muted">Their teams</td>
              <td>Head coaches and assistants are added to teams under People</td>
              <td>{org.people.filter((p) => p.coach).length}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {!closed && (
        <div className="org-role-forms">
          <form
            className="org-role-form"
            onSubmit={async (e) => {
              e.preventDefault();
              const p = members.find((x) => x.id === adminId);
              if (p && (await run(() => api.setMemberRole(c.id, p.id, 'admin'), `${p.name} is an admin now, and can do everything in ${c.name}.`))) setAdminId(0);
            }}
          >
            <h3>Add an admin</h3>
            <Field label="Person">
              <select className="input" value={adminId} onChange={(e) => setAdminId(Number(e.target.value))} required>
                <option value="">Choose someone in {c.name}</option>
                {members.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <p className="muted small">Someone who is not in {c.name} yet is added under People first.</p>
            <button className="btn" disabled={!adminId}>
              Make an admin
            </button>
          </form>

          {org.role_kinds.length > 0 && (
            <form
              className="org-role-form"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await act(() => api.orgGiveRole(c.id, { user_id: userId, role: kind, scope_id: placeId }), 'The role was given.')) {
                  setUserId(0);
                  setPlaceId(0);
                }
              }}
            >
              <h3>Give a role on one part</h3>
              <Field label="Person">
                <select className="input" value={userId} onChange={(e) => setUserId(Number(e.target.value))} required>
                  <option value="">Choose someone in {c.name}</option>
                  {members.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Role">
                <select
                  className="input"
                  value={kind}
                  onChange={(e) => {
                    setKind(e.target.value);
                    setPlaceId(0);
                  }}
                >
                  {org.role_kinds.map((k) => (
                    <option key={k.key} value={k.key}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={role?.scope === 'program' ? 'Program' : 'Division'}>
                <select className="input" value={placeId} onChange={(e) => setPlaceId(Number(e.target.value))} required>
                  <option value="">{places.length ? 'Choose one' : 'There are none yet'}</option>
                  {places.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </Field>
              <button className="btn" disabled={!userId || !placeId}>
                Give the role
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

/** The plan the organization is on: its tier, its seats, and what its coaches may use. Changed by whoever runs Dime Coach, not here. */
export function OrgPlanCard({ org }: Pick<OrgPanelProps, 'org'>) {
  const o = org.org;
  return (
    <div className="card">
      <h2>Plan</h2>
      <p className="muted small">
        {o.tier ? (
          <>
            On the <strong>{o.tier.name}</strong> tier.
          </>
        ) : (
          'No tier is set, so nothing is held back.'
        )}{' '}
        {o.seats_used} of {o.seats} coach seats are in use. {o.expires ? `The plan runs until ${fmtDateShort(o.expires)}.` : 'The plan has no end date.'} A coach with a paid plan of their own keeps whatever that
        gives them as well.
      </p>
      <ul className="org-plan-list">
        {o.features.map((f) => (
          <li key={f.key}>
            <span>{f.label}</span>
            <Pill tone={f.on ? 'ok' : 'plain'}>{f.on ? 'Included' : 'Not on this tier'}</Pill>
          </li>
        ))}
      </ul>
      <p className="muted small">To change the tier or the number of seats, ask whoever set {`up your organization on Dime Coach`}.</p>
    </div>
  );
}

const LEVELS: ['messages' | 'view' | 'interactive', string, string][] = [
  ['messages', 'Messages only', 'Families get email. No login, nothing to learn.'],
  ['view', 'View', 'Families sign in to see their team, schedule, scores, and what was sent.'],
  ['interactive', 'Interactive', 'Everything in View, plus the team message board, homework, and what coaches share.'],
];
/** How much families can do, set for every team at once. A coach can still open or close a part for their own team afterwards. */
export function OrgPortalCard({ c, org, act }: Pick<OrgPanelProps, 'c' | 'org' | 'act'>) {
  const now = org.org.portal_level;
  const seeAsParent = usePortalPreview();
  const teams = [...org.teams].sort((a, b) => a.name.localeCompare(b.name));
  const [teamId, setTeamId] = useState(0);
  const seeing = teams.find((t) => t.id === teamId) ?? teams[0];
  const choose = async (level: 'messages' | 'view' | 'interactive', name: string) => {
    if (level === now) return;
    if (!(await confirmDialog({ title: `Set every team to "${name}"?`, body: `This changes what families can see on all ${org.teams.length} of your teams' pages, replacing what any coach has set for their own team.`, confirmLabel: 'Set every team' }))) return;
    act(() => api.orgSetPortal(c.id, level), `Every team is set to "${name}".`);
  };
  return (
    <div className="card">
      <h2>Parent portal</h2>
      <p className="muted small">Choose how much families can do. It sets every team at once, and new teams start there. A coach can still open or close a part for their own team afterwards.</p>
      <div className="org-levels" role="radiogroup" aria-label="Parent portal level">
        {LEVELS.map(([level, name, about]) => (
          <button key={level} type="button" role="radio" aria-checked={now === level} className={now === level ? 'on' : ''} disabled={org.org.lapsed} onClick={() => choose(level, name)}>
            <strong>{name}</strong>
            <span className="muted small">{about}</span>
          </button>
        ))}
      </div>
      {!now && <p className="muted small">No level is set: each team is as its coach left it.</p>}
      {seeing && (
        <div className="org-preview">
          <label className="field-label" htmlFor="org-preview-team">
            See a team’s page as a parent does
          </label>
          <div className="org-preview-row">
            <select id="org-preview-team" className="input" value={seeing.id} onChange={(e) => setTeamId(Number(e.target.value))}>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <button type="button" className="btn" onClick={() => seeAsParent(seeing.id)}>
              Preview portal
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Whether Programs shows how far each season has got. Off suits an organization that adds its games as it goes. */
export function OrgProgressCard({ c, org, act }: Pick<OrgPanelProps, 'c' | 'org' | 'act'>) {
  return (
    <div className="card">
      <h2>Season progress</h2>
      <label className="check">
        <input type="checkbox" checked={org.org.season_progress} disabled={org.org.lapsed} onChange={(e) => act(() => api.orgSetProgress(c.id, e.target.checked), e.target.checked ? 'Programs now shows how far each season has got.' : 'Programs no longer shows how far each season has got.')} />
        <span>Show how far each season, sport and division has got</span>
      </label>
      <p className="muted small">A bar under Programs, filled by the games played out of the games on the schedule. Turn it off if you add games as you go, since the bar would then always look nearly done.</p>
    </div>
  );
}
