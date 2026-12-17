// Who is online: kept in one place for the whole page, and shown as a small dot beside a name.
import { useEffect, useSyncExternalStore } from 'react';
import { api, onLive, type MyStatus, type ShownStatus } from './api';

interface State {
  /** What the person signed in chose for themselves. Null until it has been read. */
  mine: MyStatus | null;
  /** How each person they share something with shows, by id. Someone not in it has no dot. */
  people: Record<number, ShownStatus>;
}
const NOTHING: State = { mine: null, people: {} };
let state = NOTHING;
const heard = new Set<() => void>();
const set = (next: State) => {
  state = next;
  for (const fn of heard) fn();
};
const subscribe = (fn: () => void) => {
  heard.add(fn);
  return () => void heard.delete(fn);
};

/** Keeps the statuses up to date, and says when the person signed in is here. Drawn once, for as long as someone is signed in. */
export function PresenceKeeper() {
  useEffect(() => {
    let gone = false;
    const look = () => api.presence().then((p) => !gone && set(p), () => {});
    let told = 0;
    const did = () => {
      if (Date.now() - told < 60_000) return;
      told = Date.now();
      api.presenceHere().catch(() => {});
    };
    const back = () => document.visibilityState === 'visible' && did();
    back();
    look();
    const off = onLive<{ id?: number; status?: ShownStatus; mine?: MyStatus }>('presence', (d) => {
      if (d.mine) set({ ...state, mine: d.mine });
      // Only for people already known here: anyone else is picked up when the list is next read.
      if (d.id && d.status && d.id in state.people) set({ ...state, people: { ...state.people, [d.id]: d.status } });
    });
    const timer = window.setInterval(look, 60_000);
    window.addEventListener('pointerdown', did, { passive: true });
    window.addEventListener('keydown', did, { passive: true });
    document.addEventListener('visibilitychange', back);
    return () => {
      gone = true;
      off();
      window.clearInterval(timer);
      window.removeEventListener('pointerdown', did);
      window.removeEventListener('keydown', did);
      document.removeEventListener('visibilitychange', back);
      set(NOTHING);
    };
  }, []);
  return null;
}

export const useMyStatus = () => useSyncExternalStore(subscribe, () => state.mine);
export const useStatusOf = (id: number | null | undefined): ShownStatus | undefined => useSyncExternalStore(subscribe, () => (id ? state.people[id] : undefined));

export const STATUS_LABEL: Record<ShownStatus, string> = { online: 'Online', away: 'Away', dnd: 'Do not disturb', offline: 'Offline' };
const Dot = ({ status, label }: { status: ShownStatus; label: string }) => <span className={`st-dot ${status}`} role="img" aria-label={label} title={label} />;

/** The dot for one person. Nothing is drawn for someone whose status is not theirs to see. */
export function StatusDot({ id }: { id: number | null | undefined }) {
  const status = useStatusOf(id);
  return status ? <Dot status={status} label={STATUS_LABEL[status]} /> : null;
}

/** The dot for the person signed in, which tells them when they are invisible. */
export function MyDot({ id }: { id: number }) {
  const mine = useMyStatus();
  const shown = useStatusOf(id);
  if (!mine) return null;
  if (mine === 'invisible') return <Dot status="offline" label="Invisible" />;
  // Their own page is open, so they are never offline to themselves.
  const status = mine === 'online' ? (shown === 'away' ? 'away' : 'online') : mine;
  return <Dot status={status} label={STATUS_LABEL[status]} />;
}

const CHOICES: [MyStatus, ShownStatus, string, string][] = [
  ['online', 'online', 'Online', 'Shows away when you are inactive'],
  ['away', 'away', 'Away', 'Always shows away'],
  ['dnd', 'dnd', 'Do not disturb', 'No chat notifications'],
  ['invisible', 'offline', 'Invisible', 'You look offline, and can still chat'],
];
/** Choosing how to show to other people, in the list about their own account. */
export function StatusPicker() {
  const mine = useMyStatus();
  const choose = (status: MyStatus) => {
    const before = state.mine;
    set({ ...state, mine: status });
    api.setPresence(status).catch(() => set({ ...state, mine: before }));
  };
  return (
    <div className="st-pick" role="group" aria-label="Your status">
      {CHOICES.map(([key, dot, label, hint]) => (
        <button key={key} type="button" role="menuitemradio" aria-checked={mine === key} className={mine === key ? 'on' : ''} onClick={() => choose(key)}>
          <span className={`st-dot ${dot}`} aria-hidden="true" />
          <span className="st-pick-text">
            <strong>{label}</strong>
            <small>{hint}</small>
          </span>
          {mine === key && (
            <span className="st-tick" aria-hidden="true">
              ✓
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
