// Where the app opens: Home, onboarding, or a "can't reach us" retry screen.
//
// The bug (audit v2 F-08): any error reading the profile at launch — airplane
// mode, a captive portal — sent an onboarded user to onboarding, and finishing it
// overwrote their profile. An unreachable server is "don't know", not "new user":
// a gate must never fail closed on unknown state. So the last profile we read is
// remembered on the device ({userId, onboarded}); when the fetch fails we trust
// that, and with no record we ask the user to retry rather than guess.
// No React Native imports — tests/launch-state.test.js runs this under node.

export const PROFILE_CACHE_KEY = 'profile-cache:v1';

export type LaunchState = 'ready' | 'onboarding' | 'offline';

export interface ProfileCache { userId: string; onboarded: boolean }

export function profileCacheFrom(profile: { id?: string | null; onboarded?: boolean | null } | null | undefined): ProfileCache | null {
  if (!profile || typeof profile.id !== 'string' || !profile.id) return null;
  return { userId: profile.id, onboarded: profile.onboarded === true };
}

export function parseProfileCache(raw: string | null): ProfileCache | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<ProfileCache>;
    if (typeof v?.userId === 'string' && v.userId && typeof v.onboarded === 'boolean') {
      return { userId: v.userId, onboarded: v.onboarded };
    }
  } catch {
    // corrupt record: same as none
  }
  return null;
}

export function launchState(i: {
  /** The profile read succeeded (the row may still be null: a new user). */
  fetched: boolean;
  profile?: { onboarded?: boolean | null } | null;
  cached: ProfileCache | null;
  /** The signed-in user if known locally; null when the session couldn't be read. */
  sessionUserId: string | null;
}): LaunchState {
  if (i.fetched) return i.profile?.onboarded ? 'ready' : 'onboarding';
  const c = i.cached;
  if (c && c.onboarded && (i.sessionUserId === null || i.sessionUserId === c.userId)) return 'ready';
  return 'offline';
}
