// Registration: every registration there is, one to a row, with how many have signed up and its link;
// a new one, made by choosing a program and what its form asks; and one opened, with its link and QR
// code, whether sign-ups are open, what the form asks, how full each division is, and what families owe.
import { useEffect, useMemo, useState } from 'react';
import { api, type FormQuestionState, type OrgSignups, type RegistrationForm } from '../api';
import { Field, Modal, MoreMenu } from '../components/bits';
import { confirmDialog } from '../components/dialogs';
import { PageHead, Pill } from '../components/cx';
import SportIcon from '../components/SportIcon';
import SignUpForm from './SignUpForm';
import { fmtDateShort } from '../util';
import { qrSvg } from '../qr';
import { CopyButton, useReportScope, type OrgPanelProps } from './OrgPanels';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const STATE_WORD: Record<FormQuestionState, string> = { off: 'Off', optional: 'Optional', required: 'Required' };
const KIND_WORD = { text: 'A typed answer', yesno: 'Yes or no', choice: 'One of a list' } as const;

/** Saves a picture made here as a file. */
function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

type Program = OrgPanelProps['org']['sports'][number];
const linkOf = (p: Program) => `${window.location.origin}/signup/${p.registration.code}`;

/** What a sign-up form asks: the questions there are, each turned on or off, the organization's own, and the words of the waiver. */
function FormQuestions({ org, form, onChange, manage }: { org: OrgPanelProps['org']; form: RegistrationForm; onChange: (f: RegistrationForm) => void; manage: boolean }) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <ul className="rg-questions">
        {org.form_questions.map((q) => (
          <li key={q.key}>
            <span>
              <strong>{q.label}</strong>
              <span className="muted small">{q.about}</span>
            </span>
            <select className="input" aria-label={q.label} disabled={!manage} value={form.questions[q.key]} onChange={(e) => onChange({ ...form, questions: { ...form.questions, [q.key]: e.target.value as FormQuestionState } })}>
              {q.states.map((s) => (
                <option key={s} value={s}>
                  {q.key === 'waiver' && s === 'required' ? 'On' : STATE_WORD[s]}
                </option>
              ))}
            </select>
          </li>
        ))}
        {form.custom.map((q) => (
          <li key={q.id}>
            <span>
              <strong>{q.label}</strong>
              <span className="muted small">
                Your own question · {KIND_WORD[q.kind]}
                {q.kind === 'choice' && `: ${q.choices.join(', ')}`}
              </span>
            </span>
            <span className="rg-custom-end">
              <span className="muted small">{q.required ? 'Required' : 'Optional'}</span>
              {manage && (
                <button type="button" className="link small" onClick={() => onChange({ ...form, custom: form.custom.filter((x) => x.id !== q.id) })}>
                  Remove
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {form.questions.waiver !== 'off' && (
        <Field label="The words families agree to">
          <textarea className="input" rows={4} maxLength={4000} disabled={!manage} value={form.waiver_text} onChange={(e) => onChange({ ...form, waiver_text: e.target.value })} placeholder="Your waiver and code of conduct. The guardian ticks a box under it to agree." />
        </Field>
      )}
      {manage && (
        <button type="button" className="btn" disabled={form.custom.length >= 8} onClick={() => setAdding(true)}>
          + Add your own question
        </button>
      )}
      {adding && <QuestionModal onClose={() => setAdding(false)} add={(q) => (onChange({ ...form, custom: [...form.custom, { ...q, id: `q${Date.now().toString(36)}` }] }), setAdding(false))} />}
    </>
  );
}

/** A registration's QR code, to print or show, and to save as a picture. */
function QrModal({ title, link, onClose }: { title: string; link: string; onClose: () => void }) {
  return (
    <Modal title={`QR code for ${title}`} onClose={onClose}>
      <div className="rg-qr" dangerouslySetInnerHTML={{ __html: qrSvg(link, 280) }} />
      <p className="muted small">Print it on a flyer or show it on a screen. A phone's camera opens the sign-up form from it.</p>
      <div className="modal-actions">
        <button type="button" className="btn primary" onClick={() => download(`${title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-signup-qr.svg`, qrSvg(link, 1024), 'image/svg+xml')}>
          Download QR code
        </button>
      </div>
    </Modal>
  );
}

/** A new registration: the season and program it is for, when it closes, and what its form asks. */
function NewRegistration({ c, org, onClose, create }: { c: OrgPanelProps['c']; org: OrgPanelProps['org']; onClose: () => void; create: (program: Program, b: { open: boolean; closes_on: string; form: RegistrationForm }) => Promise<unknown> }) {
  // Only programs that have none yet, in seasons still running.
  const free = org.sports.filter((p) => !p.registration.made && p.status !== 'archived' && !org.seasons.find((s) => s.id === p.season_id)?.archived);
  const seasons = org.seasons.filter((s) => free.some((p) => p.season_id === s.id));
  const [seasonId, setSeasonId] = useState(seasons[0]?.id ?? 0);
  const inSeason = free.filter((p) => p.season_id === seasonId);
  const [programId, setProgramId] = useState(0);
  const program = inSeason.find((p) => p.id === programId) ?? inSeason[0] ?? null;
  const [closes, setClosesOn] = useState('');
  const [open, setOpen] = useState(true);
  const [form, setForm] = useState<RegistrationForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  // The form starts as the program's own, which is the usual set of questions until someone changes it.
  const shown = form ?? program?.registration.form ?? null;
  if (!program || !shown)
    return (
      <Modal title="New registration" onClose={onClose}>
        <p>Every program already has a registration.</p>
        <p className="muted small">A registration belongs to a program in a season. Set up a new program under Programs, then come back here to make its registration.</p>
        <div className="modal-actions">
          <button type="button" className="btn primary" onClick={onClose}>
            OK
          </button>
        </div>
      </Modal>
    );
  return (
    <Modal title="New registration" onClose={onClose} wide>
      <form
        className="fields stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          await create(program, { open, closes_on: closes, form: shown });
          setBusy(false);
        }}
      >
        <div className="rg-new-top">
          <Field label="Season">
            <select className="input" value={seasonId} onChange={(e) => (setSeasonId(Number(e.target.value)), setProgramId(0), setForm(null))}>
              {seasons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Program">
            <select className="input" value={program.id} onChange={(e) => (setProgramId(Number(e.target.value)), setForm(null))}>
              {inSeason.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Last day to sign up (optional)">
            <input className="input" type="date" value={closes} onChange={(e) => setClosesOn(e.target.value)} />
          </Field>
        </div>
        <label className="check">
          <input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} />
          <span>Open sign-ups as soon as it is created</span>
        </label>
        <h3 className="sub-h">What to collect</h3>
        <p className="muted small">The player's name, their division, and one guardian's name and email address are always asked.</p>
        <FormQuestions org={org} form={shown} onChange={setForm} manage />
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn" onClick={() => setPreviewing(true)}>
            See preview
          </button>
          <button className="btn primary" disabled={busy}>
            Create registration
          </button>
        </div>
      </form>
      {/* The form as a family would see it, made from what is chosen here. Nothing is saved or sent by looking. */}
      {previewing && (
        <Modal title="Preview: what families will see" onClose={() => setPreviewing(false)} wide>
          <div className="rg-preview">
            <SignUpForm
              preview={{
                org: c.name,
                image: c.image || '',
                color: '',
                season: `${seasons.find((s) => s.id === program.season_id)?.name ?? ''} ${program.name}`.trim(),
                open: true,
                divisions: org.leagues.filter((l) => l.season_id === program.season_id && l.sport.toLowerCase() === program.name.toLowerCase()).map((l) => ({ id: l.id, name: l.name, sport: l.sport, age_group: l.age_group, gender: l.gender, full: false })),
                form: shown,
                sizes: org.uniform_sizes,
              }}
            />
          </div>
        </Modal>
      )}
    </Modal>
  );
}

export function OrgRegistration({ c, org, act, fail, scope, onScope, toPlayers, toMessage }: OrgPanelProps & { /** Goes to the players, for the whole program. */ toPlayers: () => void }) {
  const manage = org.can.leagues && !org.org.lapsed;
  const seasons = org.seasons;
  // The registration that is open to be managed, or none: the list of them all.
  const [openId, setOpenId] = useState(0);
  const program = org.sports.find((p) => p.id === openId && p.registration.made) ?? null;
  const season = seasons.find((s) => s.id === program?.season_id) ?? null;
  const seasonId = season?.id ?? 0;
  useReportScope(onScope, seasonId || (scope?.seasonId ?? 0), program?.id ?? scope?.sportId ?? 0, scope?.leagueId ?? 0);
  const [data, setData] = useState<OrgSignups | null>(null);
  useEffect(() => {
    setData(null);
    if (seasonId && org.can.leagues) api.orgSignups(c.id, seasonId).then(setData, fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id, seasonId]);
  /** The form as it is being changed, until it is saved. */
  const [draft, setDraft] = useState<RegistrationForm | null>(null);
  const [making, setMaking] = useState(false);
  const [qrFor, setQrFor] = useState<Program | null>(null);
  useEffect(() => setDraft(null), [program?.id]);
  const titleOf = (p: Program) => `${seasons.find((s) => s.id === p.season_id)?.name ?? ''} ${p.name}`.trim();
  const setReg = (p: Program, b: Parameters<typeof api.orgSetRegistration>[2], done?: string) => act(() => api.orgSetRegistration(c.id, p.id, b), done);
  const toggle = (p: Program) => setReg(p, { open: !p.registration.on }, p.registration.on ? `Sign-ups for ${titleOf(p)} are closed.` : `Sign-ups for ${titleOf(p)} are open. Share the link with families.`);

  const leagues = useMemo(() => (program ? org.leagues.filter((l) => l.season_id === program.season_id && l.sport.toLowerCase() === program.name.toLowerCase()).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })) : []), [org.leagues, program]);
  const mine = (data?.signups ?? []).filter((g) => leagues.some((l) => l.id === g.league_id));

  if (!program || !season) {
    // Every registration, the open ones first, then by season as seasons are listed, newest first.
    const order = new Map(seasons.map((s, i) => [s.id, i]));
    const list = org.sports
      .filter((p) => p.registration.made)
      .sort((x, y) => Number(y.registration.open) - Number(x.registration.open) || (order.get(x.season_id) ?? 0) - (order.get(y.season_id) ?? 0) || x.name.localeCompare(y.name));
    const newButton = manage && (
      <button type="button" className="btn primary" onClick={() => setMaking(true)}>
        + New registration
      </button>
    );
    return (
      <>
        <PageHead eyebrow="Registrations" title="Registrations" tour="org-registrations" about="The forms families fill in to sign a player up, one for each program.">
          {newButton}
        </PageHead>
        {list.length === 0 ? (
          <div className="empty">
            <h2>No registrations yet</h2>
            <p>Create one for a program to get a link families can sign up with.</p>
            {newButton}
          </div>
        ) : (
          <ul className="rg-index">
            {list.map((p) => {
              const r = p.registration;
              const past = seasons.find((s) => s.id === p.season_id)?.archived || p.status === 'archived';
              const link = linkOf(p);
              return (
                <li key={p.id} className={`card rg-row ${r.open ? '' : 'closed'}`}>
                  <button type="button" className="rg-row-main" onClick={() => setOpenId(p.id)} title="Manage this registration">
                    <SportIcon sport={p.name} size={30} colored />
                    <span>
                      <strong>{titleOf(p)}</strong>
                      <span className="muted small">{r.open ? (r.closes_on ? `Open until ${fmtDateShort(r.closes_on)}` : 'Open, with no last day') : past ? 'Archived' : r.on && r.closes_on ? `Closed after ${fmtDateShort(r.closes_on)}` : 'Closed'}</span>
                    </span>
                  </button>
                  <Pill tone={r.open ? 'ok' : 'plain'}>{r.open ? 'Open' : 'Closed'}</Pill>
                  <span className="rg-row-count">
                    <strong>{r.signups}</strong>
                    <span className="muted small">
                      signed up{r.waitlist > 0 ? ` · ${r.waitlist} waiting` : ''}
                    </span>
                  </span>
                  <span className="rg-row-link">
                    <a className="muted small" href={link} target="_blank" rel="noreferrer" title="Open the sign-up form">
                      {link.replace(/^https?:\/\//, '')}
                    </a>
                    <CopyButton text={link} label="Copy link" />
                  </span>
                  <span className="rg-row-acts">
                    <button type="button" className="btn" onClick={() => setOpenId(p.id)}>
                      Manage
                    </button>
                    <MoreMenu
                      label={`More for ${titleOf(p)}`}
                      items={[
                        { label: 'Preview form', onSelect: () => void window.open(link, '_blank', 'noopener') },
                        { label: 'QR code', onSelect: () => setQrFor(p) },
                        ...(manage && !past ? [{ label: r.on ? 'Close sign-ups' : 'Open sign-ups', onSelect: () => void toggle(p) }] : []),
                        ...(manage
                          ? [
                              {
                                label: 'Remove registration',
                                danger: true,
                                onSelect: async () => {
                                  if (await confirmDialog({ title: `Remove the registration for ${titleOf(p)}?`, body: 'Sign-ups close and it leaves this list. Everyone who has signed up stays under People, and the same link works again if you make it anew.', confirmLabel: 'Remove', danger: true }))
                                    setReg(p, { made: false }, `The registration for ${titleOf(p)} was removed.`);
                                },
                              },
                            ]
                          : []),
                      ]}
                    />
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {making && (
          <NewRegistration
            c={c}
            org={org}
            onClose={() => setMaking(false)}
            create={async (p, b) => {
              if (b.form.questions.waiver === 'required' && !b.form.waiver_text.trim()) return fail(new Error('Write the words families agree to before turning the waiver on.'));
              if (await setReg(p, { ...b, made: true }, b.open ? `The registration for ${titleOf(p)} is open. Share its link with families.` : `The registration for ${titleOf(p)} was created. Open it when you are ready.`)) setMaking(false);
            }}
          />
        )}
        {qrFor && <QrModal title={titleOf(qrFor)} link={linkOf(qrFor)} onClose={() => setQrFor(null)} />}
      </>
    );
  }

  const reg = program.registration;
  const form = draft ?? reg.form;
  const link = linkOf(program);
  const title = titleOf(program);
  const save = (b: { open?: boolean; closes_on?: string; form?: RegistrationForm }, done?: string) => setReg(program, b, done);
  const fees = { paid: mine.filter((g) => g.fee === 'paid').length, unpaid: mine.filter((g) => g.fee === 'unpaid').length, waived: mine.filter((g) => g.fee === 'waived').length };
  const why = reg.open ? '' : !reg.on ? '' : season.archived || program.status === 'archived' ? 'It is turned on, but the program is archived.' : reg.closes_on ? `It closed after ${fmtDateShort(reg.closes_on)}.` : '';

  return (
    <>
      <button type="button" className="back-link cx-back" onClick={() => setOpenId(0)}>
        ← All registrations
      </button>
      <PageHead eyebrow="Registrations" title={title} sub={`${reg.open ? `Open now${reg.closes_on ? `, closes after ${fmtDateShort(reg.closes_on)}` : ''}.` : `Closed. ${why || 'Families cannot sign up until it is opened.'}`}`}>
        <Pill tone={reg.open ? 'ok' : 'plain'}>{reg.open ? 'Open' : 'Closed'}</Pill>
        <a className="btn" href={link} target="_blank" rel="noreferrer">
          Preview form
        </a>
        {manage && (
          <button type="button" className={`btn ${reg.on ? '' : 'primary'}`} onClick={() => save({ open: !reg.on }, reg.on ? `Sign-ups for ${title} are closed.` : `Sign-ups for ${title} are open. Share the link with families.`)}>
            {reg.on ? 'Close sign-ups' : 'Open sign-ups'}
          </button>
        )}
      </PageHead>

      <section className="card rg-link">
        <div>
          <span className="muted small">Share this link with families</span>
          <strong>{link.replace(/^https?:\/\//, '')}</strong>
        </div>
        <span className="rg-link-acts">
          {manage && (
            <label className="rg-closes">
              <span className="muted small">Last day to sign up</span>
              <input className="input" type="date" value={reg.closes_on} onChange={(e) => save({ closes_on: e.target.value }, e.target.value ? `Sign-ups close after ${fmtDateShort(e.target.value)}.` : 'Sign-ups have no last day now.')} />
            </label>
          )}
          <CopyButton text={link} label="Copy link" />
          <button type="button" className="btn" onClick={() => setQrFor(program)}>
            QR code
          </button>
        </span>
      </section>
      {data?.season.open && data.season.code && (
        <div className="pl-imported" role="status">
          <span>An older link for all of {season.name} is still open and still takes sign-ups for every sport in it.</span>
          {manage && (
            <button type="button" className="btn small" onClick={() => api.orgOpenSignups(c.id, season.id, false).then(setData, fail)}>
              Close the old link
            </button>
          )}
        </div>
      )}

      <div className="rg-two">
        <section className="card cx-card">
          <h2>What the form asks</h2>
          <p className="muted small">Turn questions on or off. The player's name, their division, and one guardian's name and email address are always asked.</p>
          <FormQuestions org={org} form={form} onChange={setDraft} manage={manage} />
          {manage && draft && (
            <div className="rg-form-foot">
              <span className="rg-save">
                <button type="button" className="btn" onClick={() => setDraft(null)}>
                  Undo changes
                </button>
                <button type="button" className="btn primary" onClick={async () => (await save({ form: draft }, 'The form was saved.')) && setDraft(null)}>
                  Save the form
                </button>
              </span>
            </div>
          )}
        </section>

        <div className="rg-side">
          <section className="card cx-card">
            <div className="rg-head">
              <h2>Sign-ups so far</h2>
              <button type="button" className="link small" onClick={toPlayers}>
                See all {mine.length}
              </button>
            </div>
            {leagues.length === 0 && <p className="muted">This program has no divisions yet.</p>}
            {leagues.map((l) => {
              const here = mine.filter((g) => g.league_id === l.id);
              const taken = here.filter((g) => !g.waitlist).length;
              const waitlist = here.length - taken;
              const full = l.capacity > 0 && taken >= l.capacity;
              const label = l.capacity ? `${taken} of ${l.capacity}${full ? ', full' : ' spots'}${waitlist ? ` · ${waitlist} on the waitlist` : ''}` : plural(taken, 'player');
              return (
                <div key={l.id} className="rg-division">
                  <div>
                    <strong>{l.name}</strong>
                    <span className="muted small">{label}</span>
                  </div>
                  {l.capacity > 0 && (
                    <div className={`rg-bar ${full ? 'full' : ''}`} role="img" aria-label={label}>
                      <span style={{ width: `${Math.min(100, Math.round((taken / l.capacity) * 100))}%` }} />
                    </div>
                  )}
                </div>
              );
            })}
            <p className="muted small">A division with a number of spots sends sign-ups past that number to its waitlist. Set the spots from the division's menu under Programs.</p>
          </section>
          <section className="card cx-card">
            <h2>Fees, tracked by hand</h2>
            <p className="muted small">Nothing is paid through Dime Coach. Mark each player under People as you collect.</p>
            <div className="rg-fees">
              <div className="paid">
                <strong>{fees.paid}</strong>
                <span>Paid</span>
              </div>
              <div className="unpaid">
                <strong>{fees.unpaid}</strong>
                <span>Unpaid</span>
              </div>
              <div className="waived">
                <strong>{fees.waived}</strong>
                <span>Waived</span>
              </div>
            </div>
            {toMessage && fees.unpaid > 0 && (
              <button type="button" className="link small rg-unpaid" onClick={() => toMessage({ audience: { roles: 'guardians', group: 'unpaid', signup_ids: mine.filter((g) => g.fee === 'unpaid').map((g) => g.id) }, subject: 'A reminder about the registration fee', body: `Hi [Guardian name],\n\nOur records show the registration fee for [Player name] has not been paid yet. If you have already paid, thank you, and please ignore this.\n\nReply to this message if you have any questions or need help with the fee.\n\nThank you,\n${c.name}`, note: `For the families of the ${fees.unpaid} unpaid ${fees.unpaid === 1 ? 'player' : 'players'} in ${title}.` })}>
                Message the {fees.unpaid === 1 ? 'unpaid family' : `${fees.unpaid} unpaid families`}
              </button>
            )}
          </section>
        </div>
      </div>

      {qrFor && <QrModal title={titleOf(qrFor)} link={linkOf(qrFor)} onClose={() => setQrFor(null)} />}
    </>
  );
}

/** A question of the organization's own: its words, how it is answered, and whether it must be. */
function QuestionModal({ add, onClose }: { add: (q: Omit<RegistrationForm['custom'][number], 'id'>) => void; onClose: () => void }) {
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState<'text' | 'yesno' | 'choice'>('text');
  const [choices, setChoices] = useState('');
  const [required, setRequired] = useState(false);
  const list = [...new Set(choices.split('\n').map((x) => x.trim()).filter(Boolean))];
  return (
    <Modal title="Add your own question" onClose={onClose}>
      <form
        className="fields stack"
        onSubmit={(e) => {
          e.preventDefault();
          add({ label: label.trim(), kind, choices: kind === 'choice' ? list : [], required });
        }}
      >
        <Field label="The question">
          <input className="input" required autoFocus maxLength={120} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Has the player played before?" />
        </Field>
        <Field label="How it is answered">
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="text">{KIND_WORD.text}</option>
            <option value="yesno">{KIND_WORD.yesno}</option>
            <option value="choice">{KIND_WORD.choice}</option>
          </select>
        </Field>
        {kind === 'choice' && (
          <Field label="The answers to choose from, one to a line">
            <textarea className="input" rows={4} value={choices} onChange={(e) => setChoices(e.target.value)} />
          </Field>
        )}
        <label className="check">
          <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />
          <span>It must be answered</span>
        </label>
        <p className="muted small">Ask only what you need to run the program: what families type here is about their children.</p>
        <div className="modal-actions">
          <button className="btn primary" disabled={!label.trim() || (kind === 'choice' && list.length < 2)}>
            Add the question
          </button>
        </div>
      </form>
    </Modal>
  );
}
