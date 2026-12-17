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
 * A practice moved to another day is no longer the one on the calendar: that day's practice is
 * still on the calendar, and has to show. When it is the calendar that moved, the two stay
 * together, whether the plan is still on the old day or has followed to the new one.
 * A game is the same game whenever it is played. A game set by the organization and an event from
 * an uploaded file are moved at their own source, so a plan made for one always keeps it.
 */
export function keepsEvent(plan, ev) {
  if (!plan.event_uid || plan.event_uid !== ev.uid) return false;
  if (plan.is_game || ev.gone || /^(league|file)-/.test(String(ev.uid))) return true;
  return plan.date === ev.date || plan.date === calendarNow(ev)?.date;
}
