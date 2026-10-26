// src/lib/text-log.ts
// Text food logging via POST /log/text. The backend parses the text, resolves
// each food against the verified registry, and returns provenance-tagged items
// with pre-formatted display strings (display_kcal, total.display) that the UI
// renders VERBATIM — the trust model lives in those strings, so we never reformat
// or round them here.
//
// authFetch attaches the bearer token and throws PaywallError on 402, so callers
// get the same paywall path as every other AI endpoint.

import { authFetch, PaywallError, RequestRefusedError, TimeoutError } from './api';
import { emitLogsChanged } from './log-events';

export type Provenance =
  | 'expert_verified'
  | 'verified'            // USDA FoodData Central
  | 'ifct_verified'       // Indian Food Composition Tables 2017 (NIN)
  | 'verified_packaged'
  | 'composed'
  | 'user_entry'          // the user's own food, private
  | 'user_recipe'         // the user's own recipe, private
  | 'user_label'          // read from the user's photo of the pack, confirmed; private
  | 'analog_estimate'
  | 'ai_estimate';

export interface TextLogItem {
  name: string;
  qty: number;
  unit: string;
  grams: number | null;
  kcal: number | null;
  protein: number | null;
  carb: number | null;
  fat: number | null;
  fiber: number | null;
  provenance: Provenance | string;
  badge: string;
  confidence: number;
  band: string;
  display_kcal: string;              // already formatted — render verbatim
  canonical_food_id: string | null;
  /** Set instead of canonical_food_id when the match was the user's own food
   *  or recipe (Sprint 4). Private to this user. */
  user_food_id?: string | null;
  needs_clarification: boolean;
  modifier_note: string | null;
  /** The portion is implausibly large ("500 rotis"). The number is real but
   *  UNENDORSED: the backend did NOT write it to the diary. Show the prompt and
   *  let the user confirm or correct — never drop it silently. */
  requires_confirmation?: boolean;
  /** Honest prompt for a held item, e.g. "500 pieces of Roti is about 59,800
   *  kcal — did you mean 5?". Rendered verbatim. */
  clarification?: string | null;
  /** Which published table the number came from ("usda", "cofid", "off"…)
   *  and its exact credit line — shown when the badge is tapped. */
  source?: string | null;
  attribution?: string | null;
  /** The typed word is ambiguous ("aloo bhaji": fritter or sabzi?). Nothing
   *  was logged for it; the card shows the options as chips. An option with
   *  no canonical_food_id has no registry row — it logs as an estimate. */
  question?: TextLogQuestion | null;
}

export interface TextLogQuestion {
  term: string;
  question: string;
  options: { label: string; canonical_food_id: string | null; name: string | null }[];
}

/** The chips for a question: one per option that has a registry row, plus a
 *  single "Something else" (an estimate) when any option has none — or when
 *  none resolved at all, so the user is never left with no way forward. */
export function questionChips(q: TextLogQuestion): {
  choices: { label: string; canonicalFoodId: string }[];
  other: boolean;
} {
  const choices = q.options
    .filter((o) => !!o.canonical_food_id)
    .map((o) => ({ label: o.label, canonicalFoodId: o.canonical_food_id as string }));
  return { choices, other: choices.length === 0 || q.options.some((o) => !o.canonical_food_id) };
}

export interface TextLogTotal {
  kcal: number;
  /** Already formatted — render VERBATIM. Now a RANGE when any item was an
   *  estimate ("150–230 kcal · 1 estimate"), and carries "N items need
   *  confirming" for held items. Never a bare "≈188" over an estimate. */
  display: string;
  counted_items: number;             // EXCLUDES items awaiting confirmation
  /** Was missing from this interface entirely (audit D-28) — the backend has
   *  always sent it. */
  estimated_items: number;
  unverified_items: number;
  /** How many items are held pending the user's confirmation. */
  needs_confirmation_items?: number;
  /** True when any counted item was estimate-tier, i.e. `display` is a range. */
  has_estimate?: boolean;
}

export interface TextLogResponse {
  items: TextLogItem[];
  total: TextLogTotal;
  meal: string;
  logged: boolean;
  food_log_ids?: string[];   // ids of the diary rows written by the backend
}

// The user's local calendar day (not UTC), so the backend writes food_logs.log_date
// to the same day the home calorie ring queries.
function localDate(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Runtime shape guard: the card renders result.items.map / result.total.display
// straight off this response. Confirm those exist before trusting the cast.
function isTextLogResponse(x: unknown): x is TextLogResponse {
  if (!x || typeof x !== 'object') return false;
  const r = x as { items?: unknown; total?: unknown };
  if (!Array.isArray(r.items)) return false;
  const t = r.total as { display?: unknown } | null | undefined;
  return !!t && typeof t.display === 'string';
}

/** Thrown when /log/confirm refuses a still-absurd quantity (HTTP 409). Carries
 *  the fresh prompt so the sheet can ask again rather than fail. */
export class NeedsConfirmationError extends Error {
  constructor(
    public readonly clarification: string,
    public readonly kcal: number | null,
  ) {
    super(clarification);
    this.name = 'NeedsConfirmationError';
  }
}

/**
 * Write a HELD item to the diary — the user either confirmed the amount or
 * corrected it.
 *
 * This is a dedicated endpoint, NOT a re-POST of /log/text: re-posting would
 * re-run the LLM extraction, costing another AI credit and possibly resolving to
 * something different from what the user is looking at. /log/confirm makes no
 * model call, so it is free and deterministic. The numbers are re-derived
 * server-side from (canonical_food_id, qty, unit) — the client never supplies
 * kcal, so the server stays the only source of numbers.
 *
 * Pass `confirmed: true` for "yes, I really ate that much". Leave it off when
 * the user EDITED the quantity: a corrected amount is then re-checked normally,
 * so 5 just logs and 400 asks again.
 */
/** The server answered /log/text or /log/confirm with a non-OK status that is
 *  not a paywall, refusal or confirmation ask. `status` tells the UI whether it
 *  was our fault (5xx) or the input's (4xx). */
export class TextLogRequestError extends Error {
  constructor(public readonly status: number, path: string) {
    super(`${path} failed: ${status}`);
    this.name = 'TextLogRequestError';
  }
}

/** One message per failure class, so the card never says "please try again"
 *  when retrying is the wrong advice. Paywall and refusal are handled by the
 *  caller first (they carry their own copy); this covers the rest.
 *    no answer / timeout            -> no connection
 *    5xx                            -> server error (ours, retry later)
 *    4xx                            -> the input could not be understood
 *    anything else                  -> the generic retry line */
export function messageForLogError(e: unknown): string {
  if (e instanceof RequestRefusedError) return e.message;
  if (e instanceof TimeoutError) return 'No connection — the server did not answer. Check your network and try again.';
  if (e instanceof TypeError) return 'No connection — check your network and try again.';   // fetch: network request failed
  if (e instanceof TextLogRequestError) {
    if (e.status >= 500) return 'Server error — that one is on our side, not yours. Try again in a minute.';
    return "Didn't understand that — try the food and amount, like '2 roti' or 'a bowl of dal'.";
  }
  if (e instanceof PaywallError) return e.message;
  return "Couldn't log that — please try again.";
}

/** /log/confirm's answer: the row it wrote, as the card should now show it. */
export interface ConfirmedLog {
  logged: boolean;
  food_log_ids: string[];
  item?: Pick<TextLogItem, 'name' | 'qty' | 'unit' | 'kcal' | 'provenance' | 'badge' | 'display_kcal' | 'canonical_food_id'>
    & { band?: string; source?: string | null; attribution?: string | null };
}

export async function confirmLogItem(opts: {
  canonicalFoodId: string | null;
  userFoodId?: string | null;
  qty: number;
  unit: string;
  meal: string;
  confirmed?: boolean;
}): Promise<ConfirmedLog> {
  const res = await authFetch('/log/confirm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      canonical_food_id: opts.canonicalFoodId,
      user_food_id: opts.userFoodId ?? null,
      qty: opts.qty,
      unit: opts.unit,
      meal: opts.meal,
      date: localDate(),
      confirmed: opts.confirmed === true,
    }),
  });
  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) as {
      detail?: { clarification?: string; kcal?: number };
    };
    throw new NeedsConfirmationError(
      body.detail?.clarification ?? 'That amount looks unusually large — confirm to log it.',
      body.detail?.kcal ?? null,
    );
  }
  if (!res.ok) throw new TextLogRequestError(res.status, 'log/confirm');
  const out = (await res.json()) as ConfirmedLog;
  // The backend wrote the diary row, not db.ts — fire the change signal here so
  // Insights refetches and Home can reveal the new row (see [[log-events]]).
  if (out.logged) emitLogsChanged();
  return out;
}

export async function logTextFood(
  text: string,
  meal: string,
  opts: { skipQuestions?: boolean } = {},
): Promise<TextLogResponse> {
  const res = await authFetch('/log/text', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // ask_questions: this app can show chips, so ambiguous words come back as
    // a question (older apps never send it and get an estimate). skip_questions:
    // the user already answered "something else" — estimate, don't ask again.
    body: JSON.stringify({
      text, meal, date: localDate(),
      ask_questions: opts.skipQuestions !== true,
      skip_questions: opts.skipQuestions === true,
    }),
  });
  if (!res.ok) throw new TextLogRequestError(res.status, 'log/text');
  const data = (await res.json()) as unknown;
  // Malformed body → throw so the card's existing catch shows the inline error.
  if (!isTextLogResponse(data)) throw new Error('Malformed /log/text response');
  if (data.logged || (data.food_log_ids?.length ?? 0) > 0) emitLogsChanged();
  return data;
}
