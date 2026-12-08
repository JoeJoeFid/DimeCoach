import { LinkedText } from '../components/Mentions';
import PageTitle from '../components/PageTitle';
import { useEffect, useMemo, useRef, useState, type FocusEvent, type HTMLAttributes, type MouseEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, type Audience, type GameStream, type TeamPost } from '../api';
import GameVideo from '../components/GameVideo';
import { Modal } from '../components/bits';
import { AudiencePick, DEFAULT_AUDIENCE, EditAnnouncement, audienceWords, confirmRemove } from './TeamFamily';
import { PicturePick, PostPictures, uploadPictures } from '../components/PostPictures';
import InviteAsks from '../components/InviteAsks';
import { useApp } from '../App';
import type { Plan, ScheduleEvent, Tag, Team } from '../types';
import PracticeTimeline from '../components/PracticeTimeline';
import { BroadcastHead, BroadcastQuiet, broadcastScene, NewsIcon, SubTabs } from '../components/cx';
import { DrillArt, PlayArt, TimelineArt } from '../components/Tour';
import { sportKind } from '../sports';
import { buildSchedule, type ScheduleEntry } from '../schedule';
import { HEAT_BASE, HEAT_PRESETS, PERIODS, SCOPES, heatRamp, fmtDateShort, periodBounds, scopeOf, targetFor, type Period, type TargetScope, fmtDateTiny, fmtDuration, parseClock, planMinutes, todayISO } from '../util';

const PERIOD_KEY = 'practiceplan.dashboardPeriod';
/** A category counts as neglected after this many practices in a row without it. */
const NEGLECT_AFTER = 3;
/** Within this many points of target counts as on target. */
const ON_TARGET_WITHIN = 3;
/** Sequential blue ramp, light to dark: more minutes is darker. */
const HEAT_STEPS = 5;

interface Tip {
  x: number;
  y: number;
  content: ReactNode;
  /** A list, which needs more room than a line of words. */
  wide?: boolean;
}

const nowMinutes = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};

const HeadIcon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.800" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

type Insight = 'history' | 'time' | 'attention';

/**
 * Game video going out this minute. Nothing at all when there is none. The stylesheet shows it on
 * a tablet or phone only, where it leads the page.
 */
function LiveNow({ teamId, box }: { teamId: number; /** The box in the dashboard's second row: always there, and quiet when nothing is going out. */ box?: boolean }) {
  const [live, setLive] = useState<GameStream[]>([]);
  const [watching, setWatching] = useState(false);
  // A basketball team's box is an arena with the lights on, waiting for a game.
  const { sportShown } = useApp();
  const hoops = broadcastScene(sportShown);
  useEffect(() => {
    setLive([]);
    let gone = false;
    const load = () => api.streams(teamId).then((l) => !gone && setLive(l.can.watch ? l.live : []), () => {});
    load();
    // Someone going live, or stopping, shows at once.
    window.addEventListener('dime:news', load);
    const timer = window.setInterval(load, 30_000);
    return () => {
      gone = true;
      window.removeEventListener('dime:news', load);
      window.clearInterval(timer);
    };
  }, [teamId]);
  if (live.length === 0)
    return box ? (
      <section className="card cx-card fam-now dash-broadcast" aria-label="Broadcast">
        <BroadcastHead />
        <BroadcastQuiet title="Nothing is live right now." court={hoops}>
          <span className="muted small">A game's video shows here the moment someone starts broadcasting.</span>
        </BroadcastQuiet>
      </section>
    ) : null;
  const inside = (s: GameStream) => (
    <>
      <span className="gv-badge">LIVE</span>
      <span className="fam-now-text">
        <strong>{s.title || 'Game video'}</strong>
        <span className="muted small">Being broadcast now</span>
      </span>
      <span className="fam-now-go">Watch</span>
    </>
  );
  return (
    <section className={`card fam-now on ${box ? 'cx-card dash-broadcast' : 'dash-live'}`} aria-label="Broadcast">
      {box && <BroadcastHead />}
      <ul className="fam-now-list">
        {live.map((s) => (
          <li key={s.id}>
            {/* A broadcast of a game on the schedule opens on that game's page. One on its own opens here. */}
            {s.plan_id ? (
              <Link className="fam-now-row" to={`/plans/${s.plan_id}?view=video`}>
                {inside(s)}
              </Link>
            ) : (
              <button type="button" className="fam-now-row" onClick={() => setWatching(true)}>
                {inside(s)}
              </button>
            )}
          </li>
        ))}
      </ul>
      {watching && (
        <Modal wide title="Game video" onClose={() => setWatching(false)}>
          <GameVideo teamId={teamId} />
        </Modal>
      )}
    </section>
  );
}

/** The picture on a quick action: larger than the one beside a heading. */
const TileIcon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.800" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

/** A time of day as it is said: "17:00" is "5:00 PM". */
const sayTime = (t: string) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(t || '');
  if (!m) return '';
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
};

/**
 * Choosing which game to broadcast: every game still to come, soonest first, whether it was added here or
 * comes from the team's linked calendar. Picking one opens that game's video. A game from the calendar that
 * has not been opened before is given its page first, as it is when picked from the schedule.
 */
function useGames(team: Team, plans: Plan[]) {
  const navigate = useNavigate();
  const today = todayISO();
  const [events, setEvents] = useState<ScheduleEvent[]>([]);
  const [read, setRead] = useState(!team.calendar_url && !team.community_id);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!team.calendar_url && !team.community_id) return;
    let alive = true;
    api
      .events(team.id, today)
      .then((ev) => alive && setEvents(ev), () => {})
      .finally(() => alive && setRead(true));
    return () => {
      alive = false;
    };
  }, [team.id, team.calendar_url, team.community_id, today]);
  const games = buildSchedule(plans.filter((p) => !p.is_template), events).filter((e) => e.kind === 'game' && e.date >= today);
  const pick = async (e: ScheduleEntry) => {
    if (busy) return;
    if (e.plan) return navigate(`/plans/${e.plan.id}?view=video`);
    setBusy(e.key);
    setError('');
    try {
      const p = await api.createPlan({ team_id: team.id, kind: 'practice', title: e.title, is_game: true, date: e.date, start_time: e.time || undefined, location: e.location, event_id: e.event?.id });
      navigate(`/plans/${p.id}?view=video`);
    } catch (err) {
      setError((err as Error).message);
      setBusy('');
    }
  };
  return { games, read, busy, error, pick, today };
}
const gameName = (g: ScheduleEntry) => g.title || (g.plan?.game?.opponent ? `vs. ${g.plan.game.opponent}` : 'Game');
/**
 * On the day of a game, the way to broadcast it, at the top of the page where it cannot be missed. Only
 * for someone who may broadcast, and only while a game is on today's schedule: every game today has its
 * own button.
 */
function GameToday({ team, plans }: { team: Team; plans: Plan[] }) {
  const { games, busy, error, pick, today } = useGames(team, plans);
  const now = games.filter((g) => g.date === today);
  if (now.length === 0) return null;
  return (
    <section className="game-today" aria-label={now.length === 1 ? 'Game today' : 'Games today'}>
      <span className="game-today-art" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3.5 7.5h11v9h-11ZM14.500 10.500l6-3v9l-6-3" />
        </svg>
      </span>
      <ul>
        {now.map((g) => (
          <li key={g.key}>
            <span className="game-today-text">
              <span className="game-today-when">Game today{sayTime(g.time) ? ` · ${sayTime(g.time)}` : ''}</span>
              <strong>{gameName(g)}</strong>
              {g.location && <span className="muted small">{g.location}</span>}
            </span>
            <button type="button" className="btn primary" disabled={!!busy} onClick={() => pick(g)}>
              {busy === g.key ? 'Opening…' : 'Broadcast game'}
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
function BroadcastPick({ team, plans, onClose }: { team: Team; plans: Plan[]; onClose: () => void }) {
  const { games, read, busy, error, pick, today } = useGames(team, plans);
  return (
    <Modal title="Which game are you broadcasting?" onClose={onClose}>
      {error && <p className="error">{error}</p>}
      {!read && games.length === 0 ? (
        <p className="muted">Loading…</p>
      ) : games.length === 0 ? (
        <div className="bc-pick-none">
          <p className="muted">There are no games coming up on the schedule. Add the game first, then start its broadcast from here.</p>
          <Link className="btn primary" to="/practices?new=1">
            Add a game
          </Link>
        </div>
      ) : (
        <ul className="bc-pick">
          {games.map((g) => (
            <li key={g.key}>
              <button type="button" disabled={!!busy} onClick={() => pick(g)}>
                <span className="bc-pick-text">
                  <strong>{gameName(g)}</strong>
                  <span className="muted small">{[g.date === today ? 'Today' : fmtDateShort(g.date), sayTime(g.time), g.location].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="bc-pick-go" aria-hidden="true">
                  {busy === g.key ? '…' : '→'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

export default function Dashboard() {
  const { team, sportTags, sport, can } = useApp();
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [error, setError] = useState('');
  const [period, setPeriodState] = useState<Period>(() => {
    const saved = localStorage.getItem(PERIOD_KEY) as Period | null;
    return PERIODS.some((p) => p.id === saved) ? saved! : 'season';
  });
  const setPeriod = (p: Period) => {
    localStorage.setItem(PERIOD_KEY, p);
    setPeriodState(p);
  };
  const phrase = PERIODS.find((p) => p.id === period)!.phrase;
  const scope = scopeOf(period);
  const scopeInfo = SCOPES.find((s) => s.id === scope)!;
  const [editTargets, setEditTargets] = useState(false);
  // Which of the three closer looks at practice time is showing.
  const [insight, setInsight] = useState<Insight>('history');
  // The viewer's own base color, shared by the category history and the category bars.
  const { user, refreshUser } = useApp();
  const [base, setBase] = useState(user.prefs.heat_color || HEAT_BASE);
  const saveTimer = useRef<number | undefined>(undefined);
  const chooseColor = (color: string) => {
    setBase(color);
    // A color picker fires on every nudge, so save once it settles.
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      api.savePrefs({ heat_color: color === HEAT_BASE ? null : color }).then(refreshUser).catch(() => {});
    }, 500);
  };
  const rampVars = useMemo(() => {
    const ramp = heatRamp(base);
    const vars: Record<string, string> = {};
    ramp.light.forEach((c, i) => (vars[`--hl${i + 1}`] = c));
    ramp.dark.forEach((c, i) => (vars[`--hd${i + 1}`] = c));
    return vars;
  }, [base]);
  const { reload } = useApp();
  const [tip, setTip] = useState<Tip | null>(null);
  const teamId = team!.id;
  // Whether this person may broadcast the team's games, and the list of games to choose from when they ask to.
  const [mayBroadcast, setMayBroadcast] = useState(false);
  const [pickGame, setPickGame] = useState(false);
  useEffect(() => {
    setMayBroadcast(false);
    let gone = false;
    api.streams(teamId).then((l) => !gone && setMayBroadcast(l.can.broadcast), () => {});
    return () => {
      gone = true;
    };
  }, [teamId]);

  useEffect(() => {
    setPlans(null);
    api
      .plansFull(teamId, 'practice')
      .then(setPlans)
      .catch((e) => setError((e as Error).message));
  }, [teamId]);

  const today = todayISO();
  // Minutes since midnight, checked once a minute, so today's practice joins the numbers when it ends.
  const [clock, setClock] = useState(nowMinutes);
  useEffect(() => {
    const timer = window.setInterval(() => setClock(nowMinutes()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const stats = useMemo(() => {
    if (!plans) return null;
    const tagIds = new Set(sportTags.map((t) => t.id));
    // Game plans are left out: these numbers are about what was trained in practice.
    // Plans with nothing in them are left out too: a blank plan is not a practice that happened.
    const dated = plans.filter((p) => p.date && !p.is_game && p.items.some((i) => i.kind === 'item')).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    const bounds = periodBounds(period, today);
    // Today's practice only counts once it is over: after its last item ends.
    const over = (p: Plan) => {
      if (p.date !== today) return p.date < today;
      const mins = planMinutes(p);
      return clock >= parseClock(p.start_time) + mins.work + mins.breaks;
    };
    const past = dated.filter(over);
    const done = period === 'last' ? past.slice(-1) : past.filter((p) => p.date >= bounds.from && p.date <= bounds.to);

    const perPlan = done.map((p) => ({ plan: p, mins: planMinutes(p, tagIds) }));
    // Practices that are planned but have not happened yet. They are shown in the history, never counted in the numbers.
    const upcoming = dated.filter((p) => !over(p)).slice(0, 6).map((p) => ({ plan: p, mins: planMinutes(p, tagIds) }));
    const totals = new Map<number, number>();
    let work = 0;
    let breaks = 0;
    for (const { mins } of perPlan) {
      work += mins.work;
      breaks += mins.breaks;
      for (const [t, m] of mins.byTag) totals.set(t, (totals.get(t) || 0) + m);
    }
    const rows = sportTags.map((tag) => {
      const minutes = totals.get(tag.id) || 0;
      // The share of practice time that worked on this category. Shares can overlap, so they may total over 100%.
      const share = work > 0 ? (minutes / work) * 100 : 0;
      let lastIndex = -1;
      perPlan.forEach(({ mins }, i) => {
        if ((mins.byTag.get(tag.id) || 0) > 0) lastIndex = i;
      });
      return {
        tag,
        minutes,
        share,
        target: targetFor(tag, scope),
        gap: targetFor(tag, scope) == null ? null : share - targetFor(tag, scope)!,
        lastDate: lastIndex >= 0 ? perPlan[lastIndex].plan.date : null,
        practicesSince: lastIndex >= 0 ? perPlan.length - 1 - lastIndex : perPlan.length,
      };
    });
    const neglected = rows
      .filter((r) => perPlan.length > 0 && (r.lastDate === null || r.practicesSince >= NEGLECT_AFTER))
      .sort((a, b) => b.practicesSince - a.practicesSince);

    return { perPlan, upcoming, rows, neglected, work, breaks };
  }, [plans, sportTags, period, scope, today, clock]);

  const showTip = (content: ReactNode) => ({
    onMouseEnter: (e: MouseEvent) => setTip({ x: e.clientX, y: e.clientY, content }),
    onMouseMove: (e: MouseEvent) => setTip({ x: e.clientX, y: e.clientY, content }),
    onMouseLeave: () => setTip(null),
  });

  if (error) return <div className="page error">{error}</div>;
  if (!stats) return <div className="page muted">Loading…</div>;
  const n = stats.perPlan.length;
  // Nothing planned at all, as opposed to nothing in the chosen period. Empty shells from a calendar do not count.
  const fresh = !(plans || []).some((p) => !p.is_template && !p.is_game && p.items.some((i) => i.kind === 'item'));
  const kind = sportKind(sport?.name) ?? 'basketball';
  // The calendar offer leads for a first-timer who has not linked one and is allowed to.
  const linkFirst = !!team && !team.calendar_url && can('schedule');
  const withTargets = stats.rows.filter((r) => r.gap !== null);
  const onTarget = withTargets.filter((r) => Math.abs(r.gap!) <= ON_TARGET_WITHIN).length;
  // What the two category tiles show when pointed at, or reached with the keyboard: the categories behind the number.
  const tileTip = (content: ReactNode) => ({
    onMouseEnter: (e: MouseEvent) => setTip({ x: e.clientX, y: e.clientY, content, wide: true }),
    onMouseMove: (e: MouseEvent) => setTip({ x: e.clientX, y: e.clientY, content, wide: true }),
    onMouseLeave: () => setTip(null),
    onFocus: (e: FocusEvent<HTMLElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      setTip({ x: r.left, y: r.bottom - 8, content, wide: true });
    },
    onBlur: () => setTip(null),
  });
  const targetTip = (
    <div className="tile-tip">
      <strong>Share of practice time against target, {phrase}</strong>
      <ul>
        {[...withTargets]
          .sort((a, b) => Math.abs(a.gap!) - Math.abs(b.gap!))
          .map((r) => {
            const ok = Math.abs(r.gap!) <= ON_TARGET_WITHIN;
            const off = Math.round(Math.abs(r.gap!));
            return (
              <li key={r.tag.id}>
                <span className="dot" style={{ background: r.tag.color }} />
                <span className="tile-tip-name">{r.tag.name}</span>
                <span className="tile-tip-num">
                  {Math.round(r.share)}% of {Math.round(r.target!)}%
                </span>
                <span className={`tile-tip-state ${ok ? 'ok' : 'off'}`}>{ok ? 'On target' : `${off} ${off === 1 ? 'point' : 'points'} ${r.gap! > 0 ? 'over' : 'under'}`}</span>
              </li>
            );
          })}
      </ul>
    </div>
  );
  const attentionTip = (
    <div className="tile-tip">
      <strong>Not worked on in the last {NEGLECT_AFTER} practices</strong>
      {stats.neglected.length === 0 ? (
        <p>Every category has been worked on recently.</p>
      ) : (
        <ul>
          {stats.neglected.map((r) => (
            <li key={r.tag.id}>
              <span className="dot" style={{ background: r.tag.color }} />
              <span className="tile-tip-name">{r.tag.name}</span>
              <span className="tile-tip-num">{r.lastDate ? `last ${fmtDateTiny(r.lastDate)}, ${r.practicesSince} practices ago` : `not worked on ${phrase}`}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  /** The three steps to a first practice: a small picture, a few words and the way in. */
  const steps = (
    <section className="start-steps" aria-label="Getting started">
      <h2>Three steps to your first practice</h2>
      <ol>
        <li>
          <DrillArt sport={kind} />
          <h3>
            <span className="start-num" aria-hidden="true">
              1
            </span>
            Add drills
          </h3>
          <Link className="btn small" to="/library">
            Go to drills
          </Link>
        </li>
        <li>
          <TimelineArt sport={kind} />
          <h3>
            <span className="start-num" aria-hidden="true">
              2
            </span>
            Plan a practice
          </h3>
          <Link className="btn small primary" to="/practices?new=1">
            Plan a practice
          </Link>
        </li>
        <li>
          <PlayArt sport={kind} />
          <h3>
            <span className="start-num" aria-hidden="true">
              3
            </span>
            Draw plays
          </h3>
          <Link className="btn small" to="/playbook">
            Open the playbook
          </Link>
        </li>
      </ol>
    </section>
  );
  /** What the schedule box holds for a team with nothing on its schedule: that it is empty, said large, and the ways to fill it. */
  const emptyBoard = (
    <div className="start-box">
      <div className="start-none">
        <h2>Nothing has been scheduled yet</h2>
        <Link className="btn primary" to="/practices?new=1">
          + Add a practice or game
        </Link>
      </div>
      {mayBroadcast && team && <GameToday team={team} plans={plans || []} />}
      {/* Someone whose season is already in a team app can bring it in before planning anything. */}
      {linkFirst && (
        <section className="start-cal" aria-label="Bring in your schedule">
          <span className="start-cal-art" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.700" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 6h14v14H5ZM5 10h14M9 3.500V7M15 3.500V7M8.500 14.500l2.300 2.300 4.700-4.700" />
            </svg>
          </span>
          <div>
            <h2>Already have your schedule in a team app?</h2>
            <p>Link GameChanger, TeamSnap, SportsEngine or a Google calendar and it shows up here.</p>
          </div>
          <Link className="btn" to="/teams?tab=schedule">
            Link your team calendar
          </Link>
        </section>
      )}
      {steps}
    </div>
  );

  return (
    <div className="page heat-scope dash-page" style={rampVars}>
      <div className="page-head">
        <div>
          <PageTitle
            about={{
              tour: 'dashboard',
              lead: 'Your team at a glance.',
              points: ['What is coming up next, and what has happened lately.', 'Short ways into the parts of the app you use most.'],
            }}
          >
            Dashboard
          </PageTitle>
        </div>
      </div>

      {mayBroadcast && team && <GameToday team={team} plans={plans || []} />}
      <LiveNow teamId={teamId} />
      <InviteAsks teamId={teamId} teamName={team?.name || 'the team'} />

      {/* What is next and the schedule beside it, in a box of their own, as on the team's page for parents. */}
      <section className="card fam-board" aria-label="What is next, and the schedule">
        <PracticeTimeline plans={plans || []} tags={sportTags} empty={plans ? emptyBoard : null} onChanged={() => api.plansFull(teamId, 'practice').then(setPlans, (e) => setError((e as Error).message))} />
      </section>

      {/* Under the schedule: what has been told to the team's families, with a box to tell them something new, and the things done most often beside it. */}
      <div className="dash-row">
        <LiveNow teamId={teamId} box />
        <Announcements teamId={teamId} />
        <section className="card dash-quick" aria-label="Quick actions">
          <h2>
            <span className="tile-ico" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" stroke="currentColor" strokeWidth="1.200" strokeLinejoin="round">
                <path d="M13.500 2.500 5 13.500h5.500l-1 8 8.500-11h-5.500Z" />
              </svg>
            </span>
            Quick actions
          </h2>
          <div className="quick-tiles">
            {/* Straight into a new one, not the list of them. */}
            <Link className="quick-tile" to="/practices?new=1">
              <TileIcon d="M5 6h14v14H5ZM5 10h14M9 3.500V7M15 3.500V7M12 12.500v5M9.500 15h5" />
              Add event
            </Link>
            {can('manage') && (
              <Link className="quick-tile" to="/teams?tab=people">
                <TileIcon d="M9 11.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7ZM2.500 20c.600-3.300 3.200-5 6.500-5s5.900 1.700 6.500 5M19 8v6M16 11h6" />
                Invite to team
              </Link>
            )}
            <Link className="quick-tile" to="/messages">
              <TileIcon d="M4 6h16v12H4ZM4 7l8 6 8-6" />
              Send message
            </Link>
            {mayBroadcast && (
              <button type="button" className="quick-tile broadcast" onClick={() => setPickGame(true)}>
                <TileIcon d="M3.500 7.500h11v9h-11ZM14.500 10.500l6-3v9l-6-3" />
                Start broadcast
              </button>
            )}
          </div>
          {pickGame && team && <BroadcastPick team={team} plans={plans || []} onClose={() => setPickGame(false)} />}
        </section>
      </div>

      {/* Nothing here until a practice has been planned: the way to start is in the schedule box while that is empty. */}
      {!fresh && (
        // Everything about how practice time has been spent, in one box: what it covers, the figures at a glance, and three ways of looking closer.
        <section className="card insights" aria-label="Practice insights">
          <div className="insights-head">
            <h2>
              <span className="tile-ico" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.600" strokeLinecap="round">
                  <path d="M6 20v-5M12 20V9M18 20V4" />
                </svg>
              </span>
              Practice insights
            </h2>
            <div className="dash-controls">
              <label className="period">
                <span className="field-label">Track over</span>
                <select className="input" value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
                  {PERIODS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
              <Link className="tl-cal-link" to="/practices?view=calendar">
                View calendar <span aria-hidden="true">→</span>
              </Link>
            </div>
          </div>
          {n === 0 ? (
        <div className="empty">
          <h2>No practices {period === 'season' ? 'yet' : phrase}</h2>
          <p>
            {period === 'season'
              ? 'Once you have run a practice, this page shows where your time went and which categories need attention.'
              : 'Pick a longer period under "Track over" to see where your time went.'}
          </p>
          {/* Straight into a new practice, not the list of them. */}
          <Link className="btn primary" to="/practices?new=1">
            Plan a practice
          </Link>
        </div>
      ) : (
        <>
          <div className="tiles">
            <Tile label="Practices" value={String(n)} sub={`${fmtDateTiny(stats.perPlan[0].plan.date)} to ${fmtDateTiny(stats.perPlan[n - 1].plan.date)}`} />
            <Tile label="Practice time" value={fmtDuration(stats.work)} sub={`plus ${fmtDuration(stats.breaks)} of breaks`} />
            <Tile label="Average practice" value={fmtDuration((stats.work + stats.breaks) / n)} sub={`${Math.round(stats.work / n)} min of work`} />
            <Tile
              label="Categories on target"
              value={withTargets.length ? `${onTarget} of ${withTargets.length}` : 'No targets'}
              sub={withTargets.length ? `within ${ON_TARGET_WITHIN} points of target` : 'Set targets on the Categories page'}
              tip={withTargets.length ? tileTip(targetTip) : undefined}
            />
            <Tile label="Need attention" value={String(stats.neglected.length)} sub={`not worked in ${NEGLECT_AFTER}+ practices`} tip={tileTip(attentionTip)} />
          </div>

          <SubTabs<Insight>
            label="Ways of looking at practice time"
            value={insight}
            onChange={setInsight}
            tabs={[
              ['history', 'Category history'],
              ['time', 'Time by category'],
              ['attention', 'Needs attention', stats.neglected.length],
            ]}
          />
          {insight === 'history' && <CategoryHistory perPlan={stats.perPlan} upcoming={stats.upcoming} tags={sportTags} showTip={showTip} base={base} onChoose={chooseColor} />}

          {insight === 'time' && (
            <section className="card">
              <div className="card-head">
                <h2>Time by category, {phrase}</h2>
                <button className="btn small" aria-pressed={editTargets} onClick={() => setEditTargets(!editTargets)}>
                  {editTargets ? 'Done' : 'Edit targets'}
                </button>
              </div>
              <p className="muted small">
                How much of your practice time worked on each category, across {n === 1 ? 'the 1 practice' : `all ${n} practices`} {phrase}, judged
                against your targets for {scopeInfo.phrase}. An item counts in full toward every category it is tagged with, so the shares can add
                up to more than 100%. The tick marks the target. Breaks and game plans are not counted.
                {editTargets && ` Changes here set the target for ${scopeInfo.phrase} only. Leave a box blank to use the category's default.`}
              </p>
              <ShareBars
                rows={stats.rows}
                showTip={showTip}
                editing={editTargets}
                scope={scope}
                onTarget={async (tag, value) => {
                  // Editing here sets the target for this period only. Blank goes back to the default.
                  const targets = { ...tag.targets };
                  if (value == null) delete targets[scope];
                  else targets[scope] = value;
                  try {
                    await api.updateTag({ ...tag, targets });
                    await reload();
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
              />
            </section>
          )}

          {insight === 'attention' && (
            <section className="card">
              <h2>Needs attention</h2>
              <p className="muted small">Categories you have not worked on in the last {NEGLECT_AFTER} practices.</p>
              {stats.neglected.length === 0 ? (
                <p className="good-line">
                  <span className="status good" aria-hidden="true">
                    ✓
                  </span>{' '}
                  Every category has been worked on recently.
                </p>
              ) : (
                <ul className="attention">
                  {stats.neglected.map((r) => (
                    <li key={r.tag.id}>
                      <span className="status warn" aria-hidden="true">
                        !
                      </span>
                      <span>
                        <strong>{r.tag.name}</strong>
                        <br />
                        <span className="muted small">
                          {r.lastDate
                            ? `Last worked ${fmtDateTiny(r.lastDate)}, ${r.practicesSince} practices ago`
                            : `Not worked on ${phrase}`}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
          )}
        </section>
      )}

      {tip && (
        <div className={`tooltip ${tip.wide ? 'wide' : ''}`} style={{ left: Math.max(8, Math.min(tip.x + 14, window.innerWidth - (tip.wide ? 380 : 240))), ...(tip.wide && tip.y > window.innerHeight * 0.55 ? { bottom: window.innerHeight - tip.y + 14 } : { top: tip.y + 14 }) }}>
          {tip.content}
        </div>
      )}
    </div>
  );
}

const postedWhen = (at: string) => {
  const d = new Date(at.includes('T') ? at : `${at.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

/** The team's latest announcements to its parents, family and friends, and a box for posting a new one without leaving the page. */
function Announcements({ teamId }: { teamId: number }) {
  const [news, setNews] = useState<TeamPost[] | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [posted, setPosted] = useState(false);
  const [sendTo, setSendTo] = useState<Audience[]>(DEFAULT_AUDIENCE);
  const [pictures, setPictures] = useState<File[]>([]);
  const [editing, setEditing] = useState<TeamPost | null>(null);
  useEffect(() => {
    setNews(null);
    setError('');
    api.teamFamily(teamId).then((d) => setNews(d.news), (e) => setError((e as Error).message));
  }, [teamId]);
  const post = async (e: { preventDefault: () => void }) => {
    e.preventDefault();
    if (!body.trim() || busy || sendTo.length === 0) return;
    setBusy(true);
    try {
      setNews((await api.teamFamilyPost(teamId, { kind: 'news', title: title.trim(), body: body.trim(), to: sendTo, images: await uploadPictures(pictures) })).news);
      setTitle('');
      setBody('');
      setPictures([]);
      setError('');
      setPosted(true);
      window.setTimeout(() => setPosted(false), 4000);
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  };
  const remove = async (p: TeamPost) => {
    if (!(await confirmRemove(p))) return;
    setBusy(true);
    try {
      setNews((await api.deleteTeamFamilyPost(teamId, p.id)).news);
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  };
  return (
    <section className="card dash-news" aria-label="Announcements">
      <div className="card-head">
        <h2>
          <NewsIcon />
          Announcements
        </h2>
        <Link className="link small" to="/teams?tab=access&view=messages">
          All announcements →
        </Link>
      </div>
      <div className="dash-news-cols">
        <div className="dash-news-list">
          {news === null && !error && <p className="muted small">Loading…</p>}
          {news?.length === 0 && <p className="muted small">Nothing announced yet. An announcement is a message to the team: it lands in each person's Messages and shows on the team's page.</p>}
          {news?.slice(0, 3).map((p) => (
            <article key={p.id} className="dash-post">
              <header>
                <strong>{p.title || p.author}</strong>
                <span className="muted small">
                  {p.title ? `${p.author} · ` : ''}
                  {postedWhen(p.at)}
                  {!!p.audience?.length && ` · to ${audienceWords(p.audience)}`}
                  {p.edited && ' · edited'}
                </span>
                <button type="button" className="link small dash-post-remove" disabled={busy} onClick={() => setEditing(p)}>
                  Edit
                </button>
                <button type="button" className="link small" disabled={busy} onClick={() => remove(p)}>
                  Remove
                </button>
              </header>
              <p>
                <LinkedText text={p.body} />
              </p>
              <PostPictures postId={p.id} images={p.images} small />
            </article>
          ))}
        </div>
        <form className="dash-news-write" onSubmit={post}>
          <input className="input" maxLength={120} aria-label="Headline" placeholder="Headline (optional)" value={title} onChange={(e) => setTitle(e.target.value)} />
          <textarea className="input" rows={3} maxLength={4000} aria-label="Announcement" placeholder="Write a message to the team…" value={body} onChange={(e) => setBody(e.target.value)} />
          <AudiencePick value={sendTo} onChange={setSendTo} />
          <PicturePick files={pictures} onChange={setPictures} disabled={busy} />
          {error && <p className="error small">{error}</p>}
          <div className="dash-news-send">
            {posted && (
              <span className="muted small" role="status">
                Sent.
              </span>
            )}
            <button className="btn primary" disabled={busy || !body.trim() || sendTo.length === 0}>
              <HeadIcon d="M4 12 20 4l-6 16-3-7-7-1Z" />
              Send announcement
            </button>
          </div>
        </form>
      </div>
      {editing && <EditAnnouncement teamId={teamId} post={editing} onClose={() => setEditing(null)} onSaved={(d) => setNews(d.news)} />}
    </section>
  );
}

/** One number. With `tip`, pointing at it (or reaching it with the keyboard) shows what is behind the number. */
function Tile({ label, value, sub, tip }: { label: string; value: string; sub: string; tip?: HTMLAttributes<HTMLDivElement> }) {
  return (
    <div className={`tile ${tip ? 'has-tip' : ''}`} tabIndex={tip ? 0 : undefined} {...tip}>
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      <div className="tile-sub">{sub}</div>
    </div>
  );
}

type TipProps = (content: ReactNode) => {
  onMouseEnter: (e: MouseEvent) => void;
  onMouseMove: (e: MouseEvent) => void;
  onMouseLeave: () => void;
};
interface Row {
  tag: Tag;
  minutes: number;
  share: number;
  target: number | null;
  gap: number | null;
}

function TargetInput({ tag, scope, onTarget }: { tag: Tag; scope: TargetScope; onTarget: (tag: Tag, target: number | null) => void }) {
  const current = tag.targets[scope] ?? null;
  const [value, setValue] = useState(current == null ? '' : String(current));
  const commit = () => {
    const next = value.trim() === '' ? null : Math.min(100, Math.max(0, Number(value) || 0));
    if (next !== current) onTarget(tag, next);
  };
  return (
    <input
      className="input target-input"
      type="number"
      min={0}
      max={100}
      aria-label={`Target percent for ${tag.name}`}
      placeholder={tag.target_pct == null ? 'none' : String(tag.target_pct)}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

function ShareBars({
  rows,
  showTip,
  editing,
  scope,
  onTarget,
}: {
  rows: Row[];
  showTip: TipProps;
  editing: boolean;
  scope: TargetScope;
  onTarget: (tag: Tag, target: number | null) => void;
}) {
  const top = Math.max(10, ...rows.map((r) => Math.max(r.share, r.target || 0)));
  const scale = Math.ceil(top / 10) * 10;
  // The biggest share gets the strongest shade. The faintest shade is skipped: it would vanish against the track.
  const biggest = Math.max(1, ...rows.map((r) => r.share));
  const depth = (share: number) => 2 + Math.min(3, Math.floor((share / biggest) * 4 - 0.0001));
  const status = (gap: number | null) => {
    if (gap === null) return <span className="muted">No target</span>;
    if (Math.abs(gap) <= ON_TARGET_WITHIN)
      return (
        <>
          <span className="status good" aria-hidden="true">
            ✓
          </span>{' '}
          On target
        </>
      );
    return (
      <>
        <span className={`status ${gap < 0 ? 'warn' : 'over'}`} aria-hidden="true">
          {gap < 0 ? '▼' : '▲'}
        </span>{' '}
        {gap < 0 ? 'Under' : 'Over'} by {Math.abs(Math.round(gap))}
      </>
    );
  };
  return (
    <table className="bars">
      <thead>
        <tr>
          <th>Category</th>
          <th aria-label="Share of time" />
          <th className="num">Actual</th>
          <th className="num">Target</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr
            key={r.tag.id}
            {...showTip(
              <>
                <strong>{r.tag.name}</strong>
                <br />
                {Math.round(r.minutes)} min · {Math.round(r.share)}% of practice time
                {r.target != null && (
                  <>
                    <br />
                    Target {r.target}%
                  </>
                )}
              </>,
            )}
          >
            <th scope="row">
              <span className="dot" style={{ background: r.tag.color }} />
              {r.tag.name}
            </th>
            <td className="bar-cell">
              <div className="bar-track">
                <div className={`bar-fill ${r.share > 0 ? `d${depth(r.share)}` : ''}`} style={{ width: `${(r.share / scale) * 100}%` }} />
                {r.target != null && <div className="bar-target" style={{ left: `${(r.target / scale) * 100}%` }} />}
              </div>
            </td>
            <td className="num">{Math.round(r.share)}%</td>
            <td className="num">{editing ? <TargetInput key={scope} tag={r.tag} scope={scope} onTarget={onTarget} /> : r.target != null ? `${r.target}%` : ''}</td>
            <td className="status-cell">{status(r.gap)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type PlanMins = { plan: Plan; mins: ReturnType<typeof planMinutes> };

/**
 * A grid of categories against practices. Each square shows the minutes a practice gave a category:
 * the stronger the color, the more minutes. Practices that are planned but not yet run sit at the
 * right, striped. The base color is the viewer's own choice and is saved with their account.
 */
function CategoryHistory({
  perPlan,
  upcoming,
  tags,
  showTip,
  base,
  onChoose: choose,
}: {
  perPlan: PlanMins[];
  upcoming: PlanMins[];
  tags: Tag[];
  showTip: TipProps;
  base: string;
  onChoose: (color: string) => void;
}) {
  const columns = [...perPlan.map((c) => ({ ...c, future: false })), ...upcoming.map((c) => ({ ...c, future: true }))];
  const max = Math.max(1, ...columns.flatMap(({ mins }) => tags.map((t) => mins.byTag.get(t.id) || 0)));
  const step = Math.max(1, Math.ceil(max / HEAT_STEPS));
  const level = (m: number) => Math.min(HEAT_STEPS, Math.ceil(m / step));
  const vars: Record<string, string> = {};
  // With few practices the squares are tall and fill the width. They ease down to a compact size as columns are added.
  vars['--cell-h'] = `${Math.round(Math.max(26, 46 - columns.length * 1.4))}px`;

  return (
    <section className="card heatmap" style={vars}>
      <div className="card-head">
        <h2>Category history</h2>
        <div className="heat-color" role="group" aria-label="Color of the category history">
          <span className="muted small">Color</span>
          {HEAT_PRESETS.map((c) => (
            <button key={c} type="button" className={`swatch ${base === c ? 'on' : ''}`} style={{ background: c }} aria-label={`Use color ${c}`} aria-pressed={base === c} onClick={() => choose(c)} />
          ))}
          <label className="color-custom" title="Pick any color">
            <span className="sr-only">Pick any color</span>
            <input type="color" value={base} onChange={(e) => choose(e.target.value)} />
          </label>
        </div>
      </div>
      <div className="heat-scroll">
        <table className="heat" style={{ minWidth: 170 + columns.length * 50 }}>
          <colgroup>
            <col style={{ width: 170 }} />
            {columns.map(({ plan }) => (
              <col key={plan.id} />
            ))}
          </colgroup>
          <thead>
            {upcoming.length > 0 && (
              <tr className="heat-groups">
                <td />
                {perPlan.length > 0 && <th colSpan={perPlan.length}>Completed</th>}
                <th colSpan={upcoming.length} className="future">
                  Coming up
                </th>
              </tr>
            )}
            <tr>
              <td />
              {columns.map(({ plan, future }) => (
                <th key={plan.id} scope="col" className={future ? 'future' : ''}>
                  <Link to={`/plans/${plan.id}`}>{fmtDateTiny(plan.date)}</Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tags.map((t) => (
              <tr key={t.id}>
                <th scope="row">{t.name}</th>
                {columns.map(({ plan, mins, future }) => {
                  const m = Math.round(mins.byTag.get(t.id) || 0);
                  return (
                    <td key={plan.id}>
                      <Link
                        to={`/plans/${plan.id}`}
                        className={`heat-cell ${m === 0 ? 'zero' : `h${level(m)}`} ${future ? 'future' : ''}`}
                        aria-label={`${t.name}, ${fmtDateShort(plan.date)}${future ? ', planned' : ''}: ${m} min`}
                        {...showTip(
                          <>
                            <strong>{t.name}</strong>
                            <br />
                            {fmtDateShort(plan.date)} · {m > 0 ? `${m} min` : future ? 'not planned' : 'not worked on'}
                            {future && (
                              <>
                                <br />
                                Planned, not run yet
                              </>
                            )}
                          </>,
                        )}
                      >
                        {m > 0 ? m : ''}
                      </Link>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="heat-legend">
        <span className="heat-cell zero" /> 0 min
        {Array.from({ length: HEAT_STEPS }, (_, i) => (
          <span key={i} className="legend-step">
            <span className={`heat-cell h${i + 1}`} /> {i === HEAT_STEPS - 1 ? `${i * step + 1}+` : `${i * step + 1}-${(i + 1) * step}`}
          </span>
        ))}
        {upcoming.length > 0 && (
          <span className="legend-step">
            <span className="heat-cell h3 future" /> Planned, not run yet
          </span>
        )}
      </div>
    </section>
  );
}
