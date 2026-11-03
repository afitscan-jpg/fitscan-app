// node tests/plan-locks.test.js — logged plan meals survive leaving the Plan screen.
const ts = require('typescript'); const fs = require('fs'); const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'src/lib/plan-locks.ts'), 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { module: 'commonjs', target: 'es2020' } }).outputText;
const m = {}; new Function('exports', 'require', out)(m, require);
const { loggedMealsKey, serializeLogged, parseLogged, staleLoggedKeys, mergeLogged } = m;
let fails = 0; const t = (n, c, d) => { console.log((c ? 'ok    ' : 'FAIL  ') + n + (c || d === undefined ? '' : `  — ${JSON.stringify(d)}`)); if (!c) fails++; };

const MEALS = ['breakfast', 'lunch', 'snack', 'dinner'];
const lunch = { logged: ['Roti', 'Dal'], skipped: [], failedItems: [], date: '2026-11-04' };

// The bug: a fresh visit started with an empty map. Round trip through storage.
const visit1 = new Map([['lunch', lunch]]);
const restored = parseLogged(serializeLogged(visit1), MEALS);
t('a logged lunch survives a reopen', restored.get('lunch') && restored.get('lunch').logged.length === 2, [...restored]);
t('key is per plan date', loggedMealsKey('2026-11-04') !== loggedMealsKey('2026-11-05'));

// Garbage never throws and never invents a lock.
t('null → empty', parseLogged(null, MEALS).size === 0);
t('bad JSON → empty', parseLogged('{not json', MEALS).size === 0);
t('object, not entries → empty', parseLogged('{"lunch":1}', MEALS).size === 0);
t('unknown meal type dropped', parseLogged(JSON.stringify([['brunch', lunch]]), MEALS).size === 0);
t('record without logged/date dropped', parseLogged(JSON.stringify([['lunch', { logged: 'x' }]]), MEALS).size === 0);

// This visit's newer record wins over the stored one.
const newer = { ...lunch, logged: ['Roti', 'Dal', 'Rice'] };
const merged = mergeLogged(restored, new Map([['lunch', newer]]));
t('current visit wins on merge', merged.get('lunch').logged.length === 3);
t('stored entries kept on merge', mergeLogged(restored, new Map()).has('lunch'));

// Old plan days are cleaned up; today and later stay.
const keys = [loggedMealsKey('2026-11-01'), loggedMealsKey('2026-11-03'), loggedMealsKey('2026-11-04'), 'plan-cache:2026-11-01'];
const stale = staleLoggedKeys(keys, '2026-11-03');
t('only past plan days are stale', stale.length === 1 && stale[0] === loggedMealsKey('2026-11-01'), stale);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
