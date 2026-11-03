// node tests/label.test.js — the label form's live checks mirror the server
// (backend label_reader.py; same cases as tests/test_label_fallback.py), so
// Confirm is enabled exactly when the server will accept it.
const ts = require('typescript'); const fs = require('fs'); const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'src/lib/label.ts'), 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { module: 'commonjs', target: 'es2020' } }).outputText;
const stubs = { 'expo-image-manipulator': { ImageManipulator: {}, SaveFormat: {} }, './api': {} };
const m = {}; new Function('exports', 'require', out)(m, (id) => stubs[id] ?? require(id));
const { hardProblems, energyCheck, canConfirm, resizeTarget, labelErrorCopy } = m;
let fails = 0; const t = (n, c, d) => { console.log((c ? 'ok    ' : 'FAIL  ') + n + (!c && d ? '  — ' + d : '')); if (!c) fails++; };

const ok = { kcal: 540, protein: 6.5, carb: 55, sugars: 3, added_sugars: 1, fat: 33, sat_fat: 14, trans_fat: 0.1, sodium_mg: 650, fibre: 4, salt: 1.62 };
const fields = (v) => new Set(hardProblems(v).map((p) => p.field));

console.log('## hard limits');
t('a real label has none', hardProblems(ok).length === 0);
t('kcal > 900', fields({ ...ok, kcal: 950 }).has('kcal'));
t('negative', fields({ ...ok, protein: -1 }).has('protein'));
t('sugars > carbohydrate', fields({ ...ok, sugars: 60 }).has('sugars'));
t('added > total sugars', fields({ ...ok, added_sugars: 5 }).has('added_sugars'));
t('saturated + trans > fat', fields({ ...ok, sat_fat: 33, trans_fat: 1 }).has('sat_fat'));
t('P + C + F > 105', fields({ ...ok, carb: 70 }).has('carb'));
t('rounding slack 0.5 g', !fields({ ...ok, sugars: 55.4 }).has('sugars'));
t('fibre may exceed carbohydrate', fields({ ...ok, fibre: 60, carb: 20, sugars: 1, added_sugars: 0 }).size === 0);
t('missing fat', fields({ ...ok, fat: null }).has('fat'));

console.log('## energy check (same numbers as the backend test)');
t('chips 543 vs 540 ok', energyCheck(ok).status === 'ok' && energyCheck(ok).expected_kcal === 543);
t('misread 310 → mismatch', energyCheck({ ...ok, kcal: 310 }).status === 'mismatch');
t('26% off fails', energyCheck({ ...ok, kcal: 430 }).status === 'mismatch');
t('19% off passes', energyCheck({ ...ok, kcal: 455 }).status === 'ok');
t('oats (carb incl. fibre) ok', energyCheck({ kcal: 370, protein: 13, carb: 66, fat: 7, fibre: 10 }).status === 'ok');
t('bran passes via fibre at 2', energyCheck({ kcal: 250, protein: 14, carb: 60, fat: 4, fibre: 40 }).status === 'ok');
t('sugar-free chocolate via polyols', energyCheck({ kcal: 380, protein: 7, carb: 60, fat: 30, polyols: 45 }).status === 'ok');
t('diet cola ±15 kcal', energyCheck({ kcal: 1, protein: 0, carb: 0.1, fat: 0 }).status === 'ok');
t('40 kcal vs 0 mismatch', energyCheck({ kcal: 40, protein: 0, carb: 0.1, fat: 0 }).status === 'mismatch');
t('missing → unknown', energyCheck({ kcal: 100 }).status === 'unknown');

console.log('## Confirm');
t('enabled for a clean label with a name', canConfirm(ok, 'Masala Chips', false));
t('disabled without a name', !canConfirm(ok, '  ', false));
t('disabled while the energy check fails', !canConfirm({ ...ok, kcal: 310 }, 'Chips', false));
t('…enabled once the user says the label really says this', canConfirm({ ...ok, kcal: 310 }, 'Chips', true));
t('hard problems: the override never enables it', !canConfirm({ ...ok, kcal: 950 }, 'Chips', true));
t('unknown energy (missing values) never confirms', !canConfirm({ kcal: 100 }, 'Chips', true));

console.log('## resize to ~1024 px long side');
const r1 = resizeTarget(4000, 3000);
t('4000×3000 → 1024×768', r1 && r1.width === 1024 && r1.height === 768, JSON.stringify(r1));
const r2 = resizeTarget(3024, 4032);
t('portrait 3024×4032 → 768×1024', r2 && r2.width === 768 && r2.height === 1024, JSON.stringify(r2));
t('already small → no resize', resizeTarget(1000, 800) === null);
t('unknown size → no resize (sent as is)', resizeTarget(0, 0) === null);

console.log('## error copy');
t('unreadable uses the agreed line', labelErrorCopy({ kind: 'unreadable', reason: 'not_a_label' }).title === "Couldn't read that — try closer, flat, good light");
t('limit shows the server message', labelErrorCopy({ kind: 'limit', message: "Nothing's wrong." }).body === "Nothing's wrong.");
t('offline keeps the photo for a retry', /photo is still here/.test(labelErrorCopy({ kind: 'offline' }).body));
t('no copy blames the user', ['unreadable', 'limit', 'offline', 'disabled', 'server'].every((k) => {
  const c = labelErrorCopy({ kind: k, reason: 'x', message: 'm' }); return !/your fault|you failed|wrong photo|invalid/i.test(c.title + c.body);
}));

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
