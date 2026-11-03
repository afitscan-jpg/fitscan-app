// src/lib/label.ts
// The label-photo fallback (phase 1, private). When Open Food Facts doesn't have
// a barcode, the user photographs the nutrition table; the server reads it into
// per-100 g/ml numbers (POST /scan/label), the user checks them, and confirm
// saves the product as theirs (POST /scan/label/confirm, provenance user_label).
// Their next scan of that barcode answers from it, badged "From your label photo".
//
// The server owns every number and re-checks everything on confirm. The limits
// and energy check below MIRROR backend label_reader.py so the form can say, as
// the user types, whether Confirm will be accepted.

import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { authFetch, PaywallError, RequestRefusedError, TimeoutError } from './api';

/** Long side sent to the model (gpt-4o, detail high). */
export const LABEL_LONG_SIDE_PX = 1024;

export type LabelField =
  | 'kcal' | 'protein' | 'carb' | 'sugars' | 'added_sugars' | 'fibre' | 'polyols'
  | 'fat' | 'sat_fat' | 'trans_fat' | 'cholesterol_mg' | 'sodium_mg' | 'salt';
export type LabelValues = Partial<Record<LabelField, number | null>>;

export interface EnergyCheck {
  status: 'ok' | 'mismatch' | 'unknown';
  label_kcal: number | null;
  expected_kcal: number | null;
  tolerance_kcal: number | null;
}

export interface LabelProblem { field: LabelField | 'name'; message: string }

export interface LabelDraft {
  read_id: string;
  barcode: string;
  name: string | null;
  brand: string | null;
  basis_unit: 'g' | 'ml';
  read_basis: 'per_100g' | 'per_100ml' | 'per_serve' | 'per_pack';
  values: LabelValues;
  serving: number | null;
  pack: number | null;
  notes: string[];
  problems: LabelProblem[];
  energy_check: EnergyCheck;
  unreadable: string[];
}

export type LabelError =
  | { kind: 'unreadable'; reason: string }      // no table / blurry / no serving or pack size
  | { kind: 'limit'; message: string }          // 10 a day / 3 per barcode (server's words)
  | { kind: 'offline' }                         // no connection or timed out: retry the same photo
  | { kind: 'paywall'; error: PaywallError }
  | { kind: 'disabled' }                        // kill switch off
  | { kind: 'server' };

export class LabelRequestError extends Error {
  constructor(public readonly detail: LabelError) {
    super(detail.kind);
    this.name = 'LabelRequestError';
  }
}

// ── Mirrors of label_reader.py (keep in step; tests/label.test.js) ───────────

const PART_SLACK_G = 0.5;
const LIMITS: Record<LabelField, number> = {
  kcal: 900, protein: 100, carb: 100, sugars: 100, added_sugars: 100, fibre: 100, polyols: 100,
  fat: 100, sat_fat: 100, trans_fat: 100, cholesterol_mg: 3000, sodium_mg: 40000, salt: 100,
};
const REQUIRED: LabelField[] = ['kcal', 'protein', 'carb', 'fat'];

/** Numbers no label can print (never overridable). Same rules as the server. */
export function hardProblems(v: LabelValues): LabelProblem[] {
  const out: LabelProblem[] = [];
  for (const k of REQUIRED) if (v[k] == null) out.push({ field: k, message: 'Needed — read it off the label.' });
  for (const k of Object.keys(LIMITS) as LabelField[]) {
    const x = v[k];
    if (x == null) continue;
    if (x < 0) out.push({ field: k, message: "Can't be negative." });
    else if (x > LIMITS[k]) {
      const unit = k === 'kcal' ? 'kcal' : k.endsWith('_mg') ? 'mg' : 'g';
      out.push({ field: k, message: `More than ${LIMITS[k]} ${unit} per 100 isn't possible.` });
    }
  }
  const part = (child: LabelField, parent: LabelField, label: string) => {
    const c = v[child], p = v[parent];
    if (c != null && p != null && c > p + PART_SLACK_G) out.push({ field: child, message: `Can't be more than ${label}.` });
  };
  part('sugars', 'carb', 'carbohydrate');
  part('added_sugars', 'sugars', 'total sugars');
  part('polyols', 'carb', 'carbohydrate');
  const { sat_fat, trans_fat, fat } = v;
  if (fat != null && (sat_fat ?? 0) + (trans_fat ?? 0) > fat + PART_SLACK_G) {
    out.push({ field: 'sat_fat', message: "Saturated + trans fat can't be more than total fat." });
  }
  const { protein, carb } = v;
  if (protein != null && carb != null && fat != null && protein + carb + fat > 105) {
    out.push({ field: 'carb', message: 'Protein, carbs and fat add up to more than 100 g.' });
  }
  return out;
}

/** 4P + 4C + 9F within 20% of the label's kcal (±15 kcal under 50 kcal/100),
 *  trying both fibre counts and polyols at 2 kcal/g (FSSAI reg. 5(3)(e)). */
export function energyCheck(v: LabelValues): EnergyCheck {
  const { kcal, protein: p, carb: c, fat: f } = v;
  if (kcal == null || p == null || c == null || f == null) {
    return { status: 'unknown', label_kcal: kcal ?? null, expected_kcal: null, tolerance_kcal: null };
  }
  const fib = v.fibre ?? 0, poly = v.polyols ?? 0;
  const variants = [4 * p + 4 * c + 9 * f];
  if (fib) variants.push(4 * p + 4 * Math.max(c - fib, 0) + 2 * fib + 9 * f);
  if (poly) {
    variants.push(4 * p + 4 * Math.max(c - fib - poly, 0) + 2 * fib + 2 * poly + 9 * f);
    variants.push(4 * p + 4 * Math.max(c - poly, 0) + 2 * poly + 9 * f);
  }
  const tol = kcal < 50 ? 15 : 0.2 * kcal;
  const best = variants.reduce((a, e) => (Math.abs(e - kcal) < Math.abs(a - kcal) ? e : a));
  return {
    status: Math.abs(best - kcal) <= tol ? 'ok' : 'mismatch',
    label_kcal: Math.round(kcal), expected_kcal: Math.round(best), tolerance_kcal: Math.round(tol),
  };
}

/** Can Confirm be pressed? Hard problems never; a failed energy check only with the override. */
export function canConfirm(v: LabelValues, name: string, override: boolean): boolean {
  if (!name.trim() || hardProblems(v).length > 0) return false;
  const e = energyCheck(v);
  return e.status === 'ok' || (e.status === 'mismatch' && override);
}

/** The long-side resize the server expects, as manipulator dimensions. */
export function resizeTarget(w: number, h: number, max = LABEL_LONG_SIDE_PX): { width: number; height: number } | null {
  if (!(w > 0 && h > 0) || Math.max(w, h) <= max) return null;
  return w >= h ? { width: max, height: Math.round((h * max) / w) } : { width: Math.round((w * max) / h), height: max };
}

// ── I/O ───────────────────────────────────────────────────────────────────────

async function prepare(uri: string, width: number, height: number): Promise<string> {
  const target = resizeTarget(width, height);
  const ctx = ImageManipulator.manipulate(uri);
  if (target) ctx.resize(target);
  const img = await ctx.renderAsync();
  const out = await img.saveAsync({ format: SaveFormat.JPEG, compress: 0.7 });
  return out.uri;
}

async function errorFrom(res: Response): Promise<LabelError> {
  const body = (await res.json().catch(() => ({}))) as { detail?: { error?: string; reason?: string } };
  const err = body.detail?.error;
  if (res.status === 503 && err === 'label_disabled') return { kind: 'disabled' };
  if (res.status === 422 && (err === 'unreadable' || err === 'bad_photo')) {
    return { kind: 'unreadable', reason: body.detail?.reason ?? 'unreadable' };
  }
  return { kind: 'server' };
}

function rethrow(e: unknown): never {
  if (e instanceof LabelRequestError) throw e;
  if (e instanceof PaywallError) throw new LabelRequestError({ kind: 'paywall', error: e });
  if (e instanceof RequestRefusedError) throw new LabelRequestError({ kind: 'limit', message: e.message });
  if (e instanceof TimeoutError || (e instanceof TypeError)) throw new LabelRequestError({ kind: 'offline' });
  throw new LabelRequestError({ kind: 'offline' });
}

/** Resize and send the photo. Throws LabelRequestError. */
export async function readLabel(photo: { uri: string; width: number; height: number }, barcode: string): Promise<LabelDraft> {
  try {
    const uri = await prepare(photo.uri, photo.width, photo.height);
    const form = new FormData();
    // React Native's FormData takes a file descriptor object; fetch sets the boundary.
    form.append('image', { uri, name: 'label.jpg', type: 'image/jpeg' } as unknown as Blob);
    form.append('barcode', barcode);
    const res = await authFetch('/scan/label', { method: 'POST', body: form });
    if (!res.ok) throw new LabelRequestError(await errorFrom(res));
    return (await res.json()) as LabelDraft;
  } catch (e) {
    rethrow(e);
  }
}

export interface ConfirmedLabel {
  user_food_id: string;
  name: string;
  badge: string;
  overridden: boolean;
  portions: { pack?: number; serving?: number };
  basis_unit: 'g' | 'ml';
}

export async function confirmLabel(draft: LabelDraft, edits: {
  name: string; brand: string | null; values: LabelValues; override: boolean;
}): Promise<ConfirmedLabel> {
  try {
    const res = await authFetch('/scan/label/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        read_id: draft.read_id, barcode: draft.barcode, name: edits.name, brand: edits.brand,
        basis_unit: draft.basis_unit, values: { ...draft.values, ...edits.values },
        serving: draft.serving, pack: draft.pack, override: edits.override,
      }),
    });
    if (!res.ok) throw new LabelRequestError(await errorFrom(res));
    return (await res.json()) as ConfirmedLabel;
  } catch (e) {
    rethrow(e);
  }
}

/** Copy for each failure. Never blames the user; always leaves a way forward. */
export function labelErrorCopy(e: LabelError): { title: string; body: string } {
  switch (e.kind) {
    case 'unreadable':
      if (e.reason === 'no_serving_size') {
        return { title: "Couldn't read that — try closer, flat, good light", body: 'Include the serving size (e.g. “per 30 g”) in the photo so we can work out per 100 g.' };
      }
      if (e.reason === 'no_pack_size') {
        return { title: "Couldn't read that — try closer, flat, good light", body: 'Include the net weight of the pack in the photo.' };
      }
      return { title: "Couldn't read that — try closer, flat, good light", body: 'Fill the frame with the nutrition table, hold the pack flat, and avoid glare.' };
    case 'limit':
      return { title: 'Taking a break from label photos', body: e.message };
    case 'offline':
      return { title: "Couldn't reach us", body: 'Check your connection and try again — your photo is still here.' };
    case 'paywall':
      return { title: "You've used today's AI reads", body: 'Reading a label uses one. Type what it is instead — that always works.' };
    case 'disabled':
      return { title: 'Label reading is paused', body: 'Type what it is instead, and we’ll log it from the description.' };
    default:
      return { title: 'Something went wrong on our side', body: 'Try again in a moment, or type what it is.' };
  }
}
