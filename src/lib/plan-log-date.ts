// Which diary date a meal from the plan is logged to, and when it locks.
//
// The plan is for a date (normally tomorrow). Logging used to write to today's
// diary without saying so. Now: a plan for today logs to today; a plan for a
// later date asks once — "Log for today" (the default: the person is most likely
// eating it now) or "For <plan day>". A meal is locked in the plan only when it
// was logged to the plan's own date; a meal eaten today from tomorrow's plan
// leaves tomorrow's plan free to change.

/** YYYY-MM-DD in the device's local time zone. */
export function localISODate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Tomorrow's local date (the plan the screen asks for). */
export function localTomorrowISO(now: Date = new Date()): string {
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  return localISODate(d);
}

export type LogDateDecision =
  | { kind: 'direct'; date: string }
  | { kind: 'choose'; today: string; planDate: string; defaultDate: string };

/**
 * Today's plan (or an older one, or an unknown date) logs straight to today.
 * A plan for a later date offers the choice, with today as the default.
 */
export function logDateFor(planDate: string | null | undefined, today: string): LogDateDecision {
  if (!planDate || !/^\d{4}-\d{2}-\d{2}$/.test(planDate) || planDate <= today) {
    return { kind: 'direct', date: today };
  }
  return { kind: 'choose', today, planDate, defaultDate: today };
}

/** A logged meal locks in the plan only on the plan's own date. */
export function locksPlan(loggedDate: string | null | undefined, planDate: string | null | undefined): boolean {
  return !!loggedDate && !!planDate && loggedDate === planDate;
}

/** Short label for the choice buttons and the logged state. */
export function dayLabel(date: string, today: string): string {
  if (date === today) return 'today';
  const [y, m, d] = today.split('-').map(Number);
  const next = localISODate(new Date(y, m - 1, d + 1));
  return date === next ? 'tomorrow' : date;
}
