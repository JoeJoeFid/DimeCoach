import PageTitle from '../components/PageTitle';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, type AwayTime, type RecordGame } from '../api';
import { AwaySide, awayOn, awaySpan } from '../components/Away';
import { useApp } from '../App';
import type { Plan, PlanKind, PlanSummary, ScheduleEvent } from '../types';
import { fmtClock, fmtDateShort, fmtDuration, fmtSynced, parseClock, planMinutes, todayISO } from '../util';
import { buildSchedule, clashWords, keepsEvent, overlapsOf, nextEntry, planStateOf, type ScheduleEntry } from '../schedule';
import { Modal, MoreMenu, type MenuItem } from '../components/bits';
import CalendarSubscribe from '../components/CalendarSubscribe';
import { confirmDialog } from '../components/dialogs';
import { deleteLater, useCompletedDeletes, usePendingDeletes } from '../components/toasts';
import PlanCalendar, { Peek } from '../components/PlanCalendar';
import { ScheduleShell } from '../components/ScheduleShell';
import { HomeworkCards } from '../components/Browsers';
import { CommunityPicker, ShareDialog } from '../components/community';
import { LeagueScore } from '../components/LeagueScore';

type View = 'list' | 'calendar';
// Small line drawings used in the rows.
const icons = {
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7.500V12l3 2',
  pin: 'M12 21s6.500-5.600 6.500-11A6.500 6.500 0 0 0 5.500 10c0 5.400 6.500 11 6.500 11ZM12 12.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  alert: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7.500v5.500M12 16.300v.200',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0zM8 5.500H5.500v1.500A2.500 2.500 0 0 0 8 9.500M16 5.500h2.500v1.500a2.500 2.500 0 0 1-2.500 2.500M12 13v4M8.500 20h7M9.500 17h5',
  flag: 'M6 3v18M6 4.500h12l-3 3.500 3 3.500H6',
  chevron: 'M6 9.500l6 6 6-6',
  video: 'M4.500 7h9a1.500 1.500 0 0 1 1.500 1.500v7a1.500 1.500 0 0 1-1.500 1.500h-9A1.500 1.500 0 0 1 3 15.500v-7A1.500 1.500 0 0 1 4.500 7ZM15 10.500l5-2.500v8l-5-2.500',
};
const Icon = ({ d }: { d: string }) => (
  <svg className="ps-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.800" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const VIEW_KEY = 'pp.practicesView';
const AFTER_UNDO = 'After the few seconds given to undo it, this cannot be undone.';
const savedView = (): View => {
  try {
    return localStorage.getItem(VIEW_KEY) === 'calendar' ? 'calendar' : 'list';
  } catch {
    return 'list';
  }
};

/**
 * Every practice (or homework sheet) for the team in one list, oldest at the top. For practices the
 * list also carries the team calendar, so games and practices that have no plan yet show in place.
 */
export default function Plans({ kind }: { kind: PlanKind }) {
  const { team, sportTags, user, reload, can } = useApp();
  const navigate = useNavigate();
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [events, setEvents] = useState<ScheduleEvent[]>([]);
  /** What guardians have said about who can come, and the thing on the schedule whose answers are being read. */
  const [answers, setAnswers] = useState<Awaited<ReturnType<typeof api.teamAvailability>>['marks']>([]);
  const [reading, setReading] = useState<{ title: string; marks: typeof answers } | null>(null);
  /** The days players are away, and the coach's own children on the team. */
  const [away, setAway] = useState<AwayTime[]>([]);
  const [kids, setKids] = useState<{ id: number; name: string }[]>([]);
  const [templates, setTemplates] = useState<PlanSummary[]>([]);
  /** What was taken off the schedule here and is still on the team calendar, and whether the list of it is open. */
  const [hidden, setHidden] = useState<ScheduleEvent[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [error, setError] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [fromCommunity, setFromCommunity] = useState(false);
  const [sharing, setSharing] = useState<Plan | null>(null);
  // The practice whose summary is showing, and where on the screen it goes.
  const [summary, setSummary] = useState<{ entry: ScheduleEntry; left: number; right: number; top: number } | null>(null);
  // It goes away on a click anywhere else, on Escape, and when the page moves under it.
  useEffect(() => {
    if (!summary) return;
    const away = (ev: Event) => !(ev.target as HTMLElement).closest?.('.ps-summary') && setSummary(null);
    const esc = (ev: KeyboardEvent) => ev.key === 'Escape' && setSummary(null);
    const moved = () => setSummary(null);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    window.addEventListener('scroll', moved, true);
    window.addEventListener('resize', moved);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
      window.removeEventListener('scroll', moved, true);
      window.removeEventListener('resize', moved);
    };
  }, [summary]);
  // A link can ask for the calendar outright, as "View calendar" on the dashboard does.
  const [view, setView] = useState<View>(() => (new URLSearchParams(window.location.search).get('view') === 'calendar' ? 'calendar' : savedView()));
  // Homework sheets are not tied to dates the same way, so only practices get the calendar.
  const calendar = kind === 'practice' && view === 'calendar';
  const chooseView = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      // The choice still holds for this visit.
    }
  };
  const noun = kind === 'practice' ? 'practice' : 'homework sheet';
  const teamId = team!.id;
  const hasCalendar = kind === 'practice' && !!team!.calendar_url;
  // A team that belongs to an organization has its league games on its calendar, linked or not.
  const hasEvents = hasCalendar || (kind === 'practice' && (!!team!.community_id || !!team!.file_events));
  /** Whether any practice or game has been made here yet. */
  const built = (plans || []).some((p) => !p.is_template);

  // Homework says who it is for by name, so the roster is read for it.
  const [roster, setRoster] = useState<Map<number, string>>(new Map());
  useEffect(() => {
    if (kind !== 'homework') return;
    api.players(teamId).then((list) => setRoster(new Map(list.map((p) => [p.id, p.name]))), () => {});
  }, [teamId, kind]);
  // The games scored to the end, by their plan: how each went is put on its line.
  const [results, setResults] = useState<Map<number, RecordGame>>(new Map());
  // The games that have saved video, by their plan: marked on their line.
  const [filmed, setFilmed] = useState<Set<number>>(new Set());
  const load = useCallback(async () => {
    api.teamRecord(teamId).then((r) => setResults(new Map(r.games.map((g) => [g.plan_id, g]))), () => {});
    if (kind === 'practice') api.streams(teamId).then((r) => setFilmed(new Set(r.saved.map((s) => s.plan_id).filter((n): n is number => !!n))), () => setFilmed(new Set()));
    try {
      const [p, t, ev] = await Promise.all([
        api.plansFull(teamId, kind),
        api.plans(teamId, kind, true),
        hasEvents ? api.events(teamId, '2000-01-01') : Promise.resolve([]),
      ]);
      setPlans(p);
      setTemplates(t);
      setEvents(ev);
      if (hasCalendar) api.hiddenEvents(teamId).then(setHidden, () => setHidden([]));
      else setHidden([]);
      api.teamAvailability(teamId).then(
        (r) => {
          setAnswers(r.marks);
          setAway(r.away);
          setKids(r.kids);
        },
        () => setAnswers([]),
      );
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [teamId, kind, hasCalendar, hasEvents]);

  const sync = useCallback(async () => {
    setSyncing(true);
    try {
      await api.syncCalendar(teamId);
      await Promise.all([load(), reload()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSyncing(false);
    }
  }, [teamId, load, reload]);

  useEffect(() => {
    setPlans(null);
    load();
    // The team calendar is only read again when the coach asks: see the status line at the top of the page.
    // Only when the team, the kind of plan or the calendar link changes.
  }, [teamId, kind, hasCalendar]);

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const today = todayISO();
  const tagIds = useMemo(() => new Set(sportTags.map((t) => t.id)), [sportTags]);
  // Something just deleted is left out straight away, though it can still be undone for a few seconds.
  const gone = usePendingDeletes();
  // A practice deleted from its own page is gone for real once the time to undo runs out: read the list again then.
  const deletes = useCompletedDeletes();
  useEffect(() => {
    if (deletes > 0) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deletes]);
  const entries = useMemo(() => buildSchedule((plans || []).filter((p) => !gone.has(`plan:${p.id}`)), events.filter((ev) => !gone.has(`event:${ev.id}`))), [plans, events, gone]);
  const clashes = useMemo(() => (kind === 'practice' ? overlapsOf(entries) : new Map<string, ScheduleEntry[]>()), [kind, entries]);
  const next = useMemo(() => nextEntry(entries, today), [entries, today]);
  const shownTemplates = templates.filter((t) => !gone.has(`plan:${t.id}`));

  // Open the page with what is coming up in the middle of the screen: the past above it, the rest
  // of the season below. Clicking the menu link again while here brings it back to the middle.
  const nextRow = useRef<HTMLLIElement>(null);
  const lastRow = useRef<HTMLLIElement>(null);
  const snapped = useRef('');
  const visit = useLocation().key;
  useEffect(() => {
    const where = `${teamId}:${kind}:${calendar}:${visit}`;
    if (plans === null || calendar || snapped.current === where) return;
    snapped.current = where;
    // Open with what is coming up in the middle of the screen.
    requestAnimationFrame(() => requestAnimationFrame(() => (nextRow.current ?? lastRow.current)?.scrollIntoView({ block: 'center' })));
  }, [plans, teamId, kind, entries, calendar, visit]);

  const create = (fromPlanId?: number, replace = false) =>
    act(async () => {
      const last = plans?.[0];
      // Always something new, starting on today's date. One on the team calendar is planned from its own line.
      const p = await api.createPlan({
        team_id: teamId,
        kind,
        title: kind === 'practice' ? 'Practice' : 'Homework',
        date: today,
        start_time: fromPlanId ? undefined : last?.start_time || undefined,
        location: fromPlanId ? undefined : last?.location,
        from_plan_id: fromPlanId,
      });
      // Started blank, it is not kept unless something about it is changed (PlanEditor).
      navigate(`/plans/${p.id}`, { replace, state: fromPlanId ? null : { fresh: true } });
    });
  // "Plan a practice" on the dashboard lands here asking for a new one: start it as soon as the
  // schedule is known, and take this stop out of the history so Back returns to the dashboard.
  const [params] = useSearchParams();
  const wantsNew = kind === 'practice' && params.get('new') === '1';
  const started = useRef(false);
  useEffect(() => {
    if (!wantsNew || plans === null || started.current) return;
    started.current = true;
    create(undefined, true);
  }, [wantsNew, plans]);
  const planEvent = (e: ScheduleEntry) =>
    act(async () => {
      const p = await api.createPlan({
        team_id: teamId,
        kind: 'practice',
        title: e.kind === 'game' ? e.title : 'Practice',
        is_game: e.kind === 'game',
        date: e.date,
        start_time: e.time || undefined,
        location: e.location,
        event_id: e.event?.id,
      });
      navigate(`/plans/${p.id}`, { state: { fresh: true } });
    });
  /** From the calendar: start the plan for a calendar event, after asking, since a click there is easy to make by accident. */
  const planFromCalendar = async (e: ScheduleEntry) => {
    const what = e.kind === 'game' ? 'game' : 'practice';
    if (!(await confirmDialog({ title: `Plan this ${what}?`, body: `${e.title} on ${fmtDateShort(e.date)} has no plan yet. This starts one.`, confirmLabel: `Plan ${what}` }))) return;
    planEvent(e);
  };
  const createOn = (date: string) =>
    act(async () => {
      const last = plans?.[0];
      const p = await api.createPlan({ team_id: teamId, kind: 'practice', title: 'Practice', date, start_time: last?.start_time || undefined, location: last?.location });
      navigate(`/plans/${p.id}`, { state: { fresh: true } });
    });
  const duplicate = (p: Plan) =>
    act(async () => {
      const copy = await api.createPlan({ team_id: teamId, from_plan_id: p.id, date: today });
      navigate(`/plans/${copy.id}`);
    });
  /** `onCalendar`: it came from the team calendar, and comes off the schedule here along with its plan. */
  const remove = (p: PlanSummary, what: string, onCalendar = false) =>
    act(async () => {
      if (!(await confirmDialog({ title: `Delete this ${what}?`, body: onCalendar ? `It comes off the schedule here, with its plan. It stays on the team calendar it came from, and can be put back from the top of this page. The plan itself cannot be brought back after the few seconds given to undo it.` : 'This cannot be undone.', confirmLabel: 'Delete', danger: true }))) return;
      deleteLater({ key: `plan:${p.id}`, message: `Deleted the ${what}.`, run: () => api.deletePlan(p.id, onCalendar), done: load, failed: setError });
    });
  /** Something on the team calendar with no plan yet: taken off the schedule here. */
  const removeEvent = (e: ScheduleEntry) =>
    act(async () => {
      const ev = e.event!;
      const what = e.kind === 'game' ? 'game' : e.kind === 'other' ? 'event' : 'practice';
      if (!(await confirmDialog({ title: `Delete this ${what}?`, body: `${e.title} on ${fmtDateShort(e.date)} comes off the schedule here. It stays on the team calendar it came from${hasCalendar && !ev.uid?.startsWith('file-') ? ', and can be put back from the top of this page.' : `. ${AFTER_UNDO}`}`, confirmLabel: 'Delete', danger: true }))) return;
      deleteLater({ key: `event:${ev.id}`, message: `Deleted the ${what}.`, run: () => api.deleteEvent(teamId, ev.id), done: load, failed: setError });
    });

  /** Puts something from the team calendar back on the schedule. The list closes once there is nothing left in it. */
  const restore = (list: ScheduleEvent[]) =>
    act(async () => {
      await api.restoreEvents(teamId, list.map((ev) => ev.id));
      if (list.length === hidden.length) setShowHidden(false);
      await load();
    });

  /** Who a homework sheet is for, in words. */
  const whoOf = (p: Plan) => {
    const names = p.assigned.map((id) => roster.get(id)).filter(Boolean) as string[];
    return p.assigned.length === 0 ? 'Whole team' : names.length === 0 ? `${p.assigned.length} ${p.assigned.length === 1 ? 'player' : 'players'}` : names.length <= 3 ? names.join(', ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
  };

  const row = (e: ScheduleEntry, i: number) => {
    const p = e.plan;
    const done = e.date < today;
    const isNext = e.key === next?.key;
    const state = planStateOf(e);
    const mins = p ? planMinutes(p, tagIds) : null;
    const total = mins ? mins.work + mins.breaks : 0;
    const start = parseClock(p ? p.start_time : e.time || '00:00');
    const when = p
      ? kind === 'practice'
        ? p.start_time
          ? // With nothing in it yet, there is no saying when it ends.
            total > 0
            ? `${fmtClock(start)} - ${fmtClock(start + total)}`
            : fmtClock(start)
          : 'All day'
        : ''
      : !e.time
        ? 'All day'
        : e.event?.end_time
          ? `${fmtClock(start)} - ${fmtClock(parseClock(e.event.end_time))}`
          : fmtClock(start);

    const d = new Date(`${e.date}T12:00:00`);
    const count = p ? p.items.filter((it) => it.kind === 'item').length : 0;
    // What the pill on the right says: a game is a game; otherwise how far along the plan is.
    const pill =
      e.kind === 'game' ? { cls: 'game', icon: icons.trophy, text: 'Game' } : e.kind === 'other' && !p ? { cls: 'event', icon: icons.flag, text: 'Event' } : state === 'ready' ? { cls: 'planned', icon: icons.check, text: 'Planned' } : state === 'empty' ? { cls: 'todo', icon: icons.alert, text: 'Empty' } : { cls: 'todo', icon: icons.alert, text: 'Empty' };
    const more: MenuItem[] = p
      ? [
          { label: 'Print', onSelect: () => navigate(`/plans/${p.id}/print`) },
          { label: 'Share', onSelect: () => setSharing(p) },
          ...(kind === 'practice' && user.can_import ? [{ label: 'Import an old plan into it', onSelect: () => navigate(`/plans/${p.id}?import=1`) }] : []),
          { label: 'Duplicate', onSelect: () => duplicate(p) },
          // For one that was started from a calendar event and turned into something else.
          ...(e.event && !e.event.official && !e.event.gone ? [{ label: 'Separate from the team calendar', onSelect: () => act(() => api.separatePlan(p.id).then(load)) }] : []),
          { label: 'Delete', onSelect: () => remove(p, e.kind === 'game' ? 'game' : noun, !!e.event && keepsEvent(p, e.event) && !e.event.official && !e.event.gone), danger: true },
        ]
      : // Nothing is written for it yet: opening it starts its plan.
        [
          { label: e.kind === 'game' ? 'Plan this game' : e.kind === 'other' ? 'Plan this event' : 'Plan this practice', onSelect: () => planEvent(e) },
          // A game set by the organization is not the team's to delete, and one the calendar dropped has its own way out, added below.
          ...(e.event && !e.event.official && !e.event.gone ? [{ label: 'Delete', onSelect: () => removeEvent(e), danger: true }] : []),
        ];
    // Kept as it is here because someone worked on it, while the team calendar moved on.
    const ev = e.event;
    const said = ev?.calendar_now;
    // What the team calendar says about this line. For a planned line that is its calendar event,
    // since the line itself shows the plan's own date and time. Only a difference from what the
    // line shows is worth saying.
    const cal = ev && !ev.official && !ev.gone ? (said ?? (p ? ev : null)) : null;
    const whenDiffers = !!cal && (cal.date !== e.date || (!!cal.start_time && cal.start_time !== (e.time || '')));
    const placeDiffers = !!said && said.location !== ev!.location;
    const titleDiffers = !!said && !p && said.title !== ev!.title;
    const now = whenDiffers || placeDiffers || titleDiffers ? cal : null;
    if (ev && (ev.gone || (said && now)))
      more.unshift({
        label: ev.gone ? 'Remove it here too' : 'Use the team calendar’s version',
        onSelect: () => act(() => api.followEvent(teamId, ev.id).then(load)),
      });

    return (
      <li
        key={e.key}
        ref={isNext ? nextRow : i === entries.length - 1 ? lastRow : undefined}
        className={`plan-row ps-row ${done ? 'done' : ''} ${isNext ? 'next' : ''}`}
        aria-current={isNext ? 'true' : undefined}
      >
        <span className="ps-date">
          <span className="ps-dow">{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>
          <strong>{d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</strong>
          {isNext && <span className="tl-flag">{e.date === today ? 'Today' : 'Next up'}</span>}
        </span>
        <span className="ps-main">
          {p ? (
            <Link to={`/plans/${p.id}`} className="ps-title plan-main">
              {p.title || 'Untitled'}
            </Link>
          ) : (
            // One with no plan yet reads and opens like any other: opening it starts its plan.
            <button type="button" className="ps-title plan-main ps-title-btn" onClick={() => planEvent(e)}>
              {e.title}
            </button>
          )}
          {!!e.event?.official && <span className="kind league" title="Set by your organization. It changes there, not here.">Division game</span>}
          {!!ev?.gone && (
            <span className="kind warn" title="It was worked on in Dime Coach, so it is kept. To drop it, choose “Remove it here too” under the three dots.">
              No longer on the team calendar
            </span>
          )}
          {now && !ev?.gone && (
            <span
              className="kind warn"
              title={
                said
                  ? 'It was worked on in Dime Coach, so it is kept as it is. To take the change, choose “Use the team calendar’s version” under the three dots.'
                  : 'This plan’s date or start time is not what the team calendar says. Open it to change its time, or leave it if that is what you want.'
              }
            >
              Team calendar {said ? 'now ' : ''}says {[whenDiffers ? `${fmtDateShort(now.date)}${now.start_time ? `, ${fmtClock(parseClock(now.start_time))}` : ''}` : '', placeDiffers ? now.location.split('\n')[0] || 'no place' : '', titleDiffers ? `“${now.title}”` : ''].filter(Boolean).join(' · ')}
            </span>
          )}
          {clashes.has(e.key) && (
            <span className="ps-clash" title="Both stay on the schedule. Change the time of one, or leave them if that is what you want.">
              {clashWords(e, clashes.get(e.key)!)}
            </span>
          )}
          <span className="ps-meta">
            {when && (
              <span>
                <Icon d={icons.clock} />
                {when}
              </span>
            )}
            {p && kind === 'practice' && total > 0 && <span className="ps-dot">{fmtDuration(total)}</span>}
            {e.location && (
              <span className="ps-place">
                <Icon d={icons.pin} />
                {e.location.split('\n')[0]}
              </span>
            )}
            {p && (
              <span className="ps-dot">
                {count} item{count === 1 ? '' : 's'}
              </span>
            )}
          </span>
        </span>
        <span className="ps-pills">
          {/* What guardians have said about who can come. */}
          {(() => {
            const marks = answers.filter((m) => (p && m.key === `p${p.id}`) || (e.event && m.key === `e${e.event.id}`));
            // A player away that day, with nothing said about this one thing, is out.
            for (const a of away)
              if (awayOn([a], a.player_id, e.date) && !marks.some((m) => m.player_id === a.player_id))
                marks.push({ key: '', player_id: a.player_id, player: a.player, status: 'out', note: [`Away ${awaySpan(a)}`, a.note].filter(Boolean).join(': '), by: a.by, at: '' });
            if (!marks.length) return null;
            const ins = marks.filter((m) => m.status === 'in').length;
            return (
              <button type="button" className="btn small ps-avail" onClick={() => setReading({ title: p?.title || e.title, marks })} title="What guardians have said about who can come">
                {ins} in · {marks.length - ins} out
              </button>
            );
          })()}
          {/* A division game: its score as the division has it, and submitting one. */}
          {e.event?.league && team && <LeagueScore league={e.event.league} teamId={team.id} onDone={load} />}
          {/* A game scored to the end: won or lost, and the score, before the pill. */}
          {(() => {
            const g = p ? results.get(p.id) : undefined;
            if (!g) return null;
            const won = g.us > g.them;
            const lost = g.us < g.them;
            return (
              <span className={`tl-result ${won ? 'w' : lost ? 'l' : ''}`} role="img" aria-label={`${won ? 'Won' : lost ? 'Lost' : 'Tied'} ${g.us} to ${g.them}`}>
                <b>{won ? 'W' : lost ? 'L' : 'T'}</b> {g.us}–{g.them}
              </span>
            );
          })()}
          <span className="ps-kind">
            {p && filmed.has(p.id) && (
              <Link to={`/plans/${p.id}?view=video`} className="has-video" title="This game has video. Open it." aria-label="This game has video. Open it.">
                <Icon d={icons.video} />
              </Link>
            )}
            <span className={`ps-pill ${pill.cls}`}>
              <Icon d={pill.icon} />
              {pill.text}
            </span>
          </span>
        </span>
        <span className="ps-actions">
          {
            <button
              type="button"
              className="btn icon-btn ps-summary"
              aria-label={`Summary of ${p?.title || e.title || 'this plan'}`}
              aria-expanded={summary?.entry.key === e.key}
              title="Summary: what is in it, and where the time goes"
            onClick={(ev) => {
              if (summary?.entry.key === e.key) return setSummary(null);
              const r = ev.currentTarget.getBoundingClientRect();
              // The summary puts itself beside the button, and keeps itself on the screen.
              setSummary({ entry: e, left: r.left, right: r.right, top: r.top - 8 });
            }}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.800" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M6.500 3.500h11v17h-11zM9.500 8h5M9.500 12h5M9.500 16h3" />
              </svg>
            </button>
          }
          {p ? (
            <Link className="btn primary ps-view" to={`/plans/${p.id}`}>
              View
            </Link>
          ) : (
            <button className="btn primary ps-view" title="Nothing is planned for it yet. Opening it starts its plan." onClick={() => planEvent(e)}>
              View
            </button>
          )}
          <MoreMenu items={more} label={`More for ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`} />
        </span>
      </li>
    );
  };

  // --- Everything in date order, a heading for each month and each week inside it ---
  // How tall the part that stays at the top is, so a month jumped to lands under it and not behind it.
  const stickyHead = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = stickyHead.current;
    if (!el) return;
    const set = () => el.parentElement?.style.setProperty('--ps-sticky-h', `${el.offsetHeight}px`);
    set();
    const watch = new ResizeObserver(set);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  /** The calendar offer, for a team with no calendar linked. It shrinks to one line once a practice has been built. */
  const calendarOffer = kind === 'practice' && !hasCalendar && plans !== null && (
    <section className={`start-cal ${built ? 'compact' : ''}`} aria-label="Bring in your schedule">
      <span className="start-cal-art" aria-hidden="true">
        <svg viewBox="0 0 24 24" width={built ? 18 : 30} height={built ? 18 : 30} fill="none" stroke="currentColor" strokeWidth="1.700" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 6h14v14H5ZM5 10h14M9 3.500V7M15 3.500V7M8.500 14.500l2.300 2.300 4.700-4.700" />
        </svg>
      </span>
      {built ? (
        <p>
          <strong>Use GameChanger, TeamSnap or another team app?</strong> Link its calendar to see upcoming games and practices in this list.
        </p>
      ) : (
        <div>
          <h2>Already have your schedule in a team app?</h2>
          <p>Link your GameChanger, TeamSnap, SportsEngine or Google calendar to see upcoming games and practices in this list, ready to plan.</p>
        </div>
      )}
      <Link className={`btn ${built ? 'small' : 'primary'}`} to="/teams?tab=schedule">
        Link your team calendar
      </Link>
    </section>
  );
  const nothingYet = (
    <div className="empty">
      <h2>No {kind === 'practice' ? 'practices' : 'homework'} yet</h2>
      <p>{kind === 'practice' ? 'Build your first practice schedule. Times fill in automatically as you add items.' : 'Build a workout or homework sheet to send home with players.'}</p>
      <button className="btn primary" onClick={() => create()}>
        + New {noun}
      </button>
    </div>
  );
  const templateList = shownTemplates.length > 0 && (
    <>
      <h2 className="section-title">Templates</h2>
      <ul className="plan-list">
        {shownTemplates.map((t) => (
          <li key={t.id} className="plan-row">
            <Link to={`/plans/${t.id}`} className="plan-main">
              <span className="plan-title">{t.title || 'Untitled template'}</span>
            </Link>
            <span className="row-actions">
              <button className="btn small" onClick={() => create(t.id)}>
                Use
              </button>
              <Link className="btn small" to={`/plans/${t.id}`}>
                Edit
              </Link>
              <button className="btn small danger" onClick={() => remove(t, 'template')}>
                Delete
              </button>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
  const addMenu: MenuItem[] = [
    ...shownTemplates.map((t) => ({ label: `From template: ${t.title || 'Untitled'}`, onSelect: () => create(t.id) })),
    ...(kind === 'practice' ? [{ label: 'From a community', onSelect: () => setFromCommunity(true) }] : []),
    ...(kind === 'practice' && user.can_import ? [{ label: 'Import old plans', onSelect: () => navigate('/import') }] : []),
  ];

  return (
    <div className={`page ${calendar ? '' : 'plans-page'}`}>
      {/* The heading stays at the top while the list scrolls under it: the page's name, and the button that adds. */}
      <div className="ps-sticky" ref={stickyHead}>
      <div className="page-head ps-head">
        <div>
          <PageTitle
            about={
              kind === 'practice'
                ? { tour: 'schedule', lead: 'Every practice and game for this team.', points: ['Plan a practice minute by minute, or set up a game.', 'Open a game to plan it, keep score, or broadcast it.', 'See it as a list or as a calendar.'] }
                : { tour: 'homework', lead: 'Work for players to do away from practice.', points: ['Put homework together the way a practice is put together.', 'Parents and players see it on the team’s page.'] }
            }
            // When the team's calendar was last brought in, with the button that brings it in again.
            beside={
              hasCalendar && (
                <span className="cal-pill muted small" role="status" title="Games and practices from GameChanger or your team app. They are not updated on their own: press the arrows to bring in changes.">
                  <span>{syncing ? 'Updating the team calendar…' : `Team calendar synced ${fmtSynced(team!.calendar_synced_at)}`}</span>
                  <button type="button" className="btn small cal-resync" onClick={sync} disabled={syncing} aria-label="Re-sync the team calendar" title="Re-sync">
                    <svg className={`sync-icon ${syncing ? 'spin' : ''}`} viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M20 11a8 8 0 0 0-14.300-4.500L4 8.500M4 4v4.500h4.500M4 13a8 8 0 0 0 14.300 4.500L20 15.500M20 20v-4.500h-4.500" />
                    </svg>
                  </button>
                  {hidden.length > 0 && (
                    <button type="button" className="link cal-hidden" onClick={() => setShowHidden(true)} title="On your team calendar, and taken off the schedule here">
                      {hidden.length} hidden
                    </button>
                  )}
                </span>
              )
            }
          >
            {kind === 'practice' ? 'Schedule' : 'Homework'}
          </PageTitle>
        </div>
        <div className="head-actions">
          {/* With no other way to add one, it is a plain button and not half of a split one. */}
          <div className={addMenu.length ? 'split-btn' : ''}>
            <button className="btn primary" onClick={() => create()}>
              + Add {kind === 'practice' ? 'event' : 'homework'}
            </button>
            {addMenu.length > 0 && <MoreMenu items={addMenu} label={`More ways to add a ${noun}`} caret />}
          </div>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {summary && <Peek clash={clashes.get(summary.entry.key)} entry={summary.entry} at={summary} today={todayISO()} />}
      {showHidden && (
        <Modal title="Hidden from your team calendar" onClose={() => setShowHidden(false)}>
          <p className="muted">These are still on your team calendar, but were taken off the schedule here.{can('schedule') ? ' Restore one to see it on the schedule again.' : ''}</p>
          <ul className="cal-hidden-list">
            {hidden.map((ev) => (
              <li key={ev.id}>
                <span>
                  <strong>{ev.title || 'Untitled'}</strong>
                  <span className="muted small">
                    {fmtDateShort(ev.date)}
                    {ev.start_time ? `, ${fmtClock(parseClock(ev.start_time))}` : ''}
                  </span>
                </span>
                {can('schedule') && (
                  <button type="button" className="btn small" onClick={() => restore([ev])}>
                    Restore
                  </button>
                )}
              </li>
            ))}
          </ul>
          {can('schedule') && hidden.length > 1 && (
            <button type="button" className="btn primary" onClick={() => restore(hidden)}>
              Restore all {hidden.length}
            </button>
          )}
        </Modal>
      )}
      {reading && (
        <Modal title={`Who can come: ${reading.title}`} onClose={() => setReading(null)}>
          <ul className="ps-answers">
            {[...reading.marks]
              .sort((a, b) => a.status.localeCompare(b.status) || a.player.localeCompare(b.player))
              .map((m) => (
                <li key={m.player_id}>
                  <span className={`kind ${m.status === 'in' ? '' : 'warn'}`}>{m.status === 'in' ? 'In' : 'Out'}</span>
                  <span>
                    <strong>{m.player}</strong>
                    {(m.note || m.by) && <span className="muted small">{[m.note, m.by ? `from ${m.by}` : ''].filter(Boolean).join(' · ')}</span>}
                  </span>
                </li>
              ))}
          </ul>
          <p className="muted small">Only players whose guardians have answered are listed.</p>
        </Modal>
      )}
      {sharing && <ShareDialog kind="plan" itemId={sharing.id} title={sharing.title || (kind === 'homework' ? 'Homework' : 'Practice')} onClose={() => setSharing(null)} />}
      {fromCommunity && <CommunityPicker kind="plan" onClose={() => setFromCommunity(false)} onAdded={(id) => navigate(`/plans/${id}`)} />}

      </div>
      {kind === 'practice' ? (
        // The same backbone the team's parents, family and friends see their schedule on. Here each line can be planned and changed.
        <ScheduleShell
          entries={entries}
          view={view}
          onView={chooseView}
          loading={plans === null}
          row={row}
          calendar={(list) => <PlanCalendar clashes={clashes} entries={list} today={today} nextKey={next?.key ?? null} onPlan={planFromCalendar} onAdd={createOn} />}
          empty={nothingYet}
          before={calendarOffer}
          after={templateList}
          side={
            <>
            {/* Who is away and when, as their guardians said. A coach with a child on the team says so here too. */}
            {(away.length > 0 || kids.length > 0) && <AwaySide teamId={teamId} players={kids} away={away} onChange={setAway} everyone />}
            <CalendarSubscribe team={teamId} coach />
            </>
          }
        />
      ) : (
        <>
          {plans === null ? (
            <p className="muted">Loading…</p>
          ) : entries.length === 0 ? (
            nothingYet
          ) : (
            // The same cards the team's parents, family and friends see homework on. Here a card leads to the sheet to change it.
            <HomeworkCards
              sheets={plans
                .filter((p) => !p.is_template)
                .map((p) => ({ src: p, id: p.id, title: p.title, date: p.date, due: p.due_date || '', about: p.notes, who: whoOf(p), items: p.items.filter((it) => it.kind === 'item').map((it) => it.title.trim() || 'Untitled') }))}
              today={today}
              href={(h) => `/plans/${h.id}`}
              emptyAbout="No description."
              more={(h) => [
                { label: 'Print', onSelect: () => navigate(`/plans/${h.id}/print`) },
                { label: 'Share', onSelect: () => setSharing(h.src) },
                { label: 'Duplicate', onSelect: () => duplicate(h.src) },
                { label: 'Delete', onSelect: () => remove(h.src, noun), danger: true },
              ]}
            />
          )}
          {templateList}
        </>
      )}
    </div>
  );
}
