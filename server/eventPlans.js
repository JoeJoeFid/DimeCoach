// Which calendar event a practice or game plan stands for on the schedule.

/** What the team calendar says now about an event that is kept here as it was, or null. */
export function calendarNow(ev) {
  try {
    return ev.src_json ? JSON.parse(ev.src_json) : null;
  } catch {
    return null;
  }
}

/**
 * Whether a plan is still the plan of the calendar event it was made for. The same rule as
 * `keepsEvent` in client/src/schedule.ts, which puts the coach's own schedule together.
 *
 * A day can hold any number of things, so nothing is ever taken to be the same as something else
 * because of its day, time or name: only a plan started from an event is that event's. Moved to
 * another day here, it is a thing of its own, and what is on the calendar still shows. When it is
 * the calendar that moved, the two stay together, whether the plan is on the old day or the new one.
 * A game set by the organization is moved by the organization, and a plan made for one keeps it.
 */
export function keepsEvent(plan, ev) {
  if (!plan.event_uid || plan.event_uid !== ev.uid) return false;
  if (ev.gone || String(ev.uid).startsWith('league-')) return true;
  return plan.date === ev.date || plan.date === calendarNow(ev)?.date;
}
