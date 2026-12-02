// src/lib/billing.ts
// Google Play subscriptions through RevenueCat (react-native-purchases 11.0.3,
// no config plugin). Calibreta Premium: product calibreta_premium_monthly, base
// plan "monthly"; RevenueCat entitlement "premium", offering "default" → Monthly.
//
// The server is the source of truth. A purchase here only reaches Google Play;
// premium switches on when the backend records it (RevenueCat webhook, or
// POST /me/entitlement/sync right after the purchase), and the app waits for
// that (billing-core.confirmPremium) — it never unlocks on its own.
//
// No EXPO_PUBLIC_REVENUECAT_ANDROID_KEY in the build, or not Android → billing is
// "unavailable": nothing is configured, and the paywall says subscriptions can't
// be bought in this build. Nothing here throws to a caller.

import { Linking, Platform } from 'react-native';
import Purchases, { LOG_LEVEL, type PurchasesPackage } from 'react-native-purchases';

import { authFetch } from './api';
import {
  confirmPremium,
  manageUrl,
  nextRcUser,
  pickMonthly,
  PREMIUM_ENTITLEMENT,
  purchaseFailure,
  type ConfirmResult,
  type PurchaseFailure,
} from './billing-core';
import { getEntitlement, type Entitlement } from './entitlement';
import { supabase } from './supabase';

const RC_KEY = (process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY ?? '').trim();

export function billingAvailable(): boolean {
  return Platform.OS === 'android' && RC_KEY.length > 0;
}

// The RevenueCat user the SDK is configured as (the Supabase uid), or null
// before configure. Every SDK call waits on `ready`.
let rcUser: string | null = null;
let ready: Promise<boolean> | null = null;
let listening = false;

/**
 * Configure RevenueCat as the signed-in Supabase user. Called once the session
 * exists (_layout.tsx, after ensureSession). Later uid changes (Start fresh,
 * sign in to an email account, delete) are followed by the auth listener.
 */
export function initBilling(uid: string | null): Promise<boolean> {
  if (!billingAvailable() || !uid) return Promise.resolve(false);
  if (!ready) {
    ready = (async () => {
      try {
        if (__DEV__) void Purchases.setLogLevel(LOG_LEVEL.WARN);
        Purchases.configure({ apiKey: RC_KEY, appUserID: uid });
        rcUser = uid;
        return true;
      } catch (e) {
        console.warn('[billing] configure failed', e);
        ready = null;          // a later call may try again
        return false;
      }
    })();
  }
  if (!listening) {
    listening = true;
    supabase.auth.onAuthStateChange((_event, session) => {
      void followUser(session?.user?.id ?? null);
    });
  }
  return ready;
}

// Serialised so two quick auth events can't interleave logIn calls.
let following: Promise<void> = Promise.resolve();
function followUser(uid: string | null): Promise<void> {
  following = following.then(async () => {
    if (!ready || !(await ready)) return;
    const next = nextRcUser(rcUser, uid);
    if (!next) return;
    try {
      await Purchases.logIn(next);
      rcUser = next;
    } catch (e) {
      console.warn('[billing] logIn failed', e);
    }
  });
  return following;
}

/** Configured and usable? Starts billing on first use if launch couldn't (offline then). */
async function isReady(): Promise<boolean> {
  if (!billingAvailable()) return false;
  if (!ready) {
    try {
      const { data } = await supabase.auth.getSession();
      return await initBilling(data.session?.user?.id ?? null);
    } catch {
      return false;
    }
  }
  try { return await ready; } catch { return false; }
}

// ── Offer ────────────────────────────────────────────────────────────────────

export interface Offer {
  pkg: PurchasesPackage;
  priceString: string;        // from the store, e.g. "₹199.00"
}

/** The monthly package and its store price, or null (unavailable / not loaded). */
export async function loadOffer(): Promise<Offer | null> {
  if (!(await isReady())) return null;
  try {
    const pkg = pickMonthly(await Purchases.getOfferings());
    return pkg ? { pkg, priceString: pkg.product.priceString } : null;
  } catch (e) {
    console.warn('[billing] offerings failed', e);
    return null;
  }
}

// ── Server side ──────────────────────────────────────────────────────────────

function toEntitlement(json: Record<string, unknown>): Entitlement {
  const status = json.status;
  return {
    status: status === 'trial' || status === 'premium' ? status : 'free',
    trial_ends: typeof json.trial_ends === 'string' ? json.trial_ends : null,
    ai_used_today: typeof json.ai_used_today === 'number' ? json.ai_used_today : 0,
    ai_limit: typeof json.ai_limit === 'number' ? json.ai_limit : 3,
    is_premium: json.is_premium === true,
  };
}

/** POST /me/entitlement/sync — the server asks RevenueCat about this user. Null on any failure. */
export async function syncEntitlement(): Promise<Entitlement | null> {
  try {
    const res = await authFetch('/me/entitlement/sync', { method: 'POST' });
    if (!res.ok) return null;
    return toEntitlement(await res.json());
  } catch {
    return null;
  }
}

function waitForServer(): Promise<ConfirmResult> {
  return confirmPremium({
    sync: syncEntitlement,
    read: getEntitlement,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
  });
}

// ── Purchase / restore ───────────────────────────────────────────────────────

export type BuyResult =
  | { kind: 'confirmed' }            // the server has premium
  | { kind: 'catching_up' }          // Google took the payment; the server hasn't recorded it yet
  | { kind: 'unavailable' }
  | PurchaseFailure;

export async function buy(offer: Offer): Promise<BuyResult> {
  if (!(await isReady())) return { kind: 'unavailable' };
  try {
    // Whatever the SDK's own customerInfo says, the server decides (below).
    await Purchases.purchasePackage(offer.pkg);
  } catch (e) {
    return purchaseFailure(e);
  }
  return { kind: await waitForServer() };
}

export type RestoreResult =
  | { kind: 'confirmed' }
  | { kind: 'catching_up' }
  | { kind: 'nothing' }              // this Google account has no active subscription
  | { kind: 'unavailable' }
  | PurchaseFailure;

export async function restore(): Promise<RestoreResult> {
  if (!(await isReady())) return { kind: 'unavailable' };
  try {
    const info = await Purchases.restorePurchases();
    if (!info.entitlements.active[PREMIUM_ENTITLEMENT]) return { kind: 'nothing' };
  } catch (e) {
    return purchaseFailure(e);
  }
  return { kind: await waitForServer() };
}

// ── Manage / cancel ──────────────────────────────────────────────────────────

/** Open Google Play's page for this subscription (cancel, change payment). */
export async function openManageSubscription(): Promise<void> {
  let url: string | null = null;
  if (await isReady()) {
    try { url = (await Purchases.getCustomerInfo()).managementURL; } catch { url = null; }
  }
  try {
    await Linking.openURL(manageUrl(url));
  } catch {
    // No browser or Play Store on this device; nothing better to offer.
  }
}

/** Does the store show this Google account holding premium right now? Null if unknown. */
export async function storeHasPremium(): Promise<boolean | null> {
  if (!(await isReady())) return null;
  try {
    return Boolean((await Purchases.getCustomerInfo()).entitlements.active[PREMIUM_ENTITLEMENT]);
  } catch {
    return null;
  }
}
