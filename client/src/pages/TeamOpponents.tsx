import { useEffect, useState } from 'react';
import { api, type Opponent } from '../api';
import type { Team } from '../types';
import { Field, Modal } from '../components/bits';
import { confirmDialog } from '../components/dialogs';
import { fmtDateShort } from '../util';

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const BLANK: Opponent = { id: null, name: '', home: '', notes: '', players: [], games: 0, last: '' };

/**
 * The names of a team's opponents, offered under the box where a game's opponent is typed.
 * The box asks for it with list="opponent-names".
 */
export function OpponentNames({ teamId }: { teamId: number }) {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    api.opponents(teamId).then((l) => setNames(l.map((o) => o.name)), () => {});
  }, [teamId]);
  return (
    <datalist id="opponent-names">
      {names.map((n) => (
        <option key={n} value={n} />
      ))}
    </datalist>
  );
}

/** One opponent, opened to be filled in: where they are from, notes, and their roster if it is wanted. */
function OpponentForm({ team, first, onClose, onSaved }: { team: Team; first: Opponent; onClose: () => void; onSaved: (list: Opponent[]) => void }) {
  const [o, setO] = useState<Opponent>(first);
  const [error, setError] = useState('');
  const isNew = !first.name;
  const setPlayer = (i: number, change: Partial<Opponent['players'][number]>) => setO({ ...o, players: o.players.map((p, n) => (n === i ? { ...p, ...change } : p)) });
  const save = async () => {
    try {
      onSaved(await api.saveOpponent(team.id, { ...o, was: first.name }));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const remove = async () => {
    const stays = first.games > 0;
    if (!(await confirmDialog({ title: stays ? `Clear what is written about ${first.name}?` : `Delete ${first.name}?`, body: stays ? `Where they are from, the notes and the roster are removed. ${first.name} stays in the list, since ${plural(first.games, 'game')} still ${first.games === 1 ? 'names' : 'name'} them.` : 'They are taken off your list of opponents.', confirmLabel: stays ? 'Clear' : 'Delete', danger: true }))) return;
    try {
      onSaved(await api.deleteOpponent(team.id, first.id!));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal title={isNew ? 'Add an opponent' : first.name} onClose={onClose}>
      {error && <p className="error">{error}</p>}
      <div className="fields stack">
        <Field label="Name">
          <input className="input" autoFocus={isNew} maxLength={120} placeholder="Hawks" value={o.name} onChange={(e) => setO({ ...o, name: e.target.value })} />
        </Field>
        {!isNew && first.games > 0 && o.name.trim() !== first.name && <p className="muted small">The new name is also written on the {plural(first.games, 'game')} against them.</p>}
        <Field label="Where they are from">
          <input className="input" maxLength={120} placeholder="Town, school or club" value={o.home} onChange={(e) => setO({ ...o, home: e.target.value })} />
        </Field>
        <Field label="Notes">
          <textarea className="input" rows={3} maxLength={4000} placeholder="What to know about them" value={o.notes} onChange={(e) => setO({ ...o, notes: e.target.value })} />
        </Field>
      </div>
      <div className="opp-roster">
        <div className="opp-roster-head">
          <strong>Roster {o.players.length > 0 && <span className="muted">({o.players.length})</span>}</strong>
          <span className="muted small">Optional</span>
        </div>
        {o.players.map((p, i) => (
          <div className="opp-player" key={i}>
            <input className="input opp-num" aria-label="Number" placeholder="#" maxLength={6} value={p.number} onChange={(e) => setPlayer(i, { number: e.target.value })} />
            <input className="input" aria-label="Name" placeholder="Name" maxLength={80} value={p.name} onChange={(e) => setPlayer(i, { name: e.target.value })} />
            <button type="button" className="btn ghost" aria-label={`Remove ${p.name || `player ${i + 1}`}`} title="Remove" onClick={() => setO({ ...o, players: o.players.filter((_, n) => n !== i) })}>
              ✕
            </button>
          </div>
        ))}
        <button type="button" className="btn small" onClick={() => setO({ ...o, players: [...o.players, { number: '', name: '' }] })}>
          + Add a player
        </button>
      </div>
      <div className="modal-foot">
        {first.id !== null && (
          <button type="button" className="btn danger" onClick={remove}>
            {first.games > 0 ? 'Clear details' : 'Delete'}
          </button>
        )}
        <span className="grow" />
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn primary" disabled={!o.name.trim()} onClick={save}>
          Save
        </button>
      </div>
    </Modal>
  );
}

/** The team's opponents. Any named on a game is here already; more can be added by hand. */
export default function OpponentsCard({ team, canEdit }: { team: Team; canEdit: boolean }) {
  const [list, setList] = useState<Opponent[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Opponent | null>(null);
  useEffect(() => {
    setList(null);
    api.opponents(team.id).then(setList, (e) => setError((e as Error).message));
  }, [team.id]);
  return (
    <div className="card">
      <div className="card-head">
        <h2>Opponents {list && <span className="muted">({list.length})</span>}</h2>
        {canEdit && (
          <button type="button" className="btn primary" onClick={() => setEditing(BLANK)}>
            + Add opponent
          </button>
        )}
      </div>
      <p className="muted small">Every opponent you name on a game is saved here. Open one to add where they are from, notes, or their roster.</p>
      {error && <p className="error">{error}</p>}
      {!list ? (
        !error && <p className="muted">Loading…</p>
      ) : list.length === 0 ? (
        <p className="muted">No opponents yet. Name one on a game, or add one here.</p>
      ) : (
        <ul className="opp-list">
          {list.map((o) => (
            <li key={o.name}>
              <button type="button" disabled={!canEdit} onClick={() => setEditing(o)}>
                <span className="opp-name">
                  <strong>{o.name}</strong>
                  {o.home && <span className="muted"> · {o.home}</span>}
                </span>
                <span className="muted small opp-facts">
                  {[o.games ? `${plural(o.games, 'game')}${o.last ? `, last ${fmtDateShort(o.last)}` : ''}` : 'No games yet', o.players.length ? `${plural(o.players.length, 'player')} on the roster` : '', o.notes ? 'Notes' : ''].filter(Boolean).join(' · ')}
                </span>
                {canEdit && (
                  <span className="opp-go" aria-hidden="true">
                    →
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <OpponentForm
          team={team}
          first={editing}
          onClose={() => setEditing(null)}
          onSaved={(l) => {
            setList(l);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
