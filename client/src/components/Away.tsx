// Days a player is away, whatever is on the schedule then: the part of the box beside a schedule
// where a guardian writes them down, and where a coach reads everyone's.
import { useState } from 'react';
import { api, type AwayTime } from '../api';
import { fmtDateShort, todayISO } from '../util';
import { Field, Modal } from './bits';

/** Whether a player is away on a day. */
export const awayOn = (away: AwayTime[], playerId: number, date: string) => away.some((a) => a.player_id === playerId && a.from <= date && date <= a.to);
/** "Dec 20" or "Dec 20 – Dec 27". */
export const awaySpan = (a: { from: string; to: string }) => (a.from === a.to ? fmtDateShort(a.from) : `${fmtDateShort(a.from)} – ${fmtDateShort(a.to)}`);

/**
 * "Unavailable" in the box beside a schedule: the days away still to come, and a button to add
 * some for one of `players`, the reader's own. A coach is shown everyone's (`everyone`), and has
 * the button only with a child of their own on the team.
 */
export function AwaySide({
  teamId,
  family,
  players,
  away,
  onChange,
  everyone,
}: {
  teamId: number;
  /** On the team's page for families, not a coach's schedule. */
  family?: boolean;
  /** The players the reader speaks for. */
  players: { id: number; name: string }[];
  away: AwayTime[];
  onChange: (a: AwayTime[]) => void;
  everyone?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [more, setMore] = useState(false);
  // The dates already marked are always shown where there is room. On a small screen they are behind a link.
  const [listed, setListed] = useState(false);
  // A long list shows its first few until asked for the rest.
  const shown = more ? away : away.slice(0, 5);
  // A player is named where there is more than one to tell apart.
  const named = everyone || players.length > 1;
  return (
    <section className="side-tile" aria-label="Unavailable">
      <h2>{everyone ? 'Who is out?' : 'Can’t make it?'}</h2>
      <p className="side-tile-text">
        {everyone
          ? away.length === 0
            ? 'Nobody is marked away. Families mark the days their player cannot come.'
            : 'The days families have marked their player unavailable.'
          : 'Mark the days you’re unavailable, like a trip or other conflicts.'}
      </p>
      {players.length > 0 && (
        <button type="button" className="btn primary side-tile-go" onClick={() => setAdding(true)}>
          <span aria-hidden="true">+</span> Add days away
        </button>
      )}
      {away.length > 0 && (
        <button type="button" className="link side-tile-link" aria-expanded={listed} onClick={() => setListed(!listed)}>
          {listed ? 'Hide marked dates' : `View marked dates (${away.length})`}
        </button>
      )}
      {away.length > 0 && (
        <ul className={`ps-away ${listed ? '' : 'folded'}`}>
          {shown.map((a) => (
            <li key={a.id}>
              <svg className="ps-away-x" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
              <span>
                <strong>{named ? `${a.player.split(' ')[0]} · ${awaySpan(a)}` : awaySpan(a)}</strong>
                {a.note && <span className="muted small">{a.note}</span>}
              </span>
              {a.mine && (
                <button type="button" className="link" aria-label={`Remove ${a.player} away ${awaySpan(a)}`} onClick={() => api.removeAway(teamId, !!family, a.id).then((r) => onChange(r.away), () => {})}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {away.length > 5 && (
        <button type="button" className={`link small ps-away-more ${listed ? '' : 'folded'}`} onClick={() => setMore(!more)}>
          {more ? 'Show fewer' : `Show all ${away.length}`}
        </button>
      )}
      {adding && <AddAway teamId={teamId} family={!!family} players={players} onClose={() => setAdding(false)} onChange={onChange} />}
    </section>
  );
}

function AddAway({ teamId, family, players, onClose, onChange }: { teamId: number; family: boolean; players: { id: number; name: string }[]; onClose: () => void; onChange: (a: AwayTime[]) => void }) {
  const today = todayISO();
  const [playerId, setPlayerId] = useState(players[0].id);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  return (
    <Modal title="Add days away" onClose={onClose}>
      <form
        className="fields stack"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            onChange((await api.addAway(teamId, family, { player_id: playerId, from, to: to || from, note })).away);
            onClose();
          } catch (err) {
            setProblem((err as Error).message);
          }
        }}
      >
        {problem && <p className="error">{problem}</p>}
        {players.length > 1 && (
          <Field label="Player">
            <select className="input" value={playerId} onChange={(e) => setPlayerId(Number(e.target.value))}>
              {players.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <div className="sub-pair">
          <Field label="First day">
            <input className="input" type="date" required min={today} value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="Last day (optional)">
            <input className="input" type="date" min={from || today} value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
        <Field label="Note (optional)">
          <input className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Family trip" />
        </Field>
        <p className="muted small">The coaches see this. Everything on the schedule in those days shows {players.length > 1 ? 'the player' : players[0].name.split(' ')[0]} as out unless you say otherwise.</p>
        <div className="modal-actions">
          <button className="btn primary">Add</button>
        </div>
      </form>
    </Modal>
  );
}
