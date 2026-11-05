// src/lib/reminders.ts
// LOCAL notifications for Calibreta — optional meal reminders (breakfast, lunch,
// snack, dinner) and a water reminder (every 1–3 h in a daytime window),
// scheduled on the device with expo-notifications. No push server, no backend,
// nothing leaves the phone.
//
// Anti-guilt is a hard rule: the copy invites, never reports an absence (see
// reminders-core COPY); a reminder whose window is already satisfied is skipped
// for the day; and a reminder ignored three times in a row is quietly paused
// (nagging is churn dressed as retention). Silence is an acceptable outcome.
//
// Mechanics (pure parts in reminders-core.ts, tested offline):
//  • One-shot occurrences over HORIZON_DAYS — a repeating trigger cannot skip a
//    single day. The set is rebuilt (cancel-all → plan → schedule) on app start,
//    every foreground, after every log, and on any settings change; each rebuild
//    derives fire times in the CURRENT local zone, so a timezone change is
//    absorbed on the next open.
//  • Skip rules: a meal reminder when that meal is already logged today; water
//    for the rest of the day once today's water goal is met.
//  • Android: when exact alarms are not allowed (12+, no SCHEDULE_EXACT_ALARM —
//    deliberately not requested), expo-notifications falls back to inexact
//    alarms, so a nudge can land a few minutes late. The screen says so.
//  • Times are clamped to 06:00–22:00. Do Not Disturb and reduced motion are
//    the OS's to honour; we never override them (no sound, no badge, default
//    channel importance).

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { getProfile, getTodayLog, getWaterToday } from './db';
import {
  COPY,
  DEFAULT_SETTINGS,
  KINDS,
  MEAL_KINDS,
  clampEveryMin,
  clampToDaytime,
  localDateKey,
  minutesOf,
  normalizeSettings,
  plannedOccurrences,
  skipsFor,
  type MealKind,
  type ReminderKind,
  type ReminderSettings,
  type ReminderSlot,
  type WaterReminder,
} from './reminders-core';
import { goalMet, waterSettingsFrom } from './water';

export type { MealKind, ReminderKind, ReminderSettings, WaterReminder } from './reminders-core';
export {
  COPY, DEFAULT_SETTINGS, LABEL, MEAL_KINDS, WATER_EVERY_DEFAULT, WATER_EVERY_MAX, WATER_EVERY_MIN, WATER_EVERY_PRESETS_MIN,
  WATER_EVERY_STEP, clampEveryMin, clampToDaytime, formatInterval, formatTime12, waterTimes,
} from './reminders-core';

// Show reminders as banners while the app is foregrounded; never a badge or sound.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

/** Where a tapped reminder lands: the Log tab for meals, Home (the water card's
 *  "+") for water. */
export const REMINDER_TAP_HREF = '/add';
export function reminderTapHref(kind: unknown): string {
  return kind === 'water' ? '/' : REMINDER_TAP_HREF;
}
/** Marker on every reminder's data so the tap handler knows it is ours. */
export const REMINDER_DATA_KEY = 'calibretaReminder';

export interface ReminderMeta {
  permissionRequested: boolean;             // have we ever shown the OS prompt?
  nudgeDismissed: boolean;                  // "Not now" on the Home card: never auto-offer again
  strikes: Record<ReminderKind, number>;    // consecutive ignores
  paused: Record<ReminderKind, boolean>;    // auto-paused kinds
  lastAppOpen: number | null;               // ms epoch of the previous app-active
  loggedDays: string[];                     // distinct local dates with ≥1 log (first-log card)
}

const SETTINGS_KEY = 'reminders.settings.v3';
const SETTINGS_KEY_V2 = 'reminders.settings.v2';
const SETTINGS_KEY_V1 = 'reminders.settings.v1';
const META_KEY = 'reminders.meta.v2';
const META_KEY_V1 = 'reminders.meta.v1';
export const CHANNEL_ID = 'reminders';

const IGNORE_WINDOW_MS = 4 * 60 * 60 * 1000; // "no app-open within 4h" = an ignore
const STRIKE_LIMIT = 3;                       // 3 consecutive ignores → auto-pause

const zeroStrikes = (): Record<ReminderKind, number> => ({ breakfast: 0, lunch: 0, snack: 0, dinner: 0, water: 0 });
const noPauses = (): Record<ReminderKind, boolean> => ({ breakfast: false, lunch: false, snack: false, dinner: false, water: false });

const DEFAULT_META: ReminderMeta = {
  permissionRequested: false,
  nudgeDismissed: false,
  strikes: zeroStrikes(),
  paused: noPauses(),
  lastAppOpen: null,
  loggedDays: [],
};

// ── Storage ───────────────────────────────────────────────────────────────────

export async function getReminderSettings(): Promise<ReminderSettings> {
  try {
    const raw = (await AsyncStorage.getItem(SETTINGS_KEY)) ?? (await AsyncStorage.getItem(SETTINGS_KEY_V2))
      ?? (await AsyncStorage.getItem(SETTINGS_KEY_V1));
    if (!raw) return normalizeSettings(null);
    return normalizeSettings(JSON.parse(raw));
  } catch {
    return normalizeSettings(null);
  }
}

async function writeSettings(s: ReminderSettings): Promise<void> {
  await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}

export async function getReminderMeta(): Promise<ReminderMeta> {
  try {
    const raw = (await AsyncStorage.getItem(META_KEY)) ?? (await AsyncStorage.getItem(META_KEY_V1));
    if (!raw) return { ...DEFAULT_META, strikes: zeroStrikes(), paused: noPauses() };
    const p = JSON.parse(raw) as Partial<ReminderMeta> & { strikes?: Record<string, number>; paused?: Record<string, boolean> };
    // v2 counted Midday/Evening: they carry over as lunch/dinner, like the
    // settings. v1 kept strikes under 'meals': a fresh start for those.
    const strikes = zeroStrikes();
    const paused = noPauses();
    for (const k of KINDS) {
      strikes[k] = Number(p.strikes?.[k] ?? 0) || 0;
      paused[k] = !!p.paused?.[k];
    }
    strikes.lunch ||= Number(p.strikes?.midday ?? 0) || 0;
    strikes.dinner ||= Number(p.strikes?.evening ?? 0) || 0;
    paused.lunch ||= !!p.paused?.midday;
    paused.dinner ||= !!p.paused?.evening;
    return {
      permissionRequested: !!p.permissionRequested,
      nudgeDismissed: !!p.nudgeDismissed,
      strikes,
      paused,
      lastAppOpen: typeof p.lastAppOpen === 'number' ? p.lastAppOpen : null,
      loggedDays: Array.isArray(p.loggedDays) ? p.loggedDays.filter((d): d is string => typeof d === 'string') : [],
    };
  } catch {
    return { ...DEFAULT_META, strikes: zeroStrikes(), paused: noPauses() };
  }
}

async function writeMeta(m: ReminderMeta): Promise<void> {
  await AsyncStorage.setItem(META_KEY, JSON.stringify(m));
}

// ── Permission + channel ───────────────────────────────────────────────────────

async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Reminders',
    description: 'Optional meal and water nudges. Scheduled on this phone.',
    importance: Notifications.AndroidImportance.DEFAULT,
    lightColor: '#4C7C63',
    sound: null,
    vibrationPattern: [0, 120],
    enableVibrate: true,
  });
}

export async function getPermissionStatus(): Promise<Notifications.NotificationPermissionsStatus> {
  return Notifications.getPermissionsAsync();
}

/**
 * Ask for notification permission (Android 13+ runtime prompt). Marks that we've
 * asked so the Home card never re-appears. On grant it sets up the channel and
 * reschedules. Denial is respected — we don't loop the OS prompt.
 */
export async function requestRemindersPermission(): Promise<Notifications.PermissionStatus> {
  const meta = await getReminderMeta();
  const current = await Notifications.getPermissionsAsync();
  let status = current.status;
  if (status !== 'granted' && current.canAskAgain) {
    const req = await Notifications.requestPermissionsAsync();
    status = req.status;
  }
  meta.permissionRequested = true;
  meta.nudgeDismissed = true;
  await writeMeta(meta);
  if (status === 'granted') {
    await ensureAndroidChannel();
    await syncReminders();
  }
  return status;
}

// ── Scheduling ─────────────────────────────────────────────────────────────────

// Serialize reschedules so an app-active sync and an after-log sync can't interleave
// their cancel-all / schedule calls.
let chain: Promise<void> = Promise.resolve();
function serial(fn: () => Promise<void>): Promise<void> {
  chain = chain.then(fn, fn);
  return chain;
}

async function todaysRows(): Promise<{ meal_type: string | null; logged_at: string }[]> {
  try {
    return (await getTodayLog()).map((r) => ({ meal_type: r.meal_type as string | null, logged_at: r.logged_at }));
  } catch {
    return []; // can't confirm → don't skip
  }
}

/** Has today's water goal been met? Unknown (offline, no profile) → false, so
 *  a nudge is never dropped on a guess. */
async function waterGoalMetToday(): Promise<boolean> {
  try {
    const [profile, water] = await Promise.all([getProfile(), getWaterToday()]);
    return goalMet(water.ml, waterSettingsFrom(profile));
  } catch {
    return false;
  }
}

async function rescheduleAll(): Promise<void> {
  const perm = await Notifications.getPermissionsAsync();
  await Notifications.cancelAllScheduledNotificationsAsync();
  if (perm.status !== 'granted') return; // nothing scheduled until permitted
  await ensureAndroidChannel();

  const [settings, meta] = await Promise.all([getReminderSettings(), getReminderMeta()]);
  const effective: ReminderSettings = { ...settings };
  for (const k of MEAL_KINDS) effective[k] = { ...settings[k], enabled: settings[k].enabled && !meta.paused[k] };
  if (!KINDS.some((k) => effective[k].enabled)) return;

  const now = new Date();
  const skip = skipsFor(await todaysRows(), now, effective.water.enabled ? await waterGoalMetToday() : false);
  const jobs = plannedOccurrences(effective, now, skip);

  await Promise.all(
    jobs.map((j) =>
      Notifications.scheduleNotificationAsync({
        content: { title: COPY[j.kind].title, body: COPY[j.kind].body, data: { [REMINDER_DATA_KEY]: j.kind }, sound: false },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: j.date, channelId: CHANNEL_ID },
      }),
    ),
  );
}

/** Rebuild the schedule (applies skips, times, timezone). Safe to over-call. */
export function syncReminders(): Promise<void> {
  return serial(rescheduleAll);
}

/** "Send a test notification" on the Reminders screen: one banner in a few seconds. */
export async function sendTestNotification(): Promise<void> {
  await ensureAndroidChannel();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: 'This is what a reminder looks like.',
      body: 'Gentle, and off whenever you like.',
      data: { [REMINDER_DATA_KEY]: 'test' },
      sound: false,
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 3, channelId: CHANNEL_ID },
  });
}

// ── Auto-pause accounting + the app-active entry point ─────────────────────────

// Auto-pause counts MEAL reminders only. Water fires every 1–3 h by design;
// "three ignored in a row" would switch it off within one afternoon.
function occurrencesOnDay(s: ReminderSettings, kind: MealKind, day: Date): Date[] {
  if (!s[kind].enabled) return [];
  const [h, m] = s[kind].time.split(':').map((x) => parseInt(x, 10));
  const d = new Date(day);
  d.setHours(h || 0, m || 0, 0, 0);
  return [d];
}

function endOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

// Latest fire instant ≤ now (look back 2 days) — for the "opened within 4h" check.
function mostRecentFireBefore(s: ReminderSettings, kind: MealKind, nowMs: number): number | null {
  let best: number | null = null;
  const cur = new Date(nowMs);
  cur.setHours(0, 0, 0, 0);
  for (let i = 0; i <= 2; i++) {
    for (const inst of occurrencesOnDay(s, kind, cur)) {
      const t = inst.getTime();
      if (t <= nowMs && (best === null || t > best)) best = t;
    }
    cur.setDate(cur.getDate() - 1);
  }
  return best;
}

// Count fire instants in (fromMs, toMs], capped at STRIKE_LIMIT. Bounded lookback
// of 14 days keeps this cheap for a long-absent user.
function firesBetween(s: ReminderSettings, kind: MealKind, fromMs: number, toMs: number): number {
  let count = 0;
  const cur = new Date(Math.max(fromMs, toMs - 14 * 864e5));
  cur.setHours(0, 0, 0, 0);
  const to = new Date(toMs);
  while (cur <= to && count < STRIKE_LIMIT) {
    for (const inst of occurrencesOnDay(s, kind, cur)) {
      const t = inst.getTime();
      if (t > fromMs && t <= toMs) count++;
    }
    cur.setDate(cur.getDate() + 1);
  }
  return count;
}

async function recordLoggedDay(meta: ReminderMeta): Promise<boolean> {
  try {
    const log = await getTodayLog();
    const today = localDateKey(new Date());
    if (log.length > 0 && !meta.loggedDays.includes(today)) {
      meta.loggedDays.push(today);
      if (meta.loggedDays.length > 10) meta.loggedDays = meta.loggedDays.slice(-10);
      return true;
    }
  } catch {
    // no signal → leave loggedDays as-is
  }
  return false;
}

/**
 * Call when the app becomes active (foreground). Resolves ignore strikes / auto-pause,
 * records today's log for the first-log card, then rebuilds the schedule in the
 * current timezone. Never throws.
 */
export async function onRemindersAppActive(): Promise<void> {
  try {
    const [settings, meta] = await Promise.all([getReminderSettings(), getReminderMeta()]);
    const nowMs = Date.now();
    const perm = await Notifications.getPermissionsAsync();

    if (perm.status === 'granted' && meta.lastAppOpen != null) {
      for (const kind of MEAL_KINDS) {
        if (!settings[kind].enabled || meta.paused[kind]) continue;
        const recent = mostRecentFireBefore(settings, kind, nowMs);
        if (recent != null && nowMs - recent <= IGNORE_WINDOW_MS) {
          meta.strikes[kind] = 0; // opened within 4h of a fire → engaged; reset
          continue;
        }
        // Exclude the lastAppOpen calendar day (its same-day fires may have been
        // skipped while the app was open); count only fires on later days.
        const ignores = firesBetween(settings, kind, endOfDay(meta.lastAppOpen), nowMs);
        if (ignores > 0) {
          meta.strikes[kind] += ignores;
          if (meta.strikes[kind] >= STRIKE_LIMIT) meta.paused[kind] = true; // quiet auto-pause
        }
      }
    }

    meta.lastAppOpen = nowMs;
    await recordLoggedDay(meta);
    await writeMeta(meta);

    await syncReminders();
  } catch (e) {
    console.warn('[reminders] onActive error', e);
  }
}

// ── Settings-screen API ────────────────────────────────────────────────────────

export type ReminderPatch = Partial<Record<MealKind, Partial<ReminderSlot>>> & { water?: Partial<WaterReminder> };

/** Persist a settings patch (times clamped to daytime; water start ≤ end) and reschedule. */
export async function updateReminderSettings(patch: ReminderPatch): Promise<ReminderSettings> {
  const cur = await getReminderSettings();
  const next: ReminderSettings = { ...cur, water: { ...cur.water, ...patch.water } };
  for (const k of MEAL_KINDS) {
    next[k] = { ...cur[k], ...patch[k] };
    next[k].time = clampToDaytime(next[k].time);
  }
  next.water.everyMin = clampEveryMin(next.water.everyMin);
  next.water.start = clampToDaytime(next.water.start);
  next.water.end = clampToDaytime(next.water.end);
  if (minutesOf(next.water.end) < minutesOf(next.water.start)) next.water.end = next.water.start;
  await writeSettings(next);
  await syncReminders();
  return next;
}

/** Turn a kind back on after an auto-pause (clears the pause + its strikes). */
export async function resumeReminderKind(kind: ReminderKind): Promise<ReminderMeta> {
  const meta = await getReminderMeta();
  meta.paused[kind] = false;
  meta.strikes[kind] = 0;
  await writeMeta(meta);
  await syncReminders();
  return meta;
}

// ── The one-time Home card after the first successful log ──────────────────────

/** True when Home should offer reminders: the user has logged at least once,
 *  we have never asked, the card was never dismissed, and the OS permission is
 *  still undetermined. Records today as a logged day itself, so the card can
 *  appear on the very return from that first log. */
export async function shouldOfferRemindersNudge(): Promise<boolean> {
  const meta = await getReminderMeta();
  if (meta.permissionRequested || meta.nudgeDismissed) return false;
  if (await recordLoggedDay(meta)) await writeMeta(meta);
  if (meta.loggedDays.length < 1) return false;
  const perm = await Notifications.getPermissionsAsync();
  return perm.status === 'undetermined';
}

/** "Yes" on the Home card: ask the OS, and on grant turn on lunch and dinner —
 *  the two the card has always offered (formerly Midday/Evening). */
export async function enableBothReminders(): Promise<Notifications.PermissionStatus> {
  const status = await requestRemindersPermission();
  if (status === 'granted') {
    await updateReminderSettings({ lunch: { enabled: true }, dinner: { enabled: true } });
  }
  return status;
}

/** "Not now" on the card — never auto-offer again (Settings → Reminders still can). */
export async function dismissRemindersNudge(): Promise<void> {
  const meta = await getReminderMeta();
  meta.nudgeDismissed = true;
  await writeMeta(meta);
}

// Unused-import guard for DEFAULT_SETTINGS re-export consumers.
void DEFAULT_SETTINGS;
