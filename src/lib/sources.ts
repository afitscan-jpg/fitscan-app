// src/lib/sources.ts
// Where the app's numbers come from, for Settings → Data sources and the badge
// sheet. GET /sources (public) is the truth — it carries the exact credit lines
// and omits IFCT while the server's restricted-source flag is off. The static
// list is the fallback when the server is unreachable or older than /sources.

import { apiFetch } from './api';

export interface DataSource {
  key: string;
  name: string;
  badge: string;
  licence: string;
  attribution: string;
  url: string;
}

export const FALLBACK_SOURCES: DataSource[] = [
  { key: 'usda', name: 'USDA FoodData Central', badge: 'USDA verified', licence: 'Public domain (CC0)',
    attribution: 'USDA FoodData Central (public domain).', url: 'https://fdc.nal.usda.gov/' },
  { key: 'cofid', name: "McCance and Widdowson's CoFID 2021 (UK)", badge: 'UK lab data (CoFID)', licence: 'Open Government Licence v3.0',
    attribution: "Contains public sector information licensed under the Open Government Licence v3.0. Source: Public Health England, McCance and Widdowson's The Composition of Foods Integrated Dataset 2021.",
    url: 'https://www.gov.uk/government/publications/composition-of-foods-integrated-dataset-cofid' },
  { key: 'off', name: 'Open Food Facts', badge: 'From label · Open Food Facts', licence: 'Open Database Licence (ODbL)',
    attribution: 'Open Food Facts (ODbL).', url: 'https://world.openfoodfacts.org/' },
];

/** What each badge means, in one plain sentence. */
export const BADGE_MEANINGS: { badge: string; meaning: string }[] = [
  { badge: 'USDA verified', meaning: 'Measured in a laboratory and published by the US Department of Agriculture.' },
  { badge: 'UK lab data (CoFID)', meaning: 'Measured in a laboratory and published in the UK government’s food composition tables.' },
  { badge: 'Verified by RD', meaning: 'Checked by a registered dietitian against a published table.' },
  { badge: 'From label · Open Food Facts', meaning: 'Copied from the product’s nutrition label, as recorded by Open Food Facts.' },
  { badge: 'From your label photo', meaning: 'Read from your photo of the pack’s nutrition table and checked by you. Only you see it.' },
  { badge: 'Calculated', meaning: 'Worked out from measured ingredients and a standard recipe.' },
  { badge: 'Closest USDA match', meaning: 'USDA has no entry for this exact food, so the numbers are its nearest one (often a US recipe of the dish). Shown as approximate.' },
  { badge: 'Your entry / Your recipe', meaning: 'Numbers you entered, or worked out from your own recipe.' },
  { badge: 'Estimated / Rough estimate', meaning: 'Our best estimate — shown as a range, never presented as measured.' },
];

/** BADGE_MEANINGS plus a line for any source badge the server lists that we
 *  have no sentence for (IFCT, once it is enabled server-side). */
export function badgeMeanings(sources: DataSource[]): { badge: string; meaning: string }[] {
  const known = new Set(BADGE_MEANINGS.map((b) => b.badge));
  const extra = sources
    .filter((s) => !known.has(s.badge))
    .map((s) => ({ badge: s.badge, meaning: `Measured in a laboratory and published in ${s.name}.` }));
  return [...BADGE_MEANINGS.slice(0, 2), ...extra, ...BADGE_MEANINGS.slice(2)];
}

export async function fetchSources(): Promise<DataSource[]> {
  try {
    const r = await apiFetch<{ sources: DataSource[] }>('/sources');
    return Array.isArray(r.sources) && r.sources.length ? r.sources : FALLBACK_SOURCES;
  } catch {
    return FALLBACK_SOURCES;
  }
}

/** The display name for a source key on an item ("cofid" → the CoFID line). */
export function sourceName(key: string | null | undefined): string | null {
  if (!key) return null;
  return FALLBACK_SOURCES.find((s) => s.key === key)?.name ?? null;
}
