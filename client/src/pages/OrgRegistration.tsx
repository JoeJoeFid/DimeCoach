// A program's registration: its link and QR code, whether sign-ups are open, what the form asks,
// how full each division is, and what families owe.
import { useEffect, useMemo, useState } from 'react';
import { api, type FormQuestionState, type OrgSignups, type RegistrationForm } from '../api';
import { Field, Modal } from '../components/bits';
import { Crumbs, PageHead, Pill, type Crumb } from '../components/cx';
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

export function OrgRegistration({ c, org, act, fail, scope, onScope, toPlayers, toMessage }: OrgPanelProps & { /** Goes to the players, for the whole program. */ toPlayers: () => void }) {
  const manage = org.can.leagues && !org.org.lapsed;
  const seasons = org.seasons;
  const [seasonId, setSeasonId] = useState(() => (seasons.find((s) => s.id === scope?.seasonId) ?? seasons.find((s) => !s.archived) ?? seasons[0])?.id ?? 0);
  const programs = org.sports.filter((s) => s.season_id === seasonId);
  const [sportId, setSportId] = useState(scope?.sportId ?? 0);
  const program = programs.find((p) => p.id === sportId) ?? programs[0] ?? null;
  const season = seasons.find((s) => s.id === seasonId) ?? null;
  useReportScope(onScope, seasonId, program?.id ?? 0, scope?.leagueId ?? 0);
  const [data, setData] = useState<OrgSignups | null>(null);
  useEffect(() => {
    setData(null);
    if (seasonId && org.can.leagues) api.orgSignups(c.id, seasonId).then(setData, fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id, seasonId]);
  /** The form as it is being changed, until it is saved. */
  const [draft, setDraft] = useState<RegistrationForm | null>(null);
  const [adding, setAdding] = useState(false);
  const [showQr, setShowQr] = useState(false);
  useEffect(() => setDraft(null), [program?.id]);

  const crumbs: Crumb[] = [
    { label: 'Season', value: season?.name ?? '', options: seasons.map((s) => ({ id: s.id, label: s.name, note: s.archived ? 'Archived' : undefined })), current: seasonId, onPick: (id) => (setSeasonId(id), setSportId(0)) },
    ...(programs.length ? [{ label: 'Program', value: program?.name ?? '', options: programs.map((p) => ({ id: p.id, label: p.name })), current: program?.id ?? 0, onPick: setSportId }] : []),
  ];
  const leagues = useMemo(() => (program ? org.leagues.filter((l) => l.season_id === program.season_id && l.sport.toLowerCase() === program.name.toLowerCase()).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })) : []), [org.leagues, program]);
  const mine = (data?.signups ?? []).filter((g) => leagues.some((l) => l.id === g.league_id));

  if (!program || !season)
    return (
      <>
        <PageHead eyebrow="Registration" title="Registration" sub="The form families fill in to sign a player up." />
        {seasons.length > 0 && <Crumbs items={crumbs} />}
        <div className="card">
          <p className="muted">Registration belongs to a program. Set one up under Programs first.</p>
        </div>
      </>
    );

  const reg = program.registration;
  const form = draft ?? reg.form;
  const link = `${window.location.origin}/signup/${reg.code}`;
  const title = `${season.name} ${program.name}`;
  const save = (b: { open?: boolean; closes_on?: string; form?: RegistrationForm }, done?: string) => act(() => api.orgSetRegistration(c.id, program.id, b), done);
  const setQuestion = (key: string, state: FormQuestionState) => setDraft({ ...form, questions: { ...form.questions, [key]: state } });
  const fees = { paid: mine.filter((g) => g.fee === 'paid').length, unpaid: mine.filter((g) => g.fee === 'unpaid').length, waived: mine.filter((g) => g.fee === 'waived').length };
  const why = reg.open ? '' : !reg.on ? '' : season.archived || program.status === 'archived' ? 'It is turned on, but the program is archived.' : reg.closes_on ? `It closed after ${fmtDateShort(reg.closes_on)}.` : '';

  return (
    <>
      <PageHead eyebrow="Registration" title="Registration" sub={`${title}. ${reg.open ? `Open now${reg.closes_on ? `, closes after ${fmtDateShort(reg.closes_on)}` : ''}.` : `Closed. ${why || 'Families cannot sign up until it is opened.'}`}`}>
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
      <Crumbs items={crumbs} />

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
          <button type="button" className="btn" onClick={() => setShowQr(true)}>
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
          <ul className="rg-questions">
            {org.form_questions.map((q) => (
              <li key={q.key}>
                <span>
                  <strong>{q.label}</strong>
                  <span className="muted small">{q.about}</span>
                </span>
                <select className="input" aria-label={q.label} disabled={!manage} value={form.questions[q.key]} onChange={(e) => setQuestion(q.key, e.target.value as FormQuestionState)}>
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
                    <button type="button" className="link small" onClick={() => setDraft({ ...form, custom: form.custom.filter((x) => x.id !== q.id) })}>
                      Remove
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {form.questions.waiver !== 'off' && (
            <Field label="The words families agree to">
              <textarea className="input" rows={4} maxLength={4000} disabled={!manage} value={form.waiver_text} onChange={(e) => setDraft({ ...form, waiver_text: e.target.value })} placeholder="Your waiver and code of conduct. The guardian ticks a box under it to agree." />
            </Field>
          )}
          {manage && (
            <div className="rg-form-foot">
              <button type="button" className="btn" disabled={form.custom.length >= 8} onClick={() => setAdding(true)}>
                + Add your own question
              </button>
              {draft && (
                <span className="rg-save">
                  <button type="button" className="btn" onClick={() => setDraft(null)}>
                    Undo changes
                  </button>
                  <button type="button" className="btn primary" onClick={async () => (await save({ form: draft }, 'The form was saved.')) && setDraft(null)}>
                    Save the form
                  </button>
                </span>
              )}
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

      {adding && <QuestionModal onClose={() => setAdding(false)} add={(q) => (setDraft({ ...form, custom: [...form.custom, { ...q, id: `q${Date.now().toString(36)}` }] }), setAdding(false))} />}
      {showQr && (
        <Modal title={`QR code for ${title}`} onClose={() => setShowQr(false)}>
          <div className="rg-qr" dangerouslySetInnerHTML={{ __html: qrSvg(link, 280) }} />
          <p className="muted small">Print it on a flyer or show it on a screen. A phone's camera opens the sign-up form from it.</p>
          <div className="modal-actions">
            <button type="button" className="btn primary" onClick={() => download(`${title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-signup-qr.svg`, qrSvg(link, 1024), 'image/svg+xml')}>
              Download QR code
            </button>
          </div>
        </Modal>
      )}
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
