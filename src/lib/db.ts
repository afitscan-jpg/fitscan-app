// src/lib/db.ts
// All reads/writes the app needs. RLS guarantees a user only ever touches
// their own rows, so we never filter by user manually on reads.

import AsyncStorage from '@react-native-async-storage/async-storage';

import { PROFILE_CACHE_KEY, parseProfileCache, profileCacheFrom, type ProfileCache } from './launch-state';
import { emitLogsChanged } from './log-events';
import { supabase } from './supabase';

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export type LogSource = 'scan' | 'search' | 'ai_estimate' | 'quick_add' | 'manual';
export type Verdict = 'good' | 'ok' | 'avoid';
export type Goal = 'lose' | 'maintain' | 'gain' | 'build_muscle' | 'recomp';
export type Sex = 'male' | 'female' | 'other';
export type DietPreference = 'veg' | 'eggetarian' | 'non_veg' | 'vegan';

export interface Profile {
  id: string;
  language: string;
  units: string;
  sex: Sex | null;
  birth_year: number | null;
  height_cm: number | null;
  weight_kg: number | null;
  activity_factor: number;
  goal: Goal;
  bmr_kcal: number | null;
  maintenance_kcal: number | null;
  daily_target_kcal: number | null;
  water_goal_glasses: number;
  /** One tap of "+": 50–1000 ml (migration_037). Absent before it → 250. */
  water_glass_ml?: number;
  onboarded: boolean;
  country?: string;
  diet_preference?: string;
  target_weight_kg?: number | null;
}

export interface FoodEntry {
  name: string;
  /** Diary day (YYYY-MM-DD, local). Defaults to today. */
  log_date?: string;
  meal_type?: MealType;
  source?: LogSource;
  product_id?: string | null;
  quantity?: number | null;
  unit?: string | null;
  kcal: number;
  protein_g?: number;
  carbs_g?: number;
  fat_g?: number;
  sugar_g?: number;
  verdict?: Verdict | null;
  ai_raw_input?: string | null;
  // Resolver provenance, orthogonal to `source` (migration_011). Free text so any
  // resolver value round-trips; only estimate tiers get a diary marker. Null =
  // unmarked (e.g. quick-add, manual).
  provenance?: string | null;
}

export interface DailyTotals {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  sugar_g: number;
  items: number;
}

/**
 * Best-guess meal slot from the local clock, for logs where the user didn't
 * pick one (AI parse, barcode scan): 05–11 breakfast, 11–16 lunch,
 * 16–19 snack, 19–24 dinner, otherwise snack.
 */
export function mealTypeForNow(d = new Date()): MealType {
  const h = d.getHours();
  if (h >= 5 && h < 11)  return 'breakfast';
  if (h >= 11 && h < 16) return 'lunch';
  if (h >= 16 && h < 19) return 'snack';
  if (h >= 19 && h < 24) return 'dinner';
  return 'snack';
}

// local YYYY-MM-DD (the user's calendar day, not UTC)
function localDate(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`;
}

async function currentUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new Error('Not signed in — call ensureSession() first');
  return data.user.id;
}

// ---------------------------------------------------------------- profile
export async function getProfile(): Promise<Profile | null> {
  const { data, error } = await supabase.from('profiles').select('*').maybeSingle();
  if (error) throw error;
  rememberProfile(data as Profile | null);
  return data as Profile | null;
}

// The last profile read, on the device: an offline launch opens Home for an
// onboarded user instead of onboarding (lib/launch-state.ts, audit v2 F-08).
function rememberProfile(p: Profile | null): void {
  const c = profileCacheFrom(p as { id?: string; onboarded?: boolean } | null);
  if (c) AsyncStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(c)).catch(() => {});
}

export async function readProfileCache(): Promise<ProfileCache | null> {
  try { return parseProfileCache(await AsyncStorage.getItem(PROFILE_CACHE_KEY)); } catch { return null; }
}

// Sign-out ("Start fresh", log out) ends that user on this device: forget them.
supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT') AsyncStorage.removeItem(PROFILE_CACHE_KEY).catch(() => {});
});

/**
 * Update the maintenance-calc inputs (and language, etc).
 * The DB trigger recomputes bmr_kcal / maintenance_kcal / daily_target_kcal,
 * so the returned row already has the fresh numbers — feed them to the ring.
 */
export async function updateProfile(patch: Partial<Profile>): Promise<Profile> {
  const id = await currentUserId();
  const { data, error } = await supabase
    .from('profiles')
    .update(patch)
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;
  rememberProfile(data as Profile);   // onboarding's final write sets onboarded: true
  return data as Profile;
}

// ---------------------------------------------------------------- food log
export async function logFood(entry: FoodEntry): Promise<void> {
  const user_id = await currentUserId();
  const { error } = await supabase.from('food_logs').insert({
    user_id,
    log_date: entry.log_date ?? localDate(),
    meal_type: entry.meal_type ?? 'snack',
    source: entry.source ?? 'manual',
    product_id: entry.product_id ?? null,
    name: entry.name,
    quantity: entry.quantity ?? null,
    unit: entry.unit ?? null,
    kcal: Math.round(entry.kcal),
    protein_g: entry.protein_g ?? 0,
    carbs_g: entry.carbs_g ?? 0,
    fat_g: entry.fat_g ?? 0,
    sugar_g: entry.sugar_g ?? 0,
    verdict: entry.verdict ?? null,
    ai_raw_input: entry.ai_raw_input ?? null,
    provenance: entry.provenance ?? null,
  });
  if (error) throw error;
  emitLogsChanged();
}

export async function deleteFoodLog(id: string): Promise<void> {
  const { error } = await supabase.from('food_logs').delete().eq('id', id);
  if (error) throw error;
  emitLogsChanged();
}

/** Edit an existing entry (used by the Home "tap a row to edit" sheet). */
export async function updateFoodLog(
  id: string,
  fields: {
    quantity?: number | null;
    unit?: string | null;
    kcal?: number;
    protein_g?: number;
    carbs_g?: number;
    fat_g?: number;
  },
): Promise<void> {
  const patch: Record<string, number | string | null> = {};
  if (fields.quantity !== undefined) patch.quantity = fields.quantity;
  if (fields.unit !== undefined) patch.unit = fields.unit;
  if (fields.kcal !== undefined) patch.kcal = Math.round(fields.kcal);
  if (fields.protein_g !== undefined) patch.protein_g = fields.protein_g;
  if (fields.carbs_g !== undefined) patch.carbs_g = fields.carbs_g;
  if (fields.fat_g !== undefined) patch.fat_g = fields.fat_g;
  const { error } = await supabase.from('food_logs').update(patch).eq('id', id);
  if (error) throw error;
  emitLogsChanged();
}

/** Convenience: log an item that came from a scan result. A packaged scan carries
 *  label-verified numbers, so it defaults to provenance 'verified_packaged'
 *  (caller may override). */
export function logScannedFood(entry: Omit<FoodEntry, 'source'>): Promise<void> {
  return logFood({ ...entry, source: 'scan', provenance: entry.provenance ?? 'verified_packaged' });
}

/** Food-log items for a given local date (YYYY-MM-DD), oldest-first. */
export async function getLogForDate(date: string) {
  const { data, error } = await supabase
    .from('food_logs')
    .select('id, name, meal_type, source, provenance, kcal, quantity, unit, protein_g, carbs_g, fat_g, verdict, logged_at')
    .eq('log_date', date)
    .order('logged_at', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

/** The "Today" list on Home. */
export function getTodayLog() {
  return getLogForDate(localDate());
}

export interface DayTotal {
  log_date: string;
  kcal: number;
  items: number;
}

/** Totals for the last 7 calendar days, oldest-first. Missing days get zeros. */
export async function getWeekTotals(): Promise<DayTotal[]> {
  const today = new Date();
  const dates: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    dates.push(localDate(d));
  }
  const { data, error } = await supabase
    .from('daily_intake')
    .select('log_date, kcal, items')
    .in('log_date', dates);
  if (error) throw error;
  const map = new Map<string, DayTotal>(
    (data ?? []).map((r: DayTotal) => [r.log_date, r]),
  );
  return dates.map((date) => map.get(date) ?? { log_date: date, kcal: 0, items: 0 });
}

export interface Streak {
  current: number;   // consecutive days ending today/yesterday with ≥1 log
  longest: number;   // longest such run ever seen in the window
  loggedToday: boolean;
}

// How far back we scan for streaks. A bounded window keeps this cheap (like
// getWeekTotals) while comfortably covering any realistic run.
const STREAK_WINDOW_DAYS = 400;

/**
 * Logging streak from the days a user has ≥1 food log. Uses the user's LOCAL
 * date (same basis as log_date is written), reading the daily_intake view like
 * getWeekTotals does.
 *
 * Anti-guilt by design: the "current" streak counts consecutive days ending
 * today OR yesterday (a one-day grace so a not-yet-logged today never reads as a
 * break). A genuinely missed day simply makes current = 0 — the UI turns that
 * into gentle "start a streak" copy, never a broken/negative state.
 */
export async function getStreak(): Promise<Streak> {
  const today = new Date();
  const since = new Date(today);
  since.setDate(today.getDate() - (STREAK_WINDOW_DAYS - 1));

  const { data, error } = await supabase
    .from('daily_intake')
    .select('log_date, items')
    .gte('log_date', localDate(since));
  if (error) throw error;

  // Set of local dates that have at least one logged item.
  const logged = new Set<string>(
    (data ?? [])
      .filter((r: { log_date: string; items: number }) => (r.items ?? 0) > 0)
      .map((r: { log_date: string }) => r.log_date),
  );

  const todayStr = localDate(today);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const loggedToday = logged.has(todayStr);

  // Walk backwards day by day counting the run. Anchor at today if logged, else
  // at yesterday (grace) so an un-logged today isn't treated as a miss.
  let current = 0;
  const cursor = new Date(today);
  if (!loggedToday) cursor.setDate(cursor.getDate() - 1); // start from yesterday
  while (logged.has(localDate(cursor))) {
    current += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  // Longest run anywhere in the window: sort the logged dates and count adjacency.
  const sorted = [...logged].sort();
  let longest = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of sorted) {
    if (prev !== null) {
      const gap = (Date.parse(d) - Date.parse(prev)) / 86_400_000;
      run = gap === 1 ? run + 1 : 1;
    } else {
      run = 1;
    }
    if (run > longest) longest = run;
    prev = d;
  }
  longest = Math.max(longest, current);

  return { current, longest, loggedToday };
}

/** Totals for the calorie ring + macros (from the daily_intake view). */
export async function getDailyTotals(date = localDate()): Promise<DailyTotals> {
  const { data, error } = await supabase
    .from('daily_intake')
    .select('kcal, protein_g, carbs_g, fat_g, sugar_g, items')
    .eq('log_date', date)
    .maybeSingle();
  if (error) throw error;
  return (
    (data as DailyTotals | null) ?? {
      kcal: 0,
      protein_g: 0,
      carbs_g: 0,
      fat_g: 0,
      sugar_g: 0,
      items: 0,
    }
  );
}

// ---------------------------------------------------------------- water
export async function addWater(amountMl = 250): Promise<void> {
  const user_id = await currentUserId();
  const { error } = await supabase
    .from('water_logs')
    .insert({ user_id, log_date: localDate(), amount_ml: amountMl });
  if (error) throw error;
}

/** Today's water. `glasses` counts at the user's glass size (default 250 ml). */
export async function getWaterToday(glassMl = 250): Promise<{ ml: number; glasses: number }> {
  const { data, error } = await supabase
    .from('water_logs')
    .select('amount_ml')
    .eq('log_date', localDate());
  if (error) throw error;
  const ml = (data ?? []).reduce(
    (sum: number, r: { amount_ml: number | null }) => sum + (r.amount_ml ?? 0),
    0,
  );
  return { ml, glasses: glassMl > 0 ? Math.round(ml / glassMl) : 0 };
}

/** Undo: remove today's most recent glass. Returns its ml, or null when today
 *  has none. Own rows only (RLS). */
export async function undoLastWater(): Promise<number | null> {
  const { data, error } = await supabase
    .from('water_logs')
    .select('id, amount_ml')
    .eq('log_date', localDate())
    .order('logged_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  const last = (data ?? [])[0] as { id: string; amount_ml: number | null } | undefined;
  if (!last) return null;
  const { error: delError } = await supabase.from('water_logs').delete().eq('id', last.id);
  if (delError) throw delError;
  return last.amount_ml ?? 0;
}

// ---------------------------------------------------------------- data footprint
/**
 * Row counts for the current user (RLS-scoped), used to decide whether there's
 * enough logged data to gently suggest creating an account. Read-only.
 */
export async function getDataFootprint(): Promise<{ foodLogs: number; weightLogs: number }> {
  const [food, weight] = await Promise.all([
    supabase.from('food_logs').select('*', { count: 'exact', head: true }),
    supabase.from('weight_logs').select('*', { count: 'exact', head: true }),
  ]);
  return { foodLogs: food.count ?? 0, weightLogs: weight.count ?? 0 };
}

// notifications deferred — re-add with Firebase config when the reminders feature is built
