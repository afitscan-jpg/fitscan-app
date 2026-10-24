// src/lib/format-total.ts
// Client-side mirror of the backend's value_resolver.format_total_kcal.
//
// WHY A MIRROR AND NOT THE BACKEND STRING: the app reads day totals STRAIGHT from
// Supabase under RLS (daily_intake / food_logs) — no backend call is involved — so
// the server's `kcal_display` never reaches these screens. The rule still has to
// hold on both sides, so the formatting lives in one place per side and the two
// are kept deliberately identical. If you change the spread here, change
// ESTIMATE_SPREAD in value_resolver.py too.
//
// The rule: a total is only as certain as its least certain part. Summing an
// estimated item into a flat number launders an estimate into a fact.

export const ESTIMATE_SPREAD = 0.2; // ±20%, matches value_resolver.ESTIMATE_SPREAD

/**
 * Headline number for a SUM. Ranged when any contributing item was an estimate,
 * exact only when every part was verified.
 */
export function formatTotalKcal(kcal: number, hasEstimate: boolean, label = true): string {
  // No thousands separators: the backend emits none, and its meal-total string is
  // rendered VERBATIM elsewhere in the app. Localising only here would put
  // "1,160–1,740" next to "1160–1740" on the same screen.
  // label=false: the bare number/range, for a line that adds "· N estimates".
  const n = Math.round(kcal || 0);
  if (!hasEstimate) return `${n} kcal`;
  const lo = Math.round((n * (1 - ESTIMATE_SPREAD)) / 10) * 10;
  const hi = Math.round((n * (1 + ESTIMATE_SPREAD)) / 10) * 10;
  if (lo === hi) return label ? `~${n} kcal (est.)` : `~${n} kcal`;
  return label ? `${lo}–${hi} kcal · estimate` : `${lo}–${hi} kcal`;
}

export interface MealTotalRow {
  kcal: number | null;
  provenance?: string | null;
  band?: string | null;
  requires_confirmation?: boolean;
  /** Set on an ask-word row still waiting for its chip (it has no number). */
  question?: unknown;
}

/** The total line while every row of the meal is a question nobody answered. */
export const PICK_AN_OPTION = 'Pick an option above';

/**
 * A meal's total line from its rows — the client mirror of text_logging's total
 * (value_resolver.total_display). Used when the card's rows change after the
 * server answered: an ask-word chip logs a row the server's total never saw.
 * Rows without a number are "not counted"; held rows "need confirming"; a row
 * shown as an estimate (estimate tier, or a range: band low) makes it a range.
 */
export function mealTotal(rows: readonly MealTotalRow[]): { kcal: number; display: string; notCounted: number } {
  // Nothing to total yet, and nothing is wrong: the user just has to choose.
  // (The server says "not enough verified data" here, which reads as a fault.)
  if (rows.length > 0 && rows.every((r) => r.question)) {
    return { kcal: 0, display: PICK_AN_OPTION, notCounted: 0 };
  }
  const notCounted = rows.filter((r) => r.kcal == null).length;
  const confirming = rows.filter((r) => r.requires_confirmation).length;
  const countedRows = rows.filter((r) => r.kcal != null && !r.requires_confirmation);
  const estimated = countedRows.filter(
    (r) => r.provenance === 'ai_estimate' || r.provenance === 'analog_estimate' || r.band === 'low',
  ).length;
  // Row kcal are the integers the rows show, so the sum matches what is on screen.
  const kcal = countedRows.reduce((a, r) => a + Math.round(r.kcal as number), 0);
  const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
  if (countedRows.length === 0) {
    const display = confirming
      ? `${plural(confirming, 'item', 'items')} need${confirming > 1 ? '' : 's'} confirming`
      : 'not enough verified data';
    return { kcal: 0, display, notCounted };
  }
  const parts = [formatTotalKcal(kcal, estimated > 0, estimated === 0)];
  if (estimated) parts.push(plural(estimated, 'estimate', 'estimates'));
  if (confirming) parts.push(`${plural(confirming, 'item', 'items')} need${confirming > 1 ? '' : 's'} confirming`);
  if (notCounted) parts.push(`${plural(notCounted, 'item', 'items')} not counted`);
  return { kcal, display: parts.join(' · '), notCounted };
}

/** True when any row in a day/meal carries an estimate-tier provenance. */
export function hasEstimateItem(
  rows: readonly { provenance?: string | null }[],
): boolean {
  return rows.some(
    (r) => r.provenance === 'ai_estimate' || r.provenance === 'analog_estimate',
  );
}
