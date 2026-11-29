// A program's sign-up form, for parents. Anyone with the link can open it, signed in or not.
// It asks what the organization chose to ask (server/orgForm.js).
// It shows nothing about anyone else: only the organization's name and the divisions to choose from.
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, GENDER_WORD, type PublicSignup, type PublicSignupSent } from '../api';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
const EMPTY: PublicSignupSent = { name: '', grade: '', league_id: 0, parent_name: '', parent_email: '', parent_phone: '', parent2_name: '', parent2_email: '', parent2_phone: '', notes: '', requests: '', school: '', uniform_size: '', volunteer: false, waiver: false, custom: {}, website: '' };
type TextKey = 'name' | 'grade' | 'parent_name' | 'parent_email' | 'parent_phone' | 'parent2_name' | 'parent2_email' | 'parent2_phone' | 'notes' | 'requests' | 'school' | 'uniform_size' | 'website';

export default function SignUpForm({ preview }: { /** The form as it would be, shown to whoever is setting it up: nothing is read from the link, and nothing is sent. */ preview?: PublicSignup } = {}) {
  const { code = '' } = useParams();
  const [form, setForm] = useState<PublicSignup | null>(preview ?? null);
  const [error, setError] = useState('');
  const [b, setB] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  /** The names of the players sent so far from this page. */
  const [sent, setSent] = useState<string[]>([]);
  const [done, setDone] = useState(false);
  /** Whether the last player sent went on a waitlist. */
  const [waitlisted, setWaitlisted] = useState(false);
  /** Whether the fields for a second parent are showing. */
  const [second, setSecond] = useState(false);
  useEffect(() => {
    if (preview) return setForm(preview);
    api
      .publicSignup(code)
      .then((f) => {
        setForm(f);
        document.title = `Sign up: ${f.org}`;
      })
      .catch((e) => setError((e as Error).message));
  }, [code, preview]);
  const set = (k: TextKey) => (e: { target: { value: string } }) => setB((old) => ({ ...old, [k]: e.target.value }));

  if (error)
    return (
      <div className="pub">
        <div className="pub-inner">
          <div className="card">
            <h1>Nothing here</h1>
            <p className="muted">{error}</p>
          </div>
        </div>
      </div>
    );
  if (!form) return <div className="pub muted">Loading…</div>;

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (preview) return setProblem('This is a preview. Nothing was sent.');
    setBusy(true);
    try {
      const r = await api.sendPublicSignup(code, second ? b : { ...b, parent2_name: '', parent2_email: '', parent2_phone: '' });
      setWaitlisted(r.waitlist);
      setSent((list) => [...list, b.name.trim()]);
      setDone(true);
      setProblem('');
    } catch (err) {
      setProblem((err as Error).message);
    }
    setBusy(false);
  };
  const q = form.form.questions;
  const asks = (k: string) => q[k] !== 'off';
  const must = (k: string) => q[k] === 'required';
  const opt = (k: string) => (must(k) ? '' : ' (optional)');
  const division = form.divisions.find((d) => d.id === b.league_id);
  return (
    <div className="pub" style={form.color ? ({ '--pub': form.color } as React.CSSProperties) : undefined}>
      <header className="pub-head">
        <div className="pub-inner">
          <span className="pub-crest" aria-hidden="true">
            {form.image ? <img src={form.image} alt="" /> : initials(form.org)}
          </span>
          <div>
            <h1>{form.org}</h1>
            <p>Sign up for {form.season}</p>
          </div>
        </div>
      </header>
      <div className="pub-inner su">
        {!form.open ? (
          <div className="card">
            <h2>Sign-ups are closed</h2>
            <p className="muted">
              {form.org} is not taking sign-ups for {form.season} right now. Get in touch with them if you think this is a mistake.
            </p>
          </div>
        ) : done ? (
          <div className="card">
            <h2>{waitlisted ? `${sent[sent.length - 1]} is on the waitlist` : `${sent[sent.length - 1]} is signed up`}</h2>
            <p className="muted">
              {waitlisted
                ? `That division is full for ${form.season}, so ${form.org} has put them on its waitlist and will be in touch if a place opens.`
                : `${form.org} has the details, and will be in touch about teams for ${form.season}.`}
            </p>
            {sent.length > 1 && <p className="muted small">Signed up from here so far: {sent.join(', ')}.</p>}
            <button
              type="button"
              className="btn"
              onClick={() => {
                // A brother or sister: the parent's details stay filled in.
                setB((old) => ({ ...old, name: '', grade: '', league_id: 0, notes: '', requests: '', school: '', uniform_size: '', custom: {} }));
                setDone(false);
              }}
            >
              Sign up another player
            </button>
          </div>
        ) : (
          <form className="card fields stack" onSubmit={send}>
            <h2>The player</h2>
            <label>
              <span className="field-label">Player's name</span>
              <input className="input" required maxLength={80} autoComplete="off" value={b.name} onChange={set('name')} />
            </label>
            {asks('grade') && (
              <label>
                <span className="field-label">Age or grade{opt('grade')}</span>
                <input className="input" required={must('grade')} maxLength={40} value={b.grade} onChange={set('grade')} placeholder="5th grade" />
              </label>
            )}
            {form.divisions.length > 0 && (
              <label>
                <span className="field-label">Division</span>
                <select className="input" value={b.league_id} onChange={(e) => setB((old) => ({ ...old, league_id: Number(e.target.value) }))}>
                  <option value={0}>Not sure</option>
                  {form.divisions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {[d.sport, d.name, GENDER_WORD[d.gender], d.age_group, d.full ? 'full, waitlist only' : ''].filter(Boolean).join(' · ')}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {division?.full && <p className="muted small">{division.name} is full. You can still sign up: the player goes on its waitlist, and {form.org} will be in touch if a place opens.</p>}
            {asks('school') && (
              <label>
                <span className="field-label">School{opt('school')}</span>
                <input className="input" required={must('school')} maxLength={80} value={b.school} onChange={set('school')} />
              </label>
            )}
            {asks('uniform_size') && (
              <label>
                <span className="field-label">Uniform size{opt('uniform_size')}</span>
                <select className="input" required={must('uniform_size')} value={b.uniform_size} onChange={set('uniform_size')}>
                  <option value="">Choose a size</option>
                  {form.sizes.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
            )}
            {asks('request') && (
              <label>
                <span className="field-label">A teammate or coach they would like to be with{opt('request')}</span>
                <input className="input" required={must('request')} maxLength={200} value={b.requests} onChange={set('requests')} />
              </label>
            )}
            {form.form.custom.map((cq) => (
              <label key={cq.id}>
                <span className="field-label">
                  {cq.label}
                  {cq.required ? '' : ' (optional)'}
                </span>
                {cq.kind === 'text' ? (
                  <input className="input" required={cq.required} maxLength={500} value={String(b.custom[cq.id] ?? '')} onChange={(e) => setB((old) => ({ ...old, custom: { ...old.custom, [cq.id]: e.target.value } }))} />
                ) : (
                  <select className="input" required={cq.required} value={String(b.custom[cq.id] ?? '')} onChange={(e) => setB((old) => ({ ...old, custom: { ...old.custom, [cq.id]: e.target.value } }))}>
                    <option value="">Choose</option>
                    {(cq.kind === 'yesno' ? ['yes', 'no'] : cq.choices).map((x) => (
                      <option key={x} value={x}>
                        {cq.kind === 'yesno' ? (x === 'yes' ? 'Yes' : 'No') : x}
                      </option>
                    ))}
                  </select>
                )}
              </label>
            ))}
            <h2>A parent or guardian</h2>
            <label>
              <span className="field-label">Your name</span>
              <input className="input" required maxLength={80} autoComplete="name" value={b.parent_name} onChange={set('parent_name')} />
            </label>
            <label>
              <span className="field-label">Email address</span>
              <input className="input" type="email" required maxLength={200} autoComplete="email" value={b.parent_email} onChange={set('parent_email')} />
            </label>
            {asks('phone') && (
              <label>
                <span className="field-label">Phone number{opt('phone')}</span>
                <input className="input" type="tel" required={must('phone')} maxLength={40} autoComplete="tel" value={b.parent_phone} onChange={set('parent_phone')} />
              </label>
            )}
            {asks('volunteer') && (
              <label className="check">
                <input type="checkbox" checked={b.volunteer} onChange={(e) => setB((old) => ({ ...old, volunteer: e.target.checked }))} />
                <span>I am willing to coach or help out</span>
              </label>
            )}
            {!asks('second_guardian') ? null : second ? (
              <>
                <div className="su-second">
                  <h2>A second parent or guardian</h2>
                  <button type="button" className="link small" onClick={() => setSecond(false)}>
                    Remove
                  </button>
                </div>
                <label>
                  <span className="field-label">Their name</span>
                  <input className="input" maxLength={80} value={b.parent2_name} onChange={set('parent2_name')} />
                </label>
                <label>
                  <span className="field-label">Email address (optional)</span>
                  <input className="input" type="email" maxLength={200} value={b.parent2_email} onChange={set('parent2_email')} />
                </label>
                <label>
                  <span className="field-label">Phone number (optional)</span>
                  <input className="input" type="tel" maxLength={40} value={b.parent2_phone} onChange={set('parent2_phone')} />
                </label>
              </>
            ) : (
              <button type="button" className="link su-add" onClick={() => setSecond(true)}>
                + Add a second parent or guardian
              </button>
            )}
            {asks('notes') && (
              <label>
                <span className="field-label">Anything the coach should know (optional)</span>
                <textarea className="input" rows={3} maxLength={1000} value={b.notes} onChange={set('notes')} />
              </label>
            )}
            {asks('waiver') && (
              <>
                <h2>Waiver and code of conduct</h2>
                <div className="su-waiver">{form.form.waiver_text}</div>
                <label className="check">
                  <input type="checkbox" required checked={b.waiver} onChange={(e) => setB((old) => ({ ...old, waiver: e.target.checked }))} />
                  <span>I have read this and agree, as the player's parent or guardian</span>
                </label>
              </>
            )}
            {/* Left empty by people, who never see it. */}
            <input className="su-trap" tabIndex={-1} autoComplete="off" aria-hidden="true" value={b.website} onChange={set('website')} />
            {problem && <p className="error">{problem}</p>}
            <p className="muted small">
              These details go to {form.org} and to the coach of the team the player is put on. Nobody else sees them.
            </p>
            <div className="modal-actions">
              <button className="btn primary" disabled={busy}>
                {busy ? 'Sending…' : 'Sign up'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
