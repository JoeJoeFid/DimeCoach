// For the system administrator: the tiers there are and what each includes, and choosing one as a
// coach's own plan. A tier is given to an organization under Communities and organizations.
import { useEffect, useState } from 'react';
import { api, type Subscription, type SystemUser, type Tier, type TierList } from '../api';
/** A day with its year, as a subscription's dates need: 'Nov 29, 2028'. */
const fullDay = (date: string) => (date ? new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '');
import { Field, Modal, MoreMenu } from './bits';
import { confirmDialog } from './dialogs';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The tiers, each with a tick for everything it includes. A tick saves as it is made. */
export function TiersCard() {
  const [list, setList] = useState<TierList | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<Tier | null>(null);
  const act = async (fn: () => Promise<TierList>) => {
    try {
      setList(await fn());
      setError('');
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };
  useEffect(() => {
    act(api.tiers);
  }, []);
  const remove = async (t: Tier) => {
    const on = [t.orgs ? plural(t.orgs, 'organization') : '', t.coaches ? plural(t.coaches, 'coach', 'coaches') : ''].filter(Boolean).join(' and ');
    const ok = await confirmDialog({
      title: `Remove the ${t.name} tier?`,
      body: on ? `${on} on it will have no tier chosen. An organization with none holds nothing back from its coaches, and a paid coach with none has everything.` : 'Nobody is on it.',
      confirmLabel: 'Remove',
      danger: true,
    });
    if (ok) act(() => api.deleteTier(t.id));
  };
  return (
    <div className="card">
      <h2>Tiers</h2>
      <p className="muted small">
        A tier says what coaches may use. Give one to an organization and every coach on one of its seats works under it. Choose one as a paid coach's plan under People. A paid coach with no plan
        chosen has everything, and someone with more than one tier has all of them together. Where an organization's tier includes saved video, stat import or the shot chart, its teams have it
        whatever the team's own switch says.
      </p>
      {error && <p className="error">{error}</p>}
      {list === null ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          {list.tiers.length === 0 ? (
            <p className="muted">There are no tiers yet. Until an organization is given one, nothing is held back from its coaches.</p>
          ) : (
            <div className="table-scroll">
              <table className="table tier-table">
                <thead>
                  <tr>
                    <th>Tier</th>
                    {list.features.map((f) => (
                      <th key={f.key} title={f.about}>
                        {f.label}
                      </th>
                    ))}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.tiers.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <strong>{t.name}</strong>
                        <div className="muted small">{[t.orgs ? plural(t.orgs, 'organization') : '', t.coaches ? plural(t.coaches, 'coach', 'coaches') : ''].filter(Boolean).join(', ') || 'Not in use'}</div>
                      </td>
                      {list.features.map((f) => (
                        <td key={f.key}>
                          <input
                            type="checkbox"
                            aria-label={`${f.label} in ${t.name}`}
                            checked={t.features[f.key]}
                            onChange={(e) => act(() => api.updateTier(t.id, { features: { ...t.features, [f.key]: e.target.checked } }))}
                          />
                        </td>
                      ))}
                      <td className="num">
                        <MoreMenu
                          label={`Options for ${t.name}`}
                          items={[
                            { label: 'Rename', onSelect: () => setRenaming(t) },
                            { label: 'Remove', danger: true, onSelect: () => remove(t) },
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <form
            className="tier-add"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await act(() => api.addTier({ name, features: {} }))) setName('');
            }}
          >
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name of a new tier" aria-label="Name of a new tier" maxLength={60} required />
            <button className="btn">Add tier</button>
          </form>
        </>
      )}
      {renaming && <RenameModal tier={renaming} onClose={() => setRenaming(null)} save={async (n) => (await act(() => api.updateTier(renaming.id, { name: n }))) && setRenaming(null)} />}
    </div>
  );
}

function RenameModal({ tier, onClose, save }: { tier: Tier; onClose: () => void; save: (name: string) => void }) {
  const [name, setName] = useState(tier.name);
  return (
    <Modal title={`Rename ${tier.name}`} onClose={onClose}>
      <form
        className="fields stack"
        onSubmit={(e) => {
          e.preventDefault();
          save(name);
        }}
      >
        <Field label="Name">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required autoFocus />
        </Field>
        <div className="modal-actions">
          <button className="btn primary">Save</button>
        </div>
      </form>
    </Modal>
  );
}

const KIND_WORD: Record<Subscription['history'][number]['kind'], string> = { started: 'Started', renewed: 'Renewed', plan: 'Plan changed', ended: 'Ended', payment: 'Payment' };
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

/** Everything that has happened to a subscription, newest first. */
export function SubscriptionHistory({ history }: { history: Subscription['history'] }) {
  if (!history.length) return <p className="muted small">Nothing has happened yet.</p>;
  return (
    <ul className="sub-history">
      {history.map((h) => (
        <li key={h.id}>
          <span className="muted small">{day(h.at)}</span>
          <span>
            <strong>
              {KIND_WORD[h.kind]}
              {h.kind === 'payment' && `: ${money(h.amount_cents)}`}
              {h.kind === 'plan' && `: ${h.plan}`}
            </strong>
            <span className="muted small">
              {[h.kind === 'started' || h.kind === 'renewed' ? `runs until ${fullDay(h.ends_on)}` : '', (h.kind === 'started' || h.kind === 'renewed' || h.kind === 'payment') && h.plan ? `${h.plan} plan` : '', h.note, h.by ? `by ${h.by}` : ''].filter(Boolean).join(' · ')}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A person's own subscription, on their account page. */
export function MySubscription() {
  const [sub, setSub] = useState<Subscription | null>(null);
  useEffect(() => {
    api.mySubscription().then(setSub, () => setSub(null));
  }, []);
  if (!sub) return <p className="muted small">Loading…</p>;
  return (
    <>
      <p>
        {sub.paid ? (
          <>
            <strong>Paid</strong>
            {sub.plan ? `, on the ${sub.plan.name} plan` : ''}, from {fullDay(sub.since)} until <strong>{fullDay(sub.until)}</strong>.
          </>
        ) : sub.until ? (
          `Not paid. The last subscription ended on ${fullDay(sub.until)}.`
        ) : (
          'This account has no subscription of its own.'
        )}
      </p>
      {sub.history.length > 0 && <SubscriptionHistory history={sub.history} />}
      <p className="muted small">Nothing is charged through Dime Coach yet. Ask whoever runs Dime Coach about changing this.</p>
    </>
  );
}

/** Whether one coach is paid, until when, and their plan, with a payment taken by hand and the history of it all. */
export function CoachPlanModal({ person, onClose, onSaved }: { person: SystemUser; onClose: () => void; onSaved: (said: string) => void }) {
  const [tiers, setTiers] = useState<Tier[] | null>(null);
  const [sub, setSub] = useState<Subscription | null>(null);
  const [paid, setPaid] = useState(person.paid);
  const [until, setUntil] = useState(person.paid_until);
  const [planId, setPlanId] = useState<number | null>(person.plan?.id ?? null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  useEffect(() => {
    api.tiers().then(
      (l) => setTiers(l.tiers),
      () => setTiers([]),
    );
    api.userSubscription(person.id).then(setSub, () => setSub(null));
  }, [person.id]);
  return (
    <Modal title={`Subscription for ${person.name}`} onClose={onClose} wide>
      <form
        className="fields stack"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api.setUserSubscription(person.id, { paid, paid_until: paid ? until : undefined, plan_id: paid ? planId : null, amount_cents: paid && amount ? Math.round(Number(amount) * 100) : 0, note });
            onSaved(paid ? `${person.name} is paid${until ? ` until ${fullDay(until)}` : ''}.` : `${person.name} is not marked as paid.`);
          } catch (err) {
            setProblem((err as Error).message);
          }
        }}
      >
        {problem && <p className="error">{problem}</p>}
        <label className="check">
          <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
          <span>Paid</span>
        </label>
        <p className="muted small">
          {person.follower
            ? 'This account follows teams. Marking it as paid lets it start coaching a team of its own.'
            : 'A paid coach has Dime Coach in their own right. One who is not paid has what the organizations they coach for include.'}
        </p>
        {paid && (
          <>
            <div className="sub-pair">
              <Field label="Paid until">
                <input className="input" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
              </Field>
              <Field label="Plan">
                <select className="input" value={planId ?? ''} onChange={(e) => setPlanId(e.target.value ? Number(e.target.value) : null)}>
                  <option value="">Everything (no plan chosen)</option>
                  {(tiers || []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <p className="muted small">Left empty, "Paid until" is two years from today. After that day the account stops being paid.</p>
            <div className="sub-pair">
              <Field label="Payment taken now (optional)">
                <input className="input" type="number" min={0} step="0.01" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </Field>
              <Field label="Note (optional)">
                <input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Paid by check" />
              </Field>
            </div>
          </>
        )}
        {!paid && person.paid && (
          <Field label="Note (optional)">
            <input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        )}
        <div className="modal-actions">
          <button className="btn primary">Save</button>
        </div>
      </form>
      <h3 className="sub-h">History</h3>
      {sub ? <SubscriptionHistory history={sub.history} /> : <p className="muted small">Loading…</p>}
    </Modal>
  );
}
