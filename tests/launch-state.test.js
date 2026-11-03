// node tests/launch-state.test.js — offline launch must not send an onboarded user to onboarding.
const ts = require('typescript'); const fs = require('fs'); const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'src/lib/launch-state.ts'), 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { module: 'commonjs', target: 'es2020' } }).outputText;
const m = {}; new Function('exports', 'require', out)(m, require);
const { launchState, parseProfileCache, profileCacheFrom } = m;
let fails = 0; const t = (n, c, d) => { console.log((c ? 'ok    ' : 'FAIL  ') + n + (c || d === undefined ? '' : `  — ${JSON.stringify(d)}`)); if (!c) fails++; };

const me = 'u-1', other = 'u-2';
const onboardedCache = { userId: me, onboarded: true };

// Online: the server's answer decides, cache ignored.
t('online, onboarded → ready', launchState({ fetched: true, profile: { onboarded: true }, cached: null, sessionUserId: me }) === 'ready');
t('online, no profile row → onboarding', launchState({ fetched: true, profile: null, cached: onboardedCache, sessionUserId: me }) === 'onboarding');
t('online, not onboarded → onboarding', launchState({ fetched: true, profile: { onboarded: false }, cached: onboardedCache, sessionUserId: me }) === 'onboarding');

// The bug: offline + onboarded used to land on onboarding.
t('OFFLINE, onboarded on this device → ready (not onboarding)', launchState({ fetched: false, cached: onboardedCache, sessionUserId: me }) === 'ready');
t('offline, session unreadable, cache onboarded → ready', launchState({ fetched: false, cached: onboardedCache, sessionUserId: null }) === 'ready');

// Unknown is never treated as "new user".
t('offline, no cache → retry screen, never onboarding', launchState({ fetched: false, cached: null, sessionUserId: me }) === 'offline');
t('offline, cache is another user → retry screen', launchState({ fetched: false, cached: onboardedCache, sessionUserId: other }) === 'offline');
t('offline, cache not onboarded → retry screen', launchState({ fetched: false, cached: { userId: me, onboarded: false }, sessionUserId: me }) === 'offline');

// Cache record
t('cache from profile', JSON.stringify(profileCacheFrom({ id: me, onboarded: true })) === JSON.stringify(onboardedCache));
t('no id → no cache', profileCacheFrom({ onboarded: true }) === null);
t('round trip', JSON.stringify(parseProfileCache(JSON.stringify(onboardedCache))) === JSON.stringify(onboardedCache));
t('corrupt → null', parseProfileCache('{oops') === null && parseProfileCache('{"userId":1}') === null && parseProfileCache(null) === null);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
