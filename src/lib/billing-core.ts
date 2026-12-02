// src/lib/billing-core.ts
// The pure parts of subscriptions (no SDK, no network), so tests/billing-core.test.js
// can run them under node. billing.ts wires them to react-native-purchases and
// the backend.
//
// The server decides premium (GET /me/entitlement, fed by the RevenueCat webhook
// and POST /me/entitlement/sync). Nothing here unlocks anything: after a store
// purchase the app only waits for the server to agree.

export const PREMIUM_PRODUCT = 'calibreta_premium_monthly';
export const PREMIUM_ENTITLEMENT = 'premium';
export const ANDROID_PACKAGE = 'com.sr8mu.fitscan';

/** Play's own subscriptions page for this app — used when RevenueCat gives no managementURL. */
export const PLAY_MANAGE_URL =
  `https://play.google.com/store/account/subscriptions?sku=${PREMIUM_PRODUCT}&package=${ANDROID_PACKAGE}`;

export function manageUrl(managementURL: string | null | undefined): string {
  const u = typeof managementURL === 'string' ? managementURL.trim() : '';
  return /^https:\/\//i.test(u) ? u : PLAY_MANAGE_URL;
}

// ── Choosing the package ──────────────────────────────────────────────────────

export interface PackageLike {
  identifier: string;
  product: { identifier: string; priceString: string };
}
export interface OfferingsLike<P extends PackageLike = PackageLike> {
  current: { monthly: P | null; availablePackages: P[] } | null;
}

/** The monthly package of the current offering ("default" → Monthly), or null. */
export function pickMonthly<P extends PackageLike>(offerings: OfferingsLike<P> | null | undefined): P | null {
  const cur = offerings?.current;
  if (!cur) return null;
  if (cur.monthly) return cur.monthly;
  return (
    cur.availablePackages.find((p) => p.identifier === '$rc_monthly') ??
    cur.availablePackages.find((p) => p.product.identifier.split(':')[0] === PREMIUM_PRODUCT) ??
    null
  );
}

// ── Store errors → what the user is told ─────────────────────────────────────
// RevenueCat PURCHASES_ERROR_CODE values (purchases-typescript-internal
// generated/error-codes), as literals so this file needs no SDK.

export type PurchaseFailure =
  | { kind: 'cancelled' }                                  // user backed out: say nothing
  | { kind: 'pending'; title: string; message: string }    // slow card / UPI: not paid yet
  | { kind: 'already_owned'; title: string; message: string }
  | { kind: 'other_account'; title: string; message: string }
  | { kind: 'network'; title: string; message: string }
  | { kind: 'store'; title: string; message: string };

export function purchaseFailure(err: unknown): PurchaseFailure {
  const code = String((err as { code?: unknown } | null)?.code ?? '');
  switch (code) {
    case '1':
      return { kind: 'cancelled' };
    case '20':
      return {
        kind: 'pending',
        title: 'Payment pending',
        message:
          "Google Play hasn't confirmed the payment yet. Premium switches on by itself once it does — you don't need to pay again.",
      };
    case '6':
      return {
        kind: 'already_owned',
        title: 'Already subscribed',
        message: 'This Google account already has Calibreta Premium. Tap "Restore purchases" to use it here.',
      };
    case '7':
    case '13':
    case '40':
      return {
        kind: 'other_account',
        title: 'Subscription is on another profile',
        message:
          'This Google Play subscription belongs to another Calibreta profile. Tap "Restore purchases" to move it to this one.',
      };
    case '10':
    case '35':
    case '32':
      return {
        kind: 'network',
        title: 'No connection',
        message: "Couldn't reach Google Play. Check your connection and try again — you haven't been charged.",
      };
    case '3':
      return {
        kind: 'store',
        title: "Purchases aren't allowed",
        message: "This device or Google account can't make purchases (for example, parental controls).",
      };
    default:
      return {
        kind: 'store',
        title: "Couldn't complete the purchase",
        message: "Google Play couldn't complete it. You haven't been charged — please try again in a moment.",
      };
  }
}

// ── After a purchase or restore: wait for the server ─────────────────────────

export interface EntLike {
  status: 'trial' | 'free' | 'premium';
}

/**
 * Has the server recorded the subscription? Only status 'premium' counts — a
 * trial user is already is_premium, so is_premium alone would declare success
 * before the payment reached the server.
 */
export function serverHasPremium(ent: EntLike | null | undefined): boolean {
  return ent?.status === 'premium';
}

export const CONFIRM_TIMEOUT_MS = 20_000;
export const CONFIRM_INTERVAL_MS = 2_000;

export type ConfirmResult = 'confirmed' | 'catching_up';

/**
 * Ask the server to sync from RevenueCat once, then poll the entitlement until
 * it says premium or the time runs out. Never throws: a failed sync or read is
 * just a "not yet". 'catching_up' means the store took the payment but the
 * server hasn't recorded it yet — the webhook will, so the user is told so,
 * not told it failed.
 */
export async function confirmPremium(deps: {
  sync: () => Promise<EntLike | null>;
  read: () => Promise<EntLike | null>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  timeoutMs?: number;
  intervalMs?: number;
}): Promise<ConfirmResult> {
  const timeout = deps.timeoutMs ?? CONFIRM_TIMEOUT_MS;
  const interval = deps.intervalMs ?? CONFIRM_INTERVAL_MS;
  const start = deps.now();
  const safe = async (f: () => Promise<EntLike | null>) => {
    try { return await f(); } catch { return null; }
  };
  if (serverHasPremium(await safe(deps.sync))) return 'confirmed';
  while (deps.now() - start < timeout) {
    await deps.sleep(interval);
    if (serverHasPremium(await safe(deps.read))) return 'confirmed';
  }
  return 'catching_up';
}

// ── Which RevenueCat user the SDK should be ──────────────────────────────────

/**
 * The SDK is always the signed-in Supabase user (app_user_id = uid, which the
 * webhook maps straight to an entitlements row). Log in when the uid changes;
 * never log out to an anonymous RevenueCat id (a purchase there would reach no
 * app user).
 */
export function nextRcUser(current: string | null, sessionUid: string | null | undefined): string | null {
  const uid = (sessionUid ?? '').trim();
  if (!uid || uid === current) return null;
  return uid;
}
