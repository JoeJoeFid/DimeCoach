import { useEffect, useState } from 'react';
import { api, type InviteAsk } from '../api';

/**
 * Invitations someone on the team's page asked for, put to the team's coaches: yes puts the person
 * on the team's list and emails them the way in, no takes the request away. Nothing shows when
 * nothing is waiting.
 */
export default function InviteAsks({ teamId, teamName, onAnswered }: { teamId: number; teamName: string; /** Called after a yes or a no, so a list beside this can be read again. */ onAnswered?: () => void }) {
  const [asks, setAsks] = useState<InviteAsk[]>([]);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    setAsks([]);
    setSaid('');
    setError('');
    const load = () => api.inviteAsks(teamId).then((r) => setAsks(r.asks), () => {});
    load();
    // A new one arrives as a message: the list is read again when the messages change.
    window.addEventListener('dime:news', load);
    return () => window.removeEventListener('dime:news', load);
  }, [teamId]);
  const answer = async (a: InviteAsk, approve: boolean) => {
    setBusy(true);
    try {
      const r = await api.answerInviteAsk(teamId, a.id, approve);
      setAsks(r.asks);
      setSaid(r.said);
      setError('');
      onAnswered?.();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  if (asks.length === 0 && !said && !error) return null;
  return (
    <section className="card asks" aria-label="Invitations waiting for your approval">
      {asks.length > 0 && <h2>{asks.length === 1 ? 'An invitation needs your approval' : `${asks.length} invitations need your approval`}</h2>}
      {error && <p className="error">{error}</p>}
      {said && (
        <p className="notice" role="status">
          {said}
        </p>
      )}
      <ul className="asks-list">
        {asks.map((a) => (
          <li key={a.id}>
            <p>
              <strong>{a.name}</strong> <span className="muted">({a.email})</span> is being invited by {a.by} to join {teamName} as {a.as}. Do you approve?
            </p>
            <span className="asks-acts">
              <button type="button" className="btn primary" disabled={busy} onClick={() => answer(a, true)}>
                Approve
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => answer(a, false)}>
                Decline
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
