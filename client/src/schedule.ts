// One timeline of a team's practices and calendar events, shared by the dashboard and the Practices page.
import type { Plan, ScheduleEvent } from './types';
import { gameHasContent } from './game';
import { fmtClock, parseClock, schedule } from './util';

/** Whether a plan has anything in it. For a game that means its game plan; for a practice, its items. */
export const planFilled = (p: Pick<Plan, 'items' | 'is_game' | 'game'>) => (p.items?.length ?? 0) > 0 || (!!p.is_game && gameHasContent(p.game));

export interface ScheduleEntry {
  key: string;
  date: string;
  time: string;
  kind: 'practice' | 'game' | 'other';
  title: string;
  location: string;
  /** The practice plan for this entry, if one exists. */
  plan?: Plan;
  /** The calendar event behind this entry, if it came from the team calendar. */
  event?: ScheduleEvent;
}

export const KIND_LABEL = { practice: 'Practice', game: 'Game', other: 'Event' } as const;

/**
 * Whether a plan is still the plan of the calendar event it was made for. The same rule as
 * `keepsEvent` in server/eventPlans.js, where the reasons are.
 */
export function keepsEvent(plan: Pick<Plan, 'event_uid' | 'date'>, ev: ScheduleEvent) {
  if (!plan.event_uid || plan.event_uid !== ev.uid) return false;
  if (ev.gone || ev.uid.startsWith('league-')) return true;
  return plan.date === ev.date || plan.date === ev.calendar_now?.date;
}

/** Plans and calendar events merged into date order. A calendar event with a plan made for it appears once, as the plan. Everything else is a line of its own: a day can hold any number of things. */
export function buildSchedule(plans: Plan[], events: ScheduleEvent[]): ScheduleEntry[] {
  const list: ScheduleEntry[] = plans
    .filter((p) => p.date)
    .map((p) => ({ key: `p${p.id}`, date: p.date, time: p.start_time, kind: p.is_game ? 'game' : 'practice', title: p.title || 'Practice', location: p.location, plan: p }));
  for (const ev of events) {
    const planned = list.find((e) => e.plan && !e.event && keepsEvent(e.plan, ev));
    if (planned) planned.event = ev;
    else list.push({ key: `e${ev.id}`, date: ev.date, time: ev.start_time, kind: ev.kind, title: ev.title, location: ev.location, event: ev });
  }
  return list.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
}

/**
 * An empty plan from a day gone by that is not on the team calendar is not a real practice:
 * it is usually a blank one started and left.
 */
export const isStrayBlank = (e: ScheduleEntry, today: string) => !!e.plan && !planFilled(e.plan) && !e.event && e.date < today;

/** When an entry starts and ends, in minutes. Null for one with no start time, or one that is not happening. */
function spanOf(e: ScheduleEntry) {
  if (!e.time || e.event?.gone || ['postponed', 'cancelled'].includes(e.event?.league?.status ?? '')) return null;
  const start = parseClock(e.time);
  const items = e.plan && !e.plan.is_game ? e.plan.items ?? [] : [];
  // When a game ends is not known: team apps put down the same hour for every one, so two close together would look as if they ran into each other.
  const end = e.kind === 'game' ? start : items.length > 0 ? Math.max(...schedule(e.time, items).map((s) => s.end)) : e.event?.end_time ? parseClock(e.event.end_time) : start;
  // With no end known, it is only known to be under way at its start.
  return { start, end: Math.max(end, start + 1) };
}
/** "Same time as Shooting (5:30)" for what starts together, and "Overlaps Practice (5:30 - 7:00)" for what only runs into it. */
export function clashWords(e: ScheduleEntry, others: ScheduleEntry[]) {
  const name = (o: ScheduleEntry) => {
    const span = spanOf(o);
    return `${o.title} (${fmtClock(parseClock(o.time))}${o.time !== e.time && span && span.end > span.start + 1 ? ` - ${fmtClock(span.end)}` : ''})`;
  };
  const same = others.filter((o) => o.time === e.time).map(name);
  const part = others.filter((o) => o.time !== e.time).map(name);
  return [same.length > 0 && `Same time as ${same.join(', ')}`, part.length > 0 && `Overlaps ${part.join(', ')}`].filter(Boolean).join('. ');
}
/** What each entry runs at the same time as, by its key. It is only pointed out: what to do about it is the coach's to say. */
export function overlapsOf(entries: ScheduleEntry[]): Map<string, ScheduleEntry[]> {
  const found = new Map<string, ScheduleEntry[]>();
  const days = new Map<string, { e: ScheduleEntry; start: number; end: number }[]>();
  for (const e of entries) {
    const span = spanOf(e);
    if (!span) continue;
    const day = days.get(e.date) ?? [];
    for (const o of day)
      if (span.start < o.end && o.start < span.end) {
        found.set(e.key, [...(found.get(e.key) ?? []), o.e]);
        found.set(o.e.key, [...(found.get(o.e.key) ?? []), e]);
      }
    days.set(e.date, [...day, { e, ...span }]);
  }
  return found;
}

/** The entry to draw attention to: the first real one today or later. */
export const nextEntry = (entries: ScheduleEntry[], today: string) => entries.find((e) => e.date >= today && !isStrayBlank(e, today)) ?? null;

export type PlanState = 'ready' | 'empty' | 'none';
export const planStateOf = (e: ScheduleEntry): PlanState => (!e.plan ? 'none' : planFilled(e.plan) ? 'ready' : 'empty');
export const PLAN_STATE_LABEL: Record<PlanState, string> = { ready: 'Planned', empty: 'Plan is empty', none: 'No plan yet' };
