// src/lib/water.ts
// The pure half of water tracking: the user's goal and glass size, their ranges
// (the same checks migration_037 puts on profiles), and the "12 glasses · 3 L"
// line. No React Native imports — tests/water.test.js runs it under node.

export const WATER_GOAL_MIN = 4;
export const WATER_GOAL_MAX = 20;
export const WATER_GOAL_DEFAULT = 8;
export const GLASS_ML_MIN = 50;
export const GLASS_ML_MAX = 1000;
export const GLASS_ML_DEFAULT = 250;
/** The glass sizes offered as chips; anything else is "Custom". */
export const GLASS_PRESETS_ML = [150, 200, 250, 300, 500] as const;

export interface WaterSettings { goalGlasses: number; glassMl: number }

function clampInt(v: unknown, lo: number, hi: number, fallback: number): number {
  if (v === null || v === undefined || v === '') return fallback;   // Number(null) is 0, not "missing"
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, Math.round(n)));
}

export const clampGoal = (v: unknown) => clampInt(v, WATER_GOAL_MIN, WATER_GOAL_MAX, WATER_GOAL_DEFAULT);
export const clampGlassMl = (v: unknown) => clampInt(v, GLASS_ML_MIN, GLASS_ML_MAX, GLASS_ML_DEFAULT);

/** Settings from a profile row, with defaults when the columns are missing
 *  (before migration_037) or out of range. */
export function waterSettingsFrom(profile: { water_goal_glasses?: number | null; water_glass_ml?: number | null } | null | undefined): WaterSettings {
  return {
    goalGlasses: clampGoal(profile?.water_goal_glasses ?? WATER_GOAL_DEFAULT),
    glassMl: clampGlassMl(profile?.water_glass_ml ?? GLASS_ML_DEFAULT),
  };
}

/** Is a typed custom size usable? (integer ml in 50–1000) */
export function validCustomGlass(text: string): number | null {
  const t = text.trim();
  if (!/^\d{2,4}$/.test(t)) return null;
  const n = Number(t);
  return n >= GLASS_ML_MIN && n <= GLASS_ML_MAX ? n : null;
}

/** "3 L", "2.4 L", "750 ml" — the goal's total volume. */
export function volumeLabel(ml: number): string {
  if (ml < 1000) return `${Math.round(ml)} ml`;
  const l = Math.round(ml / 100) / 10;
  return `${Number.isInteger(l) ? l.toFixed(0) : l.toFixed(1)} L`;
}

/** "12 glasses · 3 L" */
export function goalSummary(s: WaterSettings): string {
  return `${s.goalGlasses} glasses · ${volumeLabel(s.goalGlasses * s.glassMl)}`;
}

/** Today's glasses at the user's glass size. Whole glasses: a 300 ml glass
 *  logged against a 250 ml setting still reads as one. */
export function glassesFromMl(ml: number, glassMl: number): number {
  if (!(glassMl > 0) || !(ml > 0)) return 0;
  return Math.round(ml / glassMl);
}

/** Has today's goal been met? (Water reminders stop for the day once it has.) */
export function goalMet(mlToday: number, s: WaterSettings): boolean {
  return mlToday >= s.goalGlasses * s.glassMl;
}
