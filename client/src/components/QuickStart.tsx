// The team setup checklist: a panel down the right side for a team that has just been made, with
// what to do first and what to try after. It folds away to a tab on the right edge, and comes back
// from there. Something done on another page (a player added, a drill saved) ticks its line by
// itself. What is ticked, and whether the checklist shows at all, is kept with the account.
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, onWrite } from '../api';
import { useApp } from '../App';

type Key = 'calendar' | 'roster' | 'drills' | 'plan' | 'plays' | 'portal' | 'broadcast';
interface Item {
  key: Key;
  title: string;
  /** Under the title in the list. */
  line: string;
  /** In the box for the one picked. */
  about: string;
  go: string;
  to: string;
  icon: string;
  optional?: boolean;
  /** What having done it is called on the tab: "Roster started". */
  done: string;
  /** The change, as it is sent to the server, that counts as having done it. */
  when: (method: string, url: string) => boolean;
}
const SETUP: Item[] = [
  {
    key: 'calendar',
    title: 'Link your team calendar',
    line: 'Bring in your existing schedule.',
    about: 'Already have your season in GameChanger, TeamSnap, SportsEngine or a Google calendar? Link it, or upload a schedule file, and every practice and game shows up here.',
    go: 'Link a calendar',
    to: '/teams?tab=schedule',
    icon: 'M5 6h14v14H5ZM5 10h14M9 3.500V7M15 3.500V7M12 13v4M10 15h4',
    optional: true,
    done: 'Calendar linked',
    when: (m, u) => m !== 'DELETE' && /^\/teams\/\d+\/calendar(\/file\/import)?$/.test(u),
  },
  {
    key: 'roster',
    title: 'Build roster',
    line: 'Add your players.',
    about: 'Add each player by name, or upload a spreadsheet of them. Once they are on the roster they are ready for lineups, stats and notes.',
    go: 'Go to roster',
    to: '/teams',
    icon: 'M9 11.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7ZM2.500 20c.600-3.300 3.200-5 6.500-5s5.900 1.700 6.500 5M19 8v6M16 11h6',
    done: 'Roster started',
    when: (m, u) => m === 'POST' && /^\/teams\/\d+\/players(\/import)?$/.test(u),
  },
  {
    key: 'drills',
    title: 'Add drills',
    line: 'Write your go-to drills once.',
    about: 'A drill is one activity: a name, how long it takes and your coaching notes. Add your own, or change one of the examples, and they are ready to drop into every practice.',
    go: 'Go to drills',
    to: '/library',
    icon: 'M12 4 3 8.500l9 4.500 9-4.500ZM3 12.500l9 4.500 9-4.500M3 16.500l9 4.500 9-4.500',
    done: 'Drill saved',
    when: (m, u) => (m === 'POST' && u === '/drills') || (m === 'PUT' && /^\/drills\/\d+$/.test(u)),
  },
  {
    key: 'plan',
    title: 'Plan a practice or game',
    line: 'Put your first one on the schedule.',
    about: 'Start a practice and fill it from your drills, or add a game. Start times work themselves out as you add and reorder.',
    go: 'Plan one',
    to: '/practices?new=1',
    icon: 'M9 4h6v3H9zM9 5.500H6v15h12v-15h-3M9 12h6M9 16h4',
    done: 'Plan started',
    when: (m, u) => m === 'PUT' && /^\/plans\/\d+$/.test(u),
  },
];
const NEXT: Item[] = [
  {
    key: 'plays',
    title: 'Draw plays',
    line: 'Build a playbook, step by step.',
    about: 'Place your players, draw where each one goes and add the next step. Then press play and watch it run.',
    go: 'Open the playbook',
    to: '/playbook',
    icon: 'M5 5l4 4M9 5 5 9M19 15a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0ZM8 17c3-1 4-4 4-7s2-4 6-4M15.500 4 18 6l-2.500 2',
    done: 'Play started',
    when: (m, u) => (m === 'POST' && u === '/plays') || (m === 'PUT' && /^\/plays\/\d+$/.test(u)),
  },
  {
    key: 'portal',
    title: 'Configure your parent portal',
    line: 'Choose what parents can see and do.',
    about: 'On the Access & permissions tab, set what parents, family and friends find on the team’s page.',
    go: 'Set up the portal',
    to: '/teams?tab=access',
    icon: 'M4 5h16v14H4ZM4 9h16M8 13h4M8 16h7',
    done: 'Portal changed',
    when: (m, u) => m === 'PUT' && /^\/teams\/\d+\/family$/.test(u),
  },
  {
    key: 'broadcast',
    title: 'Broadcast a live game',
    line: 'Show a game to the people who cannot be there.',
    about: 'Open a game on the schedule, go to its Video tab and press “Broadcast from this device”. The people you choose can watch as it happens.',
    go: 'Go to the schedule',
    to: '/practices',
    icon: 'M4 8h11v9H4ZM15 11l5-2.500v8L15 14M7.500 11.500h.01',
    done: 'Broadcast started',
    when: (m, u) => m === 'POST' && u === '/streams',
  },
];
const ALL = [...SETUP, ...NEXT];

const Icon = ({ d, size = 20 }: { d: string; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

export default function QuickStart() {
  const { user, team, touring, refreshUser } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const teamKey = team ? String(team.id) : '';
  const saved = teamKey ? user.prefs.quick?.[teamKey] : undefined;
  const active = !user.prefs.quick_off && !!team && saved !== undefined;
  // What is ticked, kept here as well so a tick shows at once and two changes close together do not lose one.
  const [done, setDone] = useState<string[]>(saved ?? []);
  const doneRef = useRef(done);
  doneRef.current = done;
  useEffect(() => setDone(saved ?? []), [teamKey, (saved ?? []).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Key | null>(null);
  // The line ticked by something just done on another page: the tab says so, and leads back.
  const [just, setJust] = useState<Item | null>(null);

  const save = (list: string[]) => {
    if (!teamKey) return;
    setDone(list);
    doneRef.current = list;
    api
      .savePrefs({ quick: { [teamKey]: list } })
      .then(refreshUser)
      .catch(() => {});
  };
  const tick = (key: Key, on: boolean) => {
    const now = doneRef.current;
    if (now.includes(key) === on) return;
    save(on ? [...now, key] : now.filter((k) => k !== key));
  };

  // A calendar linked before the checklist was looked at counts.
  useEffect(() => {
    if (active && team && (team.calendar_url || team.file_events) && !doneRef.current.includes('calendar')) tick('calendar', true);
  }, [active, teamKey, team?.calendar_url, team?.file_events]); // eslint-disable-line react-hooks/exhaustive-deps

  // Something saved on another page ticks its line.
  const live = useRef({ active, open });
  live.current = { active, open };
  useEffect(
    () =>
      onWrite((method, url) => {
        if (!live.current.active) return;
        const item = ALL.find((i) => i.when(method, url));
        if (!item || doneRef.current.includes(item.key)) return;
        tick(item.key, true);
        if (!live.current.open) setJust(item);
      }),
    [teamKey], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // It opens by itself the first time the team's dashboard is seen, and when asked for from the account page.
  const asked = (location.state as { quick?: string } | null)?.quick === 'open';
  useEffect(() => {
    if (!active || touring || location.pathname !== '/') return;
    const seen = `dime.quick.seen.${teamKey}`;
    let first = false;
    try {
      first = sessionStorage.getItem(seen) !== '1' && localStorage.getItem(seen) !== '1';
      if (first) localStorage.setItem(seen, '1');
    } catch {
      // Not remembered: it only opens once more than it needed to.
    }
    if (first || asked) setOpen(true);
  }, [active, touring, location.pathname, teamKey, asked]);

  useEffect(() => {
    if (!open) return;
    setJust(null);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [open]);

  if (!active || touring) return null;
  const setupDone = SETUP.filter((i) => done.includes(i.key)).length;
  const current = ALL.find((i) => i.key === picked) ?? SETUP.find((i) => !done.includes(i.key)) ?? NEXT.find((i) => !done.includes(i.key)) ?? SETUP[0];
  const go = (item: Item) => {
    setOpen(false);
    navigate(item.to);
  };
  const back = () => {
    if (just && location.pathname !== '/') navigate('/');
    setPicked(null);
    setOpen(true);
  };
  const never = () => {
    setOpen(false);
    api
      .savePrefs({ quick_off: true })
      .then(refreshUser)
      .catch(() => {});
  };
  const row = (item: Item) => {
    const ticked = done.includes(item.key);
    return (
      <li key={item.key} className={`qs-row ${current.key === item.key ? 'on' : ''} ${ticked ? 'done' : ''}`}>
        <button type="button" className="qs-check" role="checkbox" aria-checked={ticked} aria-label={`${item.title}: ${ticked ? 'done' : 'not done'}`} onClick={() => tick(item.key, !ticked)}>
          {ticked && <Icon d="M6.500 12.500l3.500 3.500 7.500-8" size={16} />}
        </button>
        <button type="button" className="qs-pick" aria-current={current.key === item.key ? 'true' : undefined} onClick={() => setPicked(item.key)}>
          <span className="qs-ico">
            <Icon d={item.icon} />
          </span>
          <span className="qs-text">
            <strong>
              {item.title}
              {item.optional && <em>Optional</em>}
            </strong>
            <small>{item.line}</small>
          </span>
          <Icon d="M9.500 6l6 6-6 6" size={16} />
        </button>
      </li>
    );
  };
  return (
    <>
      {!open && (
        <button type="button" className={`qs-tab ${just ? 'just' : ''}`} onClick={back} aria-label={just ? `${just.done}. Back to team setup` : `Team setup, ${setupDone} of ${SETUP.length} done`}>
          {just ? (
            <>
              <Icon d="M6.500 12.500l3.500 3.500 7.500-8" size={16} />
              <span>{just.done} · Back to setup</span>
            </>
          ) : (
            <>
              <Icon d="M12 4 3 8.500l9 4.500 9-4.500ZM3 12.500l9 4.500 9-4.500" size={16} />
              <span>Team setup</span>
              <b>
                {setupDone}/{SETUP.length}
              </b>
            </>
          )}
        </button>
      )}
      {open && (
        <div className="qs-back" onClick={(e) => e.target === e.currentTarget && setOpen(false)}>
          <aside className="qs-panel" role="dialog" aria-modal="true" aria-label="Team setup">
            <header className="qs-head">
              <span className="qs-mark">
                <Icon d="M12 4 3 8.500l9 4.500 9-4.500ZM3 12.500l9 4.500 9-4.500M3 16.500l9 4.500 9-4.500" size={22} />
              </span>
              <div>
                <h2>Let’s set up your team</h2>
                <p>Get {team!.name} ready for the season.</p>
              </div>
              <button type="button" className="qs-x" onClick={() => setOpen(false)} aria-label="Close. The checklist stays on the right edge of the page" title="Close">
                <Icon d="M7 7l10 10M17 7 7 17" size={16} />
              </button>
            </header>
            <div className="qs-bar-row">
              <span className="qs-bar" role="progressbar" aria-valuemin={0} aria-valuemax={SETUP.length} aria-valuenow={setupDone}>
                <span style={{ width: `${(setupDone / SETUP.length) * 100}%` }} />
              </span>
              <span className="qs-count">
                {setupDone} of {SETUP.length} complete
              </span>
            </div>
            <ul className="qs-list">{SETUP.map(row)}</ul>
            <h3 className="qs-sub">Take things to the next level</h3>
            <ul className="qs-list">{NEXT.map(row)}</ul>
            <section className="qs-detail" aria-live="polite">
              <span className="qs-art">
                <Icon d={current.icon} size={44} />
              </span>
              <div>
                <h3>{current.title}</h3>
                <p>{current.about}</p>
                <div className="qs-acts">
                  <button type="button" className="qs-go" onClick={() => go(current)}>
                    {current.go} <Icon d="M5 12h14M13 6l6 6-6 6" size={16} />
                  </button>
                  <button type="button" className="qs-mark-done" onClick={() => tick(current.key, !done.includes(current.key))}>
                    {done.includes(current.key) ? 'Mark as not done' : 'Mark as complete'}
                  </button>
                </div>
              </div>
            </section>
            <footer className="qs-foot">
              <button type="button" onClick={never} title="Takes the checklist and its tab away. It can be brought back on your account page.">
                Do not show this again
              </button>
              <button type="button" onClick={() => (setOpen(false), navigate('/help'))}>
                Need help?
              </button>
            </footer>
          </aside>
        </div>
      )}
    </>
  );
}
