// src/lib/reminders-core.ts
// The pure half of local reminders: settings shape, copy, time rules, the skip
// rules and the occurrence planner. No React Native imports, so
// tests/reminders-core.test.js can run it under plain node. The device half
// (storage, permission, scheduling) is lib/reminders.ts.

export type ReminderKind = 'midday' | 'evening';

export interface ReminderSlot {
  enabled: boolean;
  time: string; // "HH:MM" 24h, local
}

export interface ReminderSettings {
  midday: ReminderSlot;
  evening: ReminderSlot;
}

export const KINDS: ReminderKind[] = ['midday', 'evening'];

export const DEFAULT_SETTINGS: ReminderSettings = {
  midday: { enabled: false, time: '13:00' },
  evening: { enabled: false, time: '20:30' },
};

// Anti-guilt by construction: an invitation, never a report of absence. No
// streaks, no "you forgot", no exclamation marks.
export const COPY: Record<ReminderKind, { title: string; body: string }> = {
  midday:  { title: 'Lunch, if you want to log it.', body: 'Takes ten seconds. Or not — tomorrow’s fine too.' },
  evening: { title: 'How did today go?',             body: 'Log what you can remember. Close enough is fine.' },
};

export const LABEL: Record<ReminderKind, string> = { midday: 'Midday', evening: 'Evening' };

// "Nothing at night": a reminder can only be set between these local times.
export const DAYTIME_MIN = '06:00';
export const DAYTIME_MAX = '22:00';

// Skip windows (local hour). Midday skips when the day's lunch is already logged
// or anything landed from 11:00; Evening skips when anything landed from 17:00.
export const MIDDAY_WINDOW_START_HOUR = 11;
export const EVENING_WINDOW_START_HOUR = 17;

/** Days of one-shot occurrences kept scheduled ahead. A repeating trigger cannot
 *  skip a single day, so each occurrence is its own notification and the set is
 *  rebuilt on every app open / log / settings change. */
export const HORIZON_DAYS = 14;

// ── Time helpers ───────────────────────────────────────────────────────────────

export function parseHM(s: string): { h: number; m: number } {
  const [h, m] = String(s ?? '').split(':').map((x) => parseInt(x, 10));
  return { h: Number.isFinite(h) ? h : 0, m: Number.isFinite(m) ? m : 0 };
}

export function toHM(h: number, m: number): string {
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function minutesOf(hm: string): number {
  const { h, m } = parseHM(hm);
  return h * 60 + m;
}

/** "13:00" → "1:00 PM" for display. */
export function formatTime12(hm: string): string {
  const { h, m } = parseHM(hm);
  const period = h >= 12 ? 'PM' : 'AM';
  const hr = h % 12 === 0 ? 12 : h % 12;
  return `${hr}:${String(m).padStart(2, '0')} ${period}`;
}

/** Keep a chosen time inside the daytime band (06:00–22:00). */
export function clampToDaytime(hm: string): string {
  const mins = Math.min(Math.max(minutesOf(hm), minutesOf(DAYTIME_MIN)), minutesOf(DAYTIME_MAX));
  return toHM(Math.floor(mins / 60), mins % 60);
}

export function atTime(base: Date, hm: string): Date {
  const { h, m } = parseHM(hm);
  const d = new Date(base);
  d.setHours(h, m, 0, 0);
  return d;
}

export function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ── Settings normalisation (incl. migration from the v1 shape) ─────────────────

/** Accepts the stored object in either shape and returns a complete, clamped
 *  settings object. v1 was { meals: { enabled, lunch, dinner }, weighIn, weeklyInsight }:
 *  lunch → midday, dinner → evening, both inheriting meals.enabled. */
export function normalizeSettings(raw: unknown): ReminderSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const slot = (v: unknown, def: ReminderSlot): ReminderSlot => {
    const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const time = typeof o.time === 'string' && /^\d{1,2}:\d{2}$/.test(o.time) ? clampToDaytime(o.time) : def.time;
    return { enabled: typeof o.enabled === 'boolean' ? o.enabled : def.enabled, time };
  };
  if ('midday' in r || 'evening' in r) {
    return { midday: slot(r.midday, DEFAULT_SETTINGS.midday), evening: slot(r.evening, DEFAULT_SETTINGS.evening) };
  }
  if (r.meals && typeof r.meals === 'object') {
    const m = r.meals as Record<string, unknown>;
    const enabled = typeof m.enabled === 'boolean' ? m.enabled : false;
    return {
      midday: slot({ enabled, time: m.lunch }, DEFAULT_SETTINGS.midday),
      evening: slot({ enabled, time: m.dinner }, DEFAULT_SETTINGS.evening),
    };
  }
  return { midday: { ...DEFAULT_SETTINGS.midday }, evening: { ...DEFAULT_SETTINGS.evening } };
}

// ── Skip rules ─────────────────────────────────────────────────────────────────

export interface LogRowLike {
  meal_type?: string | null;
  logged_at: string; // ISO timestamp
}

function isToday(iso: string, now: Date): Date | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return localDateKey(d) === localDateKey(now) ? d : null;
}

/** Midday is satisfied when today's lunch is logged, or anything was logged
 *  from 11:00 local today. */
export function shouldSkipMidday(rows: LogRowLike[], now: Date): boolean {
  return rows.some((r) => {
    const d = isToday(r.logged_at, now);
    if (!d) return false;
    return r.meal_type === 'lunch' || d.getHours() >= MIDDAY_WINDOW_START_HOUR;
  });
}

/** Evening is satisfied when anything was logged from 17:00 local today. */
export function shouldSkipEvening(rows: LogRowLike[], now: Date): boolean {
  return rows.some((r) => {
    const d = isToday(r.logged_at, now);
    return !!d && d.getHours() >= EVENING_WINDOW_START_HOUR;
  });
}

export function skipsFor(rows: LogRowLike[], now: Date): Record<ReminderKind, boolean> {
  return { midday: shouldSkipMidday(rows, now), evening: shouldSkipEvening(rows, now) };
}

// ── Occurrence planner ─────────────────────────────────────────────────────────

export interface Occurrence {
  kind: ReminderKind;
  date: Date;
}

/** Every future occurrence to schedule: each enabled reminder, at its time, for
 *  the next HORIZON_DAYS days, except today's when its skip rule is satisfied or
 *  its time has passed. Dates are built in the current local zone, so a rebuild
 *  after a timezone change lands on the new local wall-clock time. */
export function plannedOccurrences(
  settings: ReminderSettings,
  now: Date,
  skip: Record<ReminderKind, boolean>,
  horizonDays = HORIZON_DAYS,
): Occurrence[] {
  const out: Occurrence[] = [];
  for (const kind of KINDS) {
    const slot = settings[kind];
    if (!slot.enabled) continue;
    for (let off = 0; off < horizonDays; off++) {
      const day = new Date(now);
      day.setDate(now.getDate() + off);
      const at = atTime(day, slot.time);
      if (at.getTime() <= now.getTime()) continue;
      if (off === 0 && skip[kind]) continue;
      out.push({ kind, date: at });
    }
  }
  out.sort((a, b) => a.date.getTime() - b.date.getTime());
  return out;
}
