// src/lib/share-day.ts
// "Share my day": the pure model and layout of the share card, kept free of
// React Native so tests/share-day.test.js can check it under node. The view
// (components/share-day-card.tsx) only draws what this returns.
//
// What the card shows, and what it refuses to: kcal eaten / target, the three
// macros, the meals with their provenance pills (the honesty angle), a footer.
// No name, handle or photo; no weight, water, deficit/surplus or streak —
// nothing that reads as a scoreboard. Light theme, always.

export const CARD_W = 1080;
export const CARD_H = 1350;   // 4:5
export const MAX_ROWS = 8;

export const FOOTER_LINE = 'Numbers, not judgments.';
export const FOOTER_LINK = 'calibreta.fit';
export const FIRST_SHARE_NOTE = 'This shares only what’s on the card, nothing else.';

export type Provenance =
  | 'expert_verified' | 'verified' | 'ifct_verified' | 'verified_packaged' | 'composed'
  | 'user_entry' | 'user_recipe' | 'analog_estimate' | 'ai_estimate' | string;

export interface DayEntryLike {
  name: string;
  quantity?: number | null;
  unit?: string | null;
  kcal: number | null;
  provenance?: Provenance | null;
}

export interface DayTotalsLike {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
}

export type PillTone = 'measured' | 'calculated' | 'estimate' | 'neutral';

export interface CardRow {
  name: string;
  detail: string;    // "2 pieces · 200 kcal"
  pill: string;      // "Verified", "Calculated", "Your entry", "Estimate", "Label"
  tone: PillTone;
}

export interface ShareCardModel {
  dateLabel: string;          // "Mon 20 Oct"
  eaten: number;              // kcal, integer
  target: number;             // kcal, integer (0 when unknown)
  progress: number;           // 0..1, eaten/target clamped (never "over" styling)
  macros: { protein: number; carbs: number; fat: number };   // grams, integers
  rows: CardRow[];            // at most MAX_ROWS
  moreCount: number;          // rows not shown
  footer: { line: string; link: string };
}

const PILL: Record<string, { label: string; tone: PillTone }> = {
  expert_verified:   { label: 'Verified',   tone: 'measured' },
  verified:          { label: 'Verified',   tone: 'measured' },
  ifct_verified:     { label: 'Verified',   tone: 'measured' },
  verified_packaged: { label: 'Label',      tone: 'neutral' },
  composed:          { label: 'Calculated', tone: 'calculated' },
  user_entry:        { label: 'Your entry', tone: 'calculated' },
  user_recipe:       { label: 'Your recipe', tone: 'calculated' },
  user_label:        { label: 'Your label', tone: 'calculated' },
  analog_estimate:   { label: 'Estimate',   tone: 'estimate' },
  ai_estimate:       { label: 'Estimate',   tone: 'estimate' },
};

export function pillFor(provenance: Provenance | null | undefined): { label: string; tone: PillTone } {
  return (provenance && PILL[provenance]) || { label: 'Logged', tone: 'neutral' };
}

export function formatQty(quantity: number | null | undefined, unit: string | null | undefined): string | null {
  if (quantity == null || unit == null || !Number.isFinite(Number(quantity))) return null;
  const q = Number(quantity);
  const qs = Number.isInteger(q) ? String(q) : String(Math.round(q * 10) / 10);
  if (unit === 'piece') return `${qs} piece${q === 1 ? '' : 's'}`;
  return `${qs} ${unit}`;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDateLabel(d: Date): string {
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** Build the card from today's rows and totals. Rows are shown in log order;
 *  the ninth onwards collapse to "+N more". Row kcal is the integer the diary
 *  shows (the sum-of-shown rule: the eaten figure is the sum of those). */
export function buildShareCard(
  entries: DayEntryLike[],
  totals: DayTotalsLike | null,
  targetKcal: number | null | undefined,
  now: Date,
): ShareCardModel {
  const shown = entries.slice(0, MAX_ROWS);
  const rows: CardRow[] = shown.map((e) => {
    const kcal = e.kcal == null ? null : Math.round(Number(e.kcal) || 0);
    const qty = formatQty(e.quantity, e.unit);
    const estimate = e.provenance === 'ai_estimate' || e.provenance === 'analog_estimate';
    const kcalText = kcal == null ? '—' : `${estimate ? '≈' : ''}${kcal.toLocaleString()} kcal`;
    const p = pillFor(e.provenance);
    return { name: e.name, detail: qty ? `${qty} · ${kcalText}` : kcalText, pill: p.label, tone: p.tone };
  });
  const eaten = Math.round(entries.reduce((n, e) => n + Math.round(Number(e.kcal) || 0), 0));
  const target = Math.max(0, Math.round(Number(targetKcal) || 0));
  const progress = target > 0 ? Math.min(1, eaten / target) : 0;
  return {
    dateLabel: formatDateLabel(now),
    eaten,
    target,
    progress,
    macros: {
      protein: Math.round(Number(totals?.protein_g) || 0),
      carbs: Math.round(Number(totals?.carbs_g) || 0),
      fat: Math.round(Number(totals?.fat_g) || 0),
    },
    rows,
    moreCount: Math.max(0, entries.length - shown.length),
    footer: { line: FOOTER_LINE, link: FOOTER_LINK },
  };
}

// ── Layout: fixed vertical geometry so the view and the test agree ────────────

export const LAYOUT = {
  padX: 72,
  header: { top: 64, height: 72 },          // mark + date
  ring: { top: 160, size: 380 },            // ring block (ring + centre numbers) → 540
  macros: { top: 580, height: 80 },         // → 660
  list: { top: 704, rowHeight: 52, gap: 6 },// 8 rows → 1162; "+N more" → 1208
  more: { height: 40 },
  footer: { height: 110 },                  // pinned to the bottom: top 1240
} as const;

export interface CardLayout {
  rowsTop: number;
  rowTops: number[];
  moreTop: number | null;
  listBottom: number;
  footerTop: number;
  fits: boolean;
}

/** Vertical positions for a model. `fits` is true when the list (with its
 *  "+N more" line) ends above the footer. With MAX_ROWS = 8 it always does;
 *  the test pins that so a future row-height change cannot silently overlap. */
export function layoutShareCard(model: ShareCardModel): CardLayout {
  const { list, more, footer } = LAYOUT;
  const rowTops = model.rows.map((_, i) => list.top + i * (list.rowHeight + list.gap));
  const listEnd = model.rows.length ? rowTops[rowTops.length - 1] + list.rowHeight : list.top;
  const moreTop = model.moreCount > 0 ? listEnd + list.gap : null;
  const listBottom = moreTop != null ? moreTop + more.height : listEnd;
  const footerTop = CARD_H - footer.height;
  return { rowsTop: list.top, rowTops, moreTop, listBottom, footerTop, fits: listBottom <= footerTop - 24 };
}
