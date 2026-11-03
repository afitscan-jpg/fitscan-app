// Which plan meals are already in the diary, kept across visits to the Plan screen.
//
// A meal logged from the plan locks it: refresh keeps it, Swap is off. That record
// used to live only in the screen's state, so leaving and reopening Plan (or a
// restart) forgot it — Swap came back on a meal already in the diary, the server
// replaced it, and the Log button offered to log it again (audit v2, D-2).
// Now the record is stored per plan date in AsyncStorage and restored on open.
// No React Native imports — tests/plan-locks.test.js runs this under node.

const PREFIX = 'plan-logged:v1:';

/** Storage key for one plan date's logged meals. */
export function loggedMealsKey(planDate: string): string {
  return `${PREFIX}${planDate}`;
}

/** The minimum a stored record must carry to count as "logged". */
interface StoredLog { logged: unknown[]; date: string }

function isStoredLog(v: unknown): v is StoredLog {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return Array.isArray(r.logged) && typeof r.date === 'string'
    && Array.isArray(r.skipped) && Array.isArray(r.failedItems);
}

export function serializeLogged<K extends string, V>(map: Map<K, V>): string {
  return JSON.stringify([...map.entries()]);
}

/** Parse what serializeLogged wrote. Anything malformed is dropped, never thrown:
 *  a bad cache must cost the user a "Logged" badge, not the Plan screen. */
export function parseLogged<K extends string, V>(raw: string | null, validKeys: readonly K[]): Map<K, V> {
  const out = new Map<K, V>();
  if (!raw) return out;
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return out; }
  if (!Array.isArray(data)) return out;
  for (const entry of data) {
    if (!Array.isArray(entry) || entry.length !== 2) continue;
    const [k, v] = entry as [unknown, unknown];
    if (typeof k === 'string' && (validKeys as readonly string[]).includes(k) && isStoredLog(v)) {
      out.set(k as K, v as V);
    }
  }
  return out;
}

/** Keys for plan dates before today — safe to delete. */
export function staleLoggedKeys(keys: readonly string[], today: string): string[] {
  return keys.filter((k) => k.startsWith(PREFIX) && k.slice(PREFIX.length) < today);
}

/** Restored records first, then what this visit already has (this visit wins). */
export function mergeLogged<K, V>(stored: Map<K, V>, current: Map<K, V>): Map<K, V> {
  return new Map([...stored, ...current]);
}
