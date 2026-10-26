export type VerdictColor = 'green' | 'amber' | 'red' | 'grey';
export type Grade = 'A' | 'B' | 'C' | 'D' | 'E';
export type Verdict = 'Good' | 'OK' | 'Avoid' | 'Unknown';

export interface ScanNutrients {
  energy_kcal: number | null;
  sugars_g: number | null;
  fat_g: number | null;
  saturated_fat_g: number | null;
  carbs_g: number | null;
  salt_g: number | null;
  protein_g: number | null;
  fiber_g: number | null;
}

// One "What's in this" line. tag drives the colour: high→amber, good→sage,
// neutral/missing→muted. `detail` is a plain fact ("28 g/100g") or an honest
// missing line ("No fibre figure on this label").
export type FactTag = 'high' | 'good' | 'neutral' | 'missing';
export interface NutrientFact {
  label: string;
  detail: string;
  tag: FactTag;
}

export interface ScanResult {
  score: number | null;   // null when the food couldn't be graded (unknown)
  grade: Grade | null;    // null when the food couldn't be graded (unknown)
  verdict: Verdict;
  verdict_color: VerdictColor;
  headline_hinglish: string;
  flags: string[];
  nutrients: ScanNutrients;       // always per 100 g/ml
  nutrient_facts?: NutrientFact[];  // "What's in this" lines (per 100 g/ml)
  is_beverage: boolean;
  serving_g?: number | null;      // OFF serving size (g/ml); null/absent if unknown
  scored_basis?: 'serving' | 'per_100g';
}

/** C1 — per-scan diagnostics from the backend. Rendered as a one-line monospace
 *  footer on non-ok screens in dev/preview builds, so a field report carries the
 *  truth instead of "it didn't work". */
export interface ScanDiag {
  barcode: string;
  status: string;
  source: string | null;
  ms: number;
  off_status: number | null;
  off_ms: number | null;
  off_error: string | null;
  /** HTTP status of OUR backend's reply, or null when no reply was received
   *  (timeout, no network). Set by the app, not the server. */
  http_status: number | null;
}

export interface ScanResponse {
  status: 'ok' | 'not_found' | 'unavailable';
  barcode: string;
  /** "off" | "cache" | "user_label" (the user's own label photo). */
  source?: string | null;
  name: string;
  brand: string;
  image_url: string | null;
  /** Where the numbers came from, e.g. "verified_packaged" or "user_label". */
  provenance?: string | null;
  /** e.g. "From label · Open Food Facts" or "From your label photo". */
  badge?: string | null;
  low_confidence?: boolean;
  note?: string | null;
  // OFF's own Nutri-Score letter, shown alongside our verdict when present.
  nutrition_grade?: Grade | string | null;
  grade_attribution?: string | null;
  grade_basis?: 'nutriscore' | 'label_facts' | 'macros_only' | null;
  result?: ScanResult;
  diag?: ScanDiag;
}
