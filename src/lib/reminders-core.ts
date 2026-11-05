// src/lib/reminders-core.ts
// The pure half of local reminders: settings shape (v3), copy, time rules, the
// skip rules and the occurrence planner. No React Native imports, so
// tests/reminders-core.test.js can run it under plain node. The device half
// (storage, permission, scheduling) is lib/reminders.ts.
//
// v3 (2026-10-28): four meal reminders (breakfast / lunch / snack / dinner, each
// on/off + a time) and a water reminder (every N minutes between a start and an
// end time). v2's Midday/Evening carry over as lunch/dinner; v1 still migrates.
// 2026-11-05: the water interval is stored in minutes (everyMin, 15–360 in
// 15-min steps); the old everyHours (1/2/3) migrates on read.

export type MealKind = 'breakfast' | 'lunch' | 'snack' | 'dinner';
export type ReminderKind = MealKind | 'water';

export interface ReminderSlot {
  enabled: boolean;
  time: string; // "HH:MM" 24h, local
}

export interface WaterReminder {
  enabled: boolean;
  /** Minutes between nudges: 15–360, a multiple of 15. */
  everyMin: number;
  start: string; // "HH:MM"
  end: string;   // "HH:MM", inclusive: a nudge may land exactly at `end`
}

export interface ReminderSettings {
  breakfast: ReminderSlot;
  lunch: ReminderSlot;
  snack: ReminderSlot;
  dinner: ReminderSlot;
  water: WaterReminder;
}

export const MEAL_KINDS: MealKind[] = ['breakfast', 'lunch', 'snack', 'dinner'];
export const KINDS: ReminderKind[] = [...MEAL_KINDS, 'water'];
/** The interval chips; anything else is "Custom". */
export const WATER_EVERY_PRESETS_MIN = [30, 60, 90, 120, 180] as const;
/** Custom interval bounds. The 15-min floor: Android batches inexact alarms more
 *  tightly than that anyway, and a nudge every few minutes is nagging. */
export const WATER_EVERY_MIN = 15;
export const WATER_EVERY_MAX = 360;
export const WATER_EVERY_STEP = 15;
export const WATER_EVERY_DEFAULT = 120;

/** Any value → a valid interval: snapped to 15 min, clamped to 15 min – 6 h. */
export function clampEveryMin(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (v === null || v === undefined || !Number.isFinite(n)) return WATER_EVERY_DEFAULT;
  const snapped = Math.round(n / WATER_EVERY_STEP) * WATER_EVERY_STEP;
  return Math.min(WATER_EVERY_MAX, Math.max(WATER_EVERY_MIN, snapped));
}

/** "30 min", "1 h", "1.5 h", "2 h", "1 h 15 min", "6 h". */
export function formatInterval(min: number): string {
  if (min < 60) return `${min} min`;
  if (min % 60 === 0) return `${min / 60} h`;
  if (min % 30 === 0) return `${min / 60} h`;          // 90 → "1.5 h", 150 → "2.5 h"
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

export const DEFAULT_SETTINGS: ReminderSettings = {
  breakfast: { enabled: false, time: '08:30' },
  lunch: { enabled: false, time: '13:00' },
  snack: { enabled: false, time: '17:00' },
  dinner: { enabled: false, time: '20:30' },
  water: { enabled: false, everyMin: 120, start: '09:00', end: '21:00' },
};

// Anti-guilt by construction: an invitation, never a report of absence. No
// streaks, no "you forgot", no "you missed", no exclamation marks.
export const COPY: Record<ReminderKind, { title: string; body: string }> = {
  breakfast: { title: 'Breakfast — want to log it?', body: 'Takes ten seconds. Or skip it — that’s fine too.' },
  lunch:     { title: 'Lunch — want to log it?',     body: 'Takes ten seconds. Or not — tomorrow’s fine too.' },
  snack:     { title: 'Snack time?',                  body: 'Log it if you had one. No snack is fine too.' },
  dinner:    { title: 'Dinner — want to log it?',    body: 'Log what you can remember. Close enough is fine.' },
  water:     { title: 'Sip break?',                   body: 'A glass of water, if you feel like one.' },
};

export const LABEL: Record<ReminderKind, string> = {
  breakfast: 'Breakfast', lunch: 'Lunch', snack: 'Snack', dinner: 'Dinner', water: 'Water',
};

// "Nothing at night": a reminder can only be set between these local times.
export const DAYTIME_MIN = '06:00';
export const DAYTIME_MAX = '22:00';

/** Days of one-shot occurrences kept scheduled ahead. A repeating trigger cannot
 *  skip a single day, so each occurrence is its own notification and the set is
 *  rebuilt on every app open / log / water / settings change. */
export const HORIZON_DAYS = 14;
/** Android keeps at most 500 alarms per app. Water every 30 min from 06:00 to
 *  22:00 is 33 a day (462 over 14 days) before meals, so past this cap the
 *  furthest occurrences are dropped; the next rebuild (every app open)
 *  schedules them. */
export const MAX_SCHEDULED = 400;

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

/** The water nudge times in one day: start, start+N min, … up to and including
 *  end (the last slot is the latest one not after "Until"). */
export function waterTimes(w: WaterReminder): string[] {
  const start = minutesOf(w.start);
  const end = minutesOf(w.end);
  const step = clampEveryMin(w.everyMin);
  const out: string[] = [];
  for (let t = start; t <= end; t += step) out.push(toHM(Math.floor(t / 60), t % 60));
  return out;
}

// ── Settings normalisation (incl. migration from v2 and v1) ────────────────────

function isHM(v: unknown): v is string {
  return typeof v === 'string' && /^\d{1,2}:\d{2}$/.test(v);
}

function slot(v: unknown, def: ReminderSlot): ReminderSlot {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    enabled: typeof o.enabled === 'boolean' ? o.enabled : def.enabled,
    time: isHM(o.time) ? clampToDaytime(o.time) : def.time,
  };
}

function water(v: unknown): WaterReminder {
  const d = DEFAULT_SETTINGS.water;
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  let start = isHM(o.start) ? clampToDaytime(o.start) : d.start;
  let end = isHM(o.end) ? clampToDaytime(o.end) : d.end;
  if (minutesOf(end) < minutesOf(start)) [start, end] = [end, start];
  // everyMin (2026-11-05) wins; the older everyHours (1/2/3) migrates to
  // minutes; anything else falls back to the default 2 h.
  let everyMin = d.everyMin;
  if (o.everyMin !== undefined && o.everyMin !== null) everyMin = clampEveryMin(o.everyMin);
  else if ([1, 2, 3].includes(Number(o.everyHours))) everyMin = Number(o.everyHours) * 60;
  return {
    enabled: typeof o.enabled === 'boolean' ? o.enabled : d.enabled,
    everyMin, start, end,
  };
}

/** Accepts the stored object in any shape and returns complete, clamped v3 settings.
 *  v2 was { midday, evening }: midday → lunch, evening → dinner (on/off and time
 *  kept — the migration path for current users). v1 was { meals: { enabled,
 *  lunch, dinner } }: the same mapping, both inheriting meals.enabled. */
export function normalizeSettings(raw: unknown): ReminderSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const D = DEFAULT_SETTINGS;
  if (MEAL_KINDS.some((k) => k in r) || 'water' in r) {
    return {
      breakfast: slot(r.breakfast, D.breakfast), lunch: slot(r.lunch, D.lunch),
      snack: slot(r.snack, D.snack), dinner: slot(r.dinner, D.dinner), water: water(r.water),
    };
  }
  let lunch = { ...D.lunch };
  let dinner = { ...D.dinner };
  if ('midday' in r || 'evening' in r) {
    lunch = slot(r.midday, D.lunch);
    dinner = slot(r.evening, D.dinner);
  } else if (r.meals && typeof r.meals === 'object') {
    const m = r.meals as Record<string, unknown>;
    const enabled = typeof m.enabled === 'boolean' ? m.enabled : false;
    lunch = slot({ enabled, time: m.lunch }, D.lunch);
    dinner = slot({ enabled, time: m.dinner }, D.dinner);
  }
  return { breakfast: { ...D.breakfast }, lunch, snack: { ...D.snack }, dinner, water: { ...D.water } };
}

// ── Skip rules ─────────────────────────────────────────────────────────────────

export interface LogRowLike {
  meal_type?: string | null;
  logged_at: string; // ISO timestamp
}

function isToday(iso: string, now: Date): boolean {
  const d = new Date(iso);
  return !Number.isNaN(d.getTime()) && localDateKey(d) === localDateKey(now);
}

/** Today's skips: a meal reminder when that meal is already logged today; water
 *  for the rest of the day once today's goal is met. */
export function skipsFor(rows: LogRowLike[], now: Date, waterGoalMet = false): Record<ReminderKind, boolean> {
  const logged = new Set(rows.filter((r) => isToday(r.logged_at, now)).map((r) => String(r.meal_type ?? '')));
  return {
    breakfast: logged.has('breakfast'), lunch: logged.has('lunch'),
    snack: logged.has('snack'), dinner: logged.has('dinner'), water: waterGoalMet,
  };
}

// ── Occurrence planner ─────────────────────────────────────────────────────────

export interface Occurrence {
  kind: ReminderKind;
  date: Date;
}

/** Every future occurrence to schedule: each enabled reminder at its time(s), for
 *  the next HORIZON_DAYS days, except today's when its skip holds or its time has
 *  passed. Capped at MAX_SCHEDULED (the soonest kept). Dates are built in the
 *  current local zone, so a rebuild after a timezone change lands on the new
 *  local wall-clock time. */
export function plannedOccurrences(
  settings: ReminderSettings,
  now: Date,
  skip: Partial<Record<ReminderKind, boolean>>,
  horizonDays = HORIZON_DAYS,
): Occurrence[] {
  const out: Occurrence[] = [];
  const timesFor = (kind: ReminderKind): string[] =>
    kind === 'water' ? (settings.water.enabled ? waterTimes(settings.water) : [])
                     : (settings[kind].enabled ? [settings[kind].time] : []);
  for (const kind of KINDS) {
    const times = timesFor(kind);
    if (!times.length) continue;
    for (let off = 0; off < horizonDays; off++) {
      if (off === 0 && skip[kind]) continue;
      const day = new Date(now);
      day.setDate(now.getDate() + off);
      for (const hm of times) {
        const at = atTime(day, hm);
        if (at.getTime() > now.getTime()) out.push({ kind, date: at });
      }
    }
  }
  out.sort((a, b) => a.date.getTime() - b.date.getTime());
  return out.slice(0, MAX_SCHEDULED);
}
