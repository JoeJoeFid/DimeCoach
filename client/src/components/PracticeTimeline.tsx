import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, type RecordGame } from '../api';
import { useApp } from '../App';
import type { Plan, ScheduleEvent, Tag } from '../types';
import { fmtClock, fmtDuration, parseClock, planMinutes, todayISO } from '../util';
import SchedulePreview from './SchedulePreview';
import NextUpBoard from './NextUpBoard';
import { buildSchedule, isStrayBlank, planFilled, withoutDuplicateBlanks, type ScheduleEntry } from '../schedule';

type Entry = ScheduleEntry;

/**
 * Each team's calendar events as last read, kept while the site is open. Coming back to the
 * dashboard shows the schedule at once from these, and the fresh read replaces them.
 */
const lastEvents = new Map<number, ScheduleEvent[]>();

/**
 * The top of the dashboard: the next thing coming up, large on the left, and beside it the team's
 * practices, games and events as a list in date order, a page at a time, starting with what is next.
 */
export default function PracticeTimeline({ plans, tags, empty, onEmpty }: { plans: Plan[]; tags: Tag[]; /** What stands in the box when nothing at all is on the schedule. */ empty?: ReactNode; /** Told whether the schedule turned out to have nothing on it. */ onEmpty?: (empty: boolean) => void; /** Kept for the pages that pass it: nothing here changes a plan any more. */ onChanged?: () => void }) {
  const app = useApp();
  const team = app.team!;
  const navigate = useNavigate();
  const today = todayISO();
  const linked = !!team.calendar_url || !!team.community_id || !!team.file_events;
  const [events, setEvents] = useState<ScheduleEvent[]>(() => (linked ? lastEvents.get(team.id) ?? [] : []));
  const [error, setError] = useState('');
  // Whether the team's calendar has been read yet, so an empty schedule is not announced too soon.
  // Until it has, nothing is drawn: the plans alone would put an older practice up as the latest thing.
  const [read, setRead] = useState(() => !linked || lastEvents.has(team.id));
  // The games that have been scored to the end, by their plan: the result goes on their cards.
  const [results, setResults] = useState<Map<number, RecordGame>>(new Map());
  useEffect(() => {
    let alive = true;
    api
      .teamRecord(team.id)
      .then((r) => alive && setResults(new Map(r.games.map((g) => [g.plan_id, g]))))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [team.id, plans]);
  // The games that have saved video, by their plan: marked on their lines.
  const [filmed, setFilmed] = useState<Set<number>>(new Set());
  /** Whether this person may broadcast the team's games: the big card of a game then has a button for it. */
  const [mayBroadcast, setMayBroadcast] = useState(false);
  useEffect(() => {
    let alive = true;
    api
      .streams(team.id)
      .then((r) => alive && (setFilmed(new Set(r.saved.map((s) => s.plan_id).filter((n): n is number => !!n))), setMayBroadcast(r.can.broadcast)))
      .catch(() => alive && (setFilmed(new Set()), setMayBroadcast(false)));
    return () => {
      alive = false;
    };
  }, [team.id]);
  /** A mark for a game that has video. Not a link: the line it sits on is already one. */
  const video = (e: Entry) =>
    e.plan && filmed.has(e.plan.id) ? (
      <span className="has-video" role="img" title="This game has video" aria-label="This game has video">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.800" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4.500 7h9a1.500 1.500 0 0 1 1.500 1.500v7a1.500 1.500 0 0 1-1.500 1.500h-9A1.500 1.500 0 0 1 3 15.500v-7A1.500 1.500 0 0 1 4.500 7ZM15 10.500l5-2.500v8l-5-2.500" />
        </svg>
      </span>
    ) : null;
  /** "W 36-27" for a game whose scoring is finished, or nothing. */
  const result = (e: Entry) => {
    const g = e.plan ? results.get(e.plan.id) : undefined;
    if (!g) return null;
    const won = g.us > g.them;
    const lost = g.us < g.them;
    return (
      <span className={`tl-result ${won ? 'w' : lost ? 'l' : ''}`} role="img" aria-label={`${won ? 'Won' : lost ? 'Lost' : 'Tied'} ${g.us} to ${g.them}`}>
        <b>{won ? 'W' : lost ? 'L' : 'T'}</b> {g.us}–{g.them}
      </span>
    );
  };

  useEffect(() => {
    if (!team.calendar_url && !team.community_id && !team.file_events) {
      setEvents([]);
      setRead(true);
      return;
    }
    const kept = lastEvents.get(team.id);
    setEvents(kept ?? []);
    setRead(!!kept);
    let alive = true;
    // The events as they were when the calendar was last read. It is read again only from the Practices page, when asked.
    api
      .events(team.id, '2000-01-01')
      .then((ev) => {
        lastEvents.set(team.id, ev);
        if (alive) setEvents(ev);
      })
      .catch((e) => alive && setError((e as Error).message))
      .finally(() => alive && setRead(true));
    return () => {
      alive = false;
    };
    // Only when the team or its link changes, not on every sync timestamp update.
  }, [team.id, team.calendar_url, team.community_id, team.file_events]);

  // Blank plans left behind for today or earlier get no card, so "next up" is the next real event.
  const entries = useMemo(() => withoutDuplicateBlanks(buildSchedule(plans, events).filter((e) => !isStrayBlank(e, today))), [plans, events, today]);
  // Nothing on the schedule at all, once the calendar has had its say.
  const nothing = read && entries.length === 0;
  useEffect(() => onEmpty?.(nothing), [nothing]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Opens the thing's plan, making it first for something that so far is only on the calendar. `video` goes straight to a game's broadcast. */
  const planEvent = async (e: Entry, video = false) => {
    try {
      const p = e.plan ?? (await api.createPlan({ team_id: team.id, kind: 'practice', title: e.kind === 'game' ? e.title : 'Practice', is_game: e.kind === 'game', date: e.date, start_time: e.time || undefined, location: e.location, event_id: e.event?.id }));
      if (video) navigate(`/plans/${p.id}?view=broadcast`);
      else navigate(`/plans/${p.id}`, { state: { fresh: true } });
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const timeRange = (e: Entry) => {
    if (e.plan) {
      const m = planMinutes(e.plan);
      const start = parseClock(e.plan.start_time);
      return `${fmtClock(start)} - ${fmtClock(start + m.work + m.breaks)}`;
    }
    if (!e.time) return 'All day';
    const start = fmtClock(parseClock(e.time));
    return e.event?.end_time ? `${start} - ${fmtClock(parseClock(e.event.end_time))}` : start;
  };
  // Whether there is a usable plan behind this entry. Shown as a badge so a gap is hard to miss.
  const planState = (e: Entry) => {
    const ready = !!e.plan && planFilled(e.plan);
    // A game is a game whether or not anything has been written for it: an empty game plan is not a gap to point at.
    if (!ready && e.plan && e.kind === 'game') return null;
    return (
      <span className={`plan-state ${ready ? 'ready' : 'missing'}`}>
        <span aria-hidden="true">{ready ? '✓' : '!'}</span>
        {ready ? 'Planned' : e.plan ? 'Plan is empty' : 'No plan yet'}
      </span>
    );
  };

  return (
    <>
      {error && <p className="error">{error}</p>}
      {nothing && empty}
      {/* The room the board will take, held while the calendar is read, so the page does not jump. */}
      {!read && <div className="tl-wait" aria-busy="true" />}
      {/* The same board the team's parents, family and friends have at the top of their page. Here a line opens a plan to work on, or starts one. */}
      <NextUpBoard
        entries={read ? entries.map((e) => ({ ...e, time: timeRange(e), src: e })) : []}
        today={today}
        sport={app.sportShown}
        // A game scored to the end shows how it went, in place of whether it was planned.
        state={(e) => (
          <span className="tl-marks">
            {/* Only on a phone, where the kind is not shown on a line. */}
            {video(e.src)}
            {result(e.src) ?? planState(e.src)}
          </span>
        )}
        mark={(e) => video(e.src)}
        note={(e) => {
          const plan = e.src.plan;
          if (!plan) return null;
          // An empty plan says nothing here: the pill under it already says so.
          if (!planFilled(plan) && (plan.is_game || plan.items.length === 0)) return null;
          const mins = planMinutes(plan, new Set(tags.map((t) => t.id)));
          return (
            <div className="muted small">
              {plan.is_game
                ? [plan.game?.opponent && `${plan.game.side === 'away' ? 'at' : 'vs.'} ${plan.game.opponent}`, 'Game plan started'].filter(Boolean).join(' · ')
                : `${plan.items.filter((it) => it.kind === 'item').length} items · ${fmtDuration(mins.work + mins.breaks)}`}
            </div>
          );
        }}
        actions={(e) => (
          <>
            {e.src.plan ? (
            <>
              <Link className="btn primary" to={`/plans/${e.src.plan.id}`}>
                {e.src.plan.is_game ? 'Open game plan' : 'Open practice'}
              </Link>
              <SchedulePreview plan={e.src.plan} />
              <Link className="btn tl-ico" to={`/plans/${e.src.plan.id}/print`} title="Print" aria-label="Print">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M7 9V4h10v5M7 17H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2M7 14h10v6H7Z" />
                </svg>
              </Link>
            </>
          ) : (
            <button className="btn primary tl-plan" onClick={() => planEvent(e.src)}>
              {e.kind === 'game' ? 'Plan this game' : e.kind === 'practice' ? 'Plan this practice' : 'Plan this event'}
            </button>
            )}
            {/* A game still to come, for someone who may broadcast it: straight to its video. */}
            {mayBroadcast && e.kind === 'game' && e.src.date >= today && (
              <button type="button" className="btn cast-btn tl-ico" title="Broadcast this game" aria-label="Broadcast this game" onClick={() => planEvent(e.src, true)}>
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8.100 15.900a5.500 5.500 0 0 1 0-7.800M15.900 8.100a5.500 5.500 0 0 1 0 7.800M5.300 18.700a9.500 9.500 0 0 1 0-13.400M18.700 5.300a9.500 9.500 0 0 1 0 13.400" />
                </svg>
              </button>
            )}
          </>
        )}
        way={(e) => (e.src.plan ? { to: `/plans/${e.src.plan.id}`, title: e.kind === 'game' ? 'Open this game' : e.kind === 'practice' ? 'Open this practice' : 'Open this plan' } : { onClick: () => planEvent(e.src), title: `Plan this ${e.kind === 'game' ? 'game' : e.kind === 'practice' ? 'practice' : 'event'}` })}
        fullSchedule={{ to: '/practices' }}
      />
    </>
  );
}
