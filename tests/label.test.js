// node tests/label.test.js — the label form's live checks mirror the server
// (backend label_reader.py; same cases as tests/test_label_fallback.py), so
// Confirm is enabled exactly when the server will accept it.
const ts = require('typescript'); const fs = require('fs'); const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'src/lib/label.ts'), 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { module: 'commonjs', target: 'es2020' } }).outputText;
class TimeoutError extends Error {}
class PaywallError extends Error {}
class RequestRefusedError extends Error {}
const api = { authFetch: null, TimeoutError, PaywallError, RequestRefusedError };
const ctx = { resize() {}, async renderAsync() { return { async saveAsync() { return { uri: 'file:///small.jpg' }; } }; } };
const stubs = { 'expo-image-manipulator': { ImageManipulator: { manipulate: () => ctx }, SaveFormat: { JPEG: 'jpeg' } }, './api': api };
const m = {}; new Function('exports', 'require', out)(m, (id) => stubs[id] ?? require(id));
const { hardProblems, energyCheck, canConfirm, resizeTarget, labelErrorCopy, unpickedOptions, needsRetakePrompt, rowName, readLabel } = m;
let fails = 0; const t = (n, c, d) => { console.log((c ? 'ok    ' : 'FAIL  ') + n + (!c && d ? '  — ' + d : '')); if (!c) fails++; };

const ok = { kcal: 540, protein: 6.5, carb: 55, total_sugars: 3, added_sugars: 1, fat: 33, sat_fat: 14, trans_fat: 0.1, sodium_mg: 650, fibre: 4, salt: 1.62 };
const fields = (v) => new Set(hardProblems(v).map((p) => p.field));

console.log('## hard limits');
t('a real label has none', hardProblems(ok).length === 0);
t('kcal > 900', fields({ ...ok, kcal: 950 }).has('kcal'));
t('negative', fields({ ...ok, protein: -1 }).has('protein'));
t('total sugars > carbohydrate', fields({ ...ok, total_sugars: 60 }).has('total_sugars'));
t('added > total sugars', fields({ ...ok, added_sugars: 5 }).has('added_sugars'));
t('saturated + trans > fat', fields({ ...ok, sat_fat: 33, trans_fat: 1 }).has('sat_fat'));
t('P + C + F > 105', fields({ ...ok, carb: 70 }).has('carb'));
t('rounding slack 0.5 g', !fields({ ...ok, total_sugars: 55.4 }).has('total_sugars'));
t('fibre may exceed carbohydrate', fields({ ...ok, fibre: 60, carb: 20, total_sugars: 1, added_sugars: 0 }).size === 0);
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

console.log('## two printed rows: pick yours');
const OPTS = { sat_fat: [{ value: 7.3, row: 1 }, { value: 15.8, row: 2 }],
               trans_fat: [{ value: 0.1, row: 1 }, { value: 0.09, row: 2 }] };
t("'Not sure' on sat/trans fat (outside 4P+4C+9F) never blocks", unpickedOptions(OPTS, { ...ok, sat_fat: null, trans_fat: null }).length === 0);
t('a value the pack does not print (13.1) blocks', unpickedOptions(OPTS, { ...ok, sat_fat: 13.1, trans_fat: 0.09 }).join() === 'sat_fat');
t('printed rows picked → none left', unpickedOptions(OPTS, { ...ok, sat_fat: 15.8, trans_fat: 0.09 }).length === 0);
const FAT2 = { fat: [{ value: 31.3, row: 1 }, { value: 30.1, row: 2 }] };
t('a two-row FAT (in 4P+4C+9F) must be picked', unpickedOptions(FAT2, { ...ok, fat: null }).join() === 'fat');
t('Confirm disabled until a two-row energy field is picked', !canConfirm({ ...ok, fat: null }, 'Chips', false, ['fat']));
t('…even with the energy override', !canConfirm({ ...ok, kcal: 310, fat: null }, 'Chips', true, ['fat']));
t('picked → Confirm enabled', canConfirm({ ...ok, sat_fat: 15.8 }, 'Chips', false, []));
t("chips name printed position: 'upper row' / 'lower row'", rowName(1, 2) === 'upper row' && rowName(2, 2) === 'lower row');
t('three rows → "row N from the top"', rowName(3, 3) === 'row 3 from the top');

console.log('## retake prompt');
t('glare → offer a retake', needsRetakePrompt({ glare: true, partial: false, angled: false, low_res: false }) === 'glare');
t('partial → offer a retake', needsRetakePrompt({ glare: false, partial: true, angled: false, low_res: false }) === 'partial');
t('angled / low_res alone → straight to review', needsRetakePrompt({ glare: false, partial: false, angled: true, low_res: true }) === null);
t('missing flags (older server) → straight to review', needsRetakePrompt(undefined) === null);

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

(async () => {
  console.log('## one automatic retry on a timeout');
  const draft = { read_id: 'r1', values: {} };
  let calls = 0;
  api.authFetch = async () => { calls++; if (calls === 1) throw new TimeoutError(); return { ok: true, json: async () => draft }; };
  const got = await readLabel({ uri: 'file:///big.jpg', width: 4000, height: 3000 }, '8909081007873');
  t('timed out once, retried, returned the draft', calls === 2 && got.read_id === 'r1');
  calls = 0;
  api.authFetch = async () => { calls++; throw new TimeoutError(); };
  let kind = null;
  try { await readLabel({ uri: 'file:///big.jpg', width: 4000, height: 3000 }, '8909081007873'); } catch (e) { kind = e.detail && e.detail.kind; }
  t('…only once: two timeouts → offline error (with a Try again)', calls === 2 && kind === 'offline');
  calls = 0;
  api.authFetch = async () => { calls++; return { ok: false, status: 422, json: async () => ({ detail: { error: 'unreadable', reason: 'not_a_label' } }) }; };
  try { await readLabel({ uri: 'file:///big.jpg', width: 4000, height: 3000 }, '8909081007873'); } catch (e) { kind = e.detail && e.detail.kind; }
  t('an unreadable photo is not retried', calls === 1 && kind === 'unreadable');

  // ── Field-name contract with the server ──────────────────────────────────
  // POST /scan/label/confirm reads ONLY these keys (backend label_reader.py
  // VALUE_FIELDS, used at label_router.py confirm_label) and silently drops any
  // other. The form once sent `sugars`: the user's typed sugar was discarded and
  // the model's reading saved (audit v2, C-M1). Keep this list equal to the server's.
  const SERVER_FIELDS = ['kcal', 'protein', 'carb', 'total_sugars', 'added_sugars', 'fibre', 'polyols',
    'fat', 'sat_fat', 'trans_fat', 'cholesterol_mg', 'sodium_mg', 'salt'];
  const formSrc = fs.readFileSync(path.join(__dirname, '..', 'src/app/scanner/ocr-capture.tsx'), 'utf8');
  const formBlock = formSrc.slice(formSrc.indexOf('const FORM'), formSrc.indexOf('];', formSrc.indexOf('const FORM')));
  const formKeys = [...formBlock.matchAll(/key:\s*'([a-z_]+)'/g)].map((x) => x[1]);
  const extraBlock = formSrc.slice(formSrc.indexOf('const EXTRA_LABEL'), formSrc.indexOf('};', formSrc.indexOf('const EXTRA_LABEL')));
  const extraKeys = [...extraBlock.matchAll(/^\s*([a-z_]+):\s*\{/gm)].map((x) => x[1]);
  t('the review form has fields', formKeys.length >= 9, formKeys.join(','));
  const unknown = [...formKeys, ...extraKeys].filter((k) => !SERVER_FIELDS.includes(k));
  t('every form field is a key the server reads', unknown.length === 0, 'unknown: ' + unknown.join(','));
  t('the form edits total sugars', formKeys.includes('total_sugars'));

  let sent = null;
  api.authFetch = async (_p, opts) => { sent = JSON.parse(opts.body); return { ok: true, status: 200, json: async () => ({}) }; };
  const confirmDraft = { read_id: 'r1', barcode: '8909081007873', basis_unit: 'g', values: { kcal: 400, total_sugars: 2.9 }, serving: null, pack: null };
  await m.confirmLabel(confirmDraft, { name: 'Test', brand: null, values: { total_sugars: 5 }, override: false });
  t('confirm sends the typed sugar under total_sugars', sent && sent.values.total_sugars === 5, JSON.stringify(sent && sent.values));
  t('confirm sends no key the server would drop', sent && Object.keys(sent.values).every((k) => SERVER_FIELDS.includes(k)));

  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})();
