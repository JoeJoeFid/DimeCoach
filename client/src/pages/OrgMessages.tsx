// Writing to the families and coaches in part of an organization: who gets it, what it says, and
// a count to check before it is sent. Under it, what is waiting to go and what has gone.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type MessageAudience, type OrgGame, type OrgMessageList } from '../api';
import { PageHead, Pill } from '../components/cx';
import { confirmDialog } from '../components/dialogs';
import type { OrgPanelProps } from './OrgPanels';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** A message started somewhere else: from players ticked in People, from the unpaid families, from a game that moved. */
export interface MessagePrefill {
  audience: Partial<MessageAudience>;
  subject?: string;
  body?: string;
  /** Said above the message, so it is clear why it is already written. */
  note?: string;
}

/** The message to both teams of a game that was cancelled, postponed or moved, already written. */
export function gameChangeMessage(game: OrgGame, what: 'cancelled' | 'postponed' | 'moved', now: { date: string; start_time: string; venue: string }): MessagePrefill {
  const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const at = (t: string) => (t ? ` at ${new Date(`2000-01-01T${t}`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : '');
  const was = `${day(game.date)}${at(game.start_time)}`;
  const match = `${game.away} at ${game.home}`;
  const body =
    what === 'moved'
      ? `Hi [Guardian name],\n\nThe game ${match} has moved. It was on ${was}.\n\nIt is now on ${day(now.date)}${at(now.start_time)}${now.venue ? `, at ${now.venue}` : ''}.\n\nThank you,`
      : `Hi [Guardian name],\n\nThe game ${match} on ${was} has been ${what}. ${what === 'postponed' ? 'We will send the new date as soon as it is set.' : 'We are sorry for the short notice.'}\n\nThank you,`;
  return {
    audience: { roles: 'both', team_ids: [game.home_team_id, game.away_team_id] },
    subject: what === 'moved' ? `Game moved: ${match}` : `Game ${what}: ${match}`,
    body,
    note: `Written for both teams of ${match}. Change anything you like, then send.`,
  };
}

export function OrgMessages({ c, org, fail, say, scope, prefill, onUsed }: OrgPanelProps & { prefill?: MessagePrefill | null; /** The prefill was taken up: it should not be applied again. */ onUsed?: () => void }) {
  const seasons = org.seasons.filter((s) => !s.archived);
  const [seasonId, setSeasonId] = useState(() => (seasons.find((s) => s.id === scope?.seasonId) ?? seasons[0] ?? org.seasons[0])?.id ?? 0);
  const [roles, setRoles] = useState<MessageAudience['roles']>(prefill?.audience.roles ?? 'guardians');
  /** Everyone in the season, or the divisions ticked. */
  const [everyone, setEveryone] = useState(false);
  const [leagueIds, setLeagueIds] = useState<number[]>(() => (scope?.leagueId && !prefill ? [scope.leagueId] : []));
  /** With teams being chosen one by one, the teams ticked. */
  const [narrow, setNarrow] = useState(!!prefill?.audience.team_ids?.length);
  const [teamIds, setTeamIds] = useState<number[]>(prefill?.audience.team_ids ?? []);
  const [group, setGroup] = useState<MessageAudience['group']>(prefill?.audience.group ?? '');
  /** Players picked by hand elsewhere. While there are any, the tree is not used. */
  const [signupIds, setSignupIds] = useState<number[]>(prefill?.audience.signup_ids ?? []);
  const [subject, setSubject] = useState(prefill?.subject ?? '');
  const [body, setBody] = useState(prefill?.body ?? '');
  const [note, setNote] = useState(prefill?.note ?? '');
  const [email, setEmail] = useState(true);
  const [portal, setPortal] = useState(true);
  const [later, setLater] = useState(false);
  const [sendAt, setSendAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<OrgMessageList | null>(null);
  const [reach, setReach] = useState<{ count: number; guardians: number; coaches: number; no_email: number; unreached: number; text: string; mail: boolean; sample: { name: string } | null } | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (prefill) {
      // A message for the unpaid families, or the whole of what is being looked at, starts with the season chosen.
      if (!prefill.audience.team_ids?.length && !prefill.audience.signup_ids?.length) setEveryone(true);
      onUsed?.();
    }
    api.orgMessages(c.id).then(setList, fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id]);

  const leagues = useMemo(() => org.leagues.filter((l) => l.season_id === seasonId).sort((a, b) => a.sport.localeCompare(b.sport) || a.name.localeCompare(b.name, undefined, { numeric: true })), [org.leagues, seasonId]);
  const sports = [...new Set(leagues.map((l) => l.sport))];
  const teamsOf = (leagueId: number) => org.teams.filter((t) => t.league_id === leagueId).sort((a, b) => a.name.localeCompare(b.name));
  const audience: MessageAudience = useMemo(
    () => ({
      roles,
      group,
      season_id: !signupIds.length && !narrow && everyone ? seasonId : 0,
      sport_ids: [],
      league_ids: !signupIds.length && !narrow && !everyone ? leagueIds : [],
      team_ids: !signupIds.length && narrow ? teamIds : [],
      signup_ids: signupIds,
    }),
    [roles, group, everyone, seasonId, leagueIds, narrow, teamIds, signupIds],
  );
  // The count follows what is chosen, a moment after the last change.
  useEffect(() => {
    let live = true;
    const wait = window.setTimeout(() => api.orgMessageAudience(c.id, { audience, email, portal }).then((r) => live && setReach(r), fail), 200);
    return () => {
      live = false;
      window.clearTimeout(wait);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id, audience, email, portal]);

  const insert = (label: string) => {
    const el = area.current;
    const text = `[${label}]`;
    if (!el) return setBody(body + text);
    const from = el.selectionStart ?? body.length;
    const to = el.selectionEnd ?? body.length;
    setBody(body.slice(0, from) + text + body.slice(to));
    window.setTimeout(() => {
      el.focus();
      el.setSelectionRange(from + text.length, from + text.length);
    }, 0);
  };
  const start = (key: string) => {
    const t = list?.templates.find((x) => x.key === key);
    if (!t) return;
    setSubject(t.subject);
    setBody(`${t.body}\n${c.name}`);
    if (key === 'fee') setGroup('unpaid');
  };
  const send = async (b: { test?: boolean; send_at?: string }) => {
    setBusy(true);
    try {
      const r = await api.orgSendMessage(c.id, { subject, body, audience, email, portal, ...b });
      setList(r);
      if (b.test) say(r.test?.emailed ? 'A test was emailed to you, and is in your messages here.' : 'A test is in your messages here. No email service is set up, so none was emailed.');
      else {
        say(r.sent?.scheduled ? `It will go to ${plural(r.sent.count, 'person', 'people')} on ${when(r.sent.scheduled)}.` : `Sent to ${plural(r.sent?.count ?? 0, 'person', 'people')}.`);
        setSubject('');
        setBody('');
        setNote('');
        setLater(false);
        setSignupIds([]);
      }
    } catch (e) {
      fail(e);
    }
    setBusy(false);
  };
  const count = reach?.count ?? 0;
  const ready = count > 0 && subject.trim() !== '' && body.trim() !== '' && (email || portal);
  const toggle = (list: number[], id: number) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  return (
    <>
      <PageHead eyebrow="Messages" title="New message" tour="org-messages" about="Choose who, write once, and check the count before you send." />
      {note && (
        <div className="pl-imported" role="status">
          <span>{note}</span>
        </div>
      )}
      <div className="mg">
        <section className="card mg-card" aria-label="Who gets it">
          <h2>1. Who gets it</h2>
          <div className="seg mg-roles" role="group" aria-label="Who in the part chosen">
            {(['guardians', 'coaches', 'both'] as const).map((r) => (
              <button key={r} type="button" className={roles === r ? 'on' : ''} aria-pressed={roles === r} onClick={() => setRoles(r)}>
                {r === 'guardians' ? 'Guardians' : r === 'coaches' ? 'Coaches' : 'Both'}
              </button>
            ))}
          </div>
          {signupIds.length > 0 ? (
            <p className="mg-picked">
              The guardians of {plural(signupIds.length, 'chosen player')}.{' '}
              <button type="button" className="link small" onClick={() => setSignupIds([])}>
                Choose from the divisions instead
              </button>
            </p>
          ) : (
            <>
              {seasons.length > 1 && (
                <select className="input mg-season" aria-label="Season" value={seasonId} onChange={(e) => (setSeasonId(Number(e.target.value)), setLeagueIds([]), setTeamIds([]))}>
                  {seasons.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
              {!narrow && (
                <label className="check mg-all">
                  <input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} />
                  <span>Everyone in {org.seasons.find((s) => s.id === seasonId)?.name ?? 'this season'}</span>
                </label>
              )}
              {sports.map((sp) => (
                <div key={sp} className="mg-program">
                  {sports.length > 1 && <span className="mg-label">{sp}</span>}
                  {leagues
                    .filter((l) => l.sport === sp)
                    .map((l) => (
                      <div key={l.id}>
                        {!narrow ? (
                          <label className="check">
                            <input type="checkbox" checked={everyone || leagueIds.includes(l.id)} disabled={everyone} onChange={() => setLeagueIds(toggle(leagueIds, l.id))} />
                            <span>{l.name}</span>
                          </label>
                        ) : (
                          <>
                            <span className="mg-division">{l.name}</span>
                            {teamsOf(l.id).map((t) => (
                              <label key={t.id} className="check mg-team">
                                <input type="checkbox" checked={teamIds.includes(t.id)} onChange={() => setTeamIds(toggle(teamIds, t.id))} />
                                <span>{t.name}</span>
                              </label>
                            ))}
                          </>
                        )}
                      </div>
                    ))}
                </div>
              ))}
              {leagues.length === 0 && <p className="muted small">This season has no divisions yet.</p>}
              <button type="button" className="btn small mg-narrow" onClick={() => setNarrow(!narrow)}>
                {narrow ? 'Choose whole divisions' : 'Narrow to specific teams'}
              </button>
            </>
          )}
          <span className="mg-label">Groups</span>
          <div className="mg-chips">
            {(
              [
                ['unpaid', 'Unpaid families'],
                ['head_coaches', 'Head coaches'],
                ['volunteers', 'Offered to help'],
              ] as const
            ).map(([key, label]) => (
              <button key={key} type="button" className={`chip toggle ${group === key ? 'on' : ''}`} aria-pressed={group === key} onClick={() => setGroup(group === key ? '' : key)}>
                {label}
              </button>
            ))}
          </div>
          {group && <p className="muted small">Only the {group === 'unpaid' ? 'families marked unpaid' : group === 'head_coaches' ? 'head coaches' : 'families who offered to coach or help'} in what is chosen above.</p>}
        </section>

        <section className="card mg-card" aria-label="What it says">
          <h2>2. What it says</h2>
          <div className="mg-chips">
            <span className="muted small">Start from</span>
            {(list?.templates ?? []).map((t) => (
              <button key={t.key} type="button" className="chip" onClick={() => start(t.key)}>
                {t.label}
              </button>
            ))}
          </div>
          <label className="field">
            <span className="field-label">Subject</span>
            <input className="input" maxLength={150} value={subject} onChange={(e) => setSubject(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Message</span>
            <textarea ref={area} className="input" rows={11} maxLength={8000} value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
          <div className="mg-chips">
            <span className="muted small">Insert</span>
            {(list?.fields ?? []).map((f) => (
              <button key={f.key} type="button" className="chip" onClick={() => insert(f.label)}>
                {f.label}
              </button>
            ))}
          </div>
          <p className="muted small">Each word in [brackets] becomes that reader's own. A household with two players gets one message naming both.</p>
        </section>

        <section className="card mg-card" aria-label="Check and send">
          <h2>3. Check and send</h2>
          <div className="mg-count">
            <strong>{reach ? count : '…'}</strong>
            <span>{count === 0 ? 'Pick at least one group.' : `${[reach!.guardians ? plural(reach!.guardians, 'guardian household') : '', reach!.coaches ? plural(reach!.coaches, 'coach', 'coaches') : ''].filter(Boolean).join(' and ')}`}</span>
            {reach && count > 0 && <span className="muted small">{reach.text}</span>}
          </div>
          {reach && reach.no_email > 0 && <p className="muted small">{plural(reach.no_email, 'player')} in this {reach.no_email === 1 ? 'has' : 'have'} no guardian with an email address, and cannot be reached.</p>}
          {reach && reach.unreached > 0 && <p className="muted small">{plural(reach.unreached, 'person', 'people')} more {reach.mail ? 'would be reached by email' : 'have no account here, and cannot be reached until an email service is set up'}.</p>}
          <span className="mg-label">Deliver by</span>
          <label className="check">
            <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} />
            <span>Email</span>
          </label>
          {reach && !reach.mail && email && <p className="muted small">No email service is set up on this site, so nothing is emailed. It still goes to people in the app.</p>}
          <label className="check">
            <input type="checkbox" checked={portal} onChange={(e) => setPortal(e.target.checked)} />
            <span>In the app: the parent portal, and coaches' messages</span>
          </label>
          <p className="muted small">Replies to the email come to you.</p>
          <button type="button" className="btn primary mg-send" disabled={!ready || busy} onClick={() => send({})}>
            {count === 0 ? 'No one selected' : `Send to ${count} now`}
          </button>
          {later ? (
            <div className="mg-later">
              <input className="input" type="datetime-local" aria-label="When to send it" value={sendAt} onChange={(e) => setSendAt(e.target.value)} />
              <button type="button" className="btn" disabled={!ready || !sendAt || busy} onClick={() => send({ send_at: new Date(sendAt).toISOString() })}>
                Schedule
              </button>
            </div>
          ) : (
            <button type="button" className="btn mg-send" disabled={!ready} onClick={() => setLater(true)}>
              Schedule for later
            </button>
          )}
          <button type="button" className="link mg-test" disabled={!subject.trim() || !body.trim() || busy} onClick={() => send({ test: true })}>
            Send a test to myself
          </button>
        </section>
      </div>

      <section className="card mg-sent" aria-label="Sent and waiting">
        <h2>Recently sent</h2>
        {!list ? (
          <p className="muted">Loading…</p>
        ) : list.messages.length === 0 ? (
          <p className="muted">Nothing has been sent yet.</p>
        ) : (
          <ul>
            {list.messages.map((m) => (
              <li key={m.id}>
                <strong>{m.subject}</strong>
                <span className="muted">{m.to}</span>
                {m.status === 'scheduled' ? (
                  <span className="mg-sent-end">
                    <Pill tone="warn">Goes {when(m.send_at)}</Pill>
                    <button
                      type="button"
                      className="link small"
                      onClick={async () => {
                        if (await confirmDialog({ title: `Cancel "${m.subject}"?`, body: 'It has not been sent to anyone, and will not be.', confirmLabel: 'Cancel the message', danger: true })) api.orgCancelMessage(c.id, m.id).then(setList, fail);
                      }}
                    >
                      Cancel
                    </button>
                  </span>
                ) : (
                  <span className="muted mg-sent-end">
                    {plural(m.recipients, 'person', 'people')} · {m.in_app ? `read in the app by ${m.read} of ${m.in_app}` : 'email only'} · {when(m.sent_at)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
