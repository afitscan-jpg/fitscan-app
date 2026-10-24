// node tests/meal-total.test.js — after an ask-word chip logs a row, the card
// re-totals the meal from its rows (format-total.mealTotal). Every expected line
// below was produced by the backend's value_resolver.total_display on the same
// rows, so the two sides cannot drift apart unnoticed.
const ts = require('typescript'); const fs = require('fs'); const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'src/lib/format-total.ts'), 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { module: 'commonjs', target: 'es2020' } }).outputText;
const m = {}; new Function('exports', 'require', out)(m, require);
const { mealTotal, formatTotalKcal, PICK_AN_OPTION } = m;
let fails = 0; const t = (n, c, d) => { console.log((c ? 'ok    ' : 'FAIL  ') + n + (!c && d ? '  — ' + d : '')); if (!c) fails++; };

const roti = { kcal: 200, provenance: 'verified', band: 'high' };
const question = { kcal: null, provenance: 'ai_estimate', band: 'low' };   // "Which one?" — no number
const CASES = [
  ['question unanswered + roti', [question, roti], '200 kcal · 1 item not counted'],
  ['sabzi chip + roti', [{ kcal: 150, provenance: 'verified', band: 'medium' }, roti], '350 kcal'],
  ['something else estimate + roti', [{ kcal: 180, provenance: 'ai_estimate', band: 'low' }, roti], '300–460 kcal · 1 estimate'],
  ['lab row shown as range + roti', [{ kcal: 125, provenance: 'verified', band: 'low' }, roti], '260–390 kcal · 1 estimate'],
  ['two estimates', [{ kcal: 180, provenance: 'ai_estimate', band: 'low' }, { kcal: 90, provenance: 'analog_estimate', band: 'low' }], '220–320 kcal · 2 estimates'],
  ['held + chip', [{ kcal: 150, provenance: 'verified', band: 'high' }, { kcal: 59800, provenance: 'verified', band: 'high', requires_confirmation: true }], '150 kcal · 1 item needs confirming'],
  ['only a held row', [{ kcal: 59800, provenance: 'verified', band: 'high', requires_confirmation: true }], '1 item needs confirming'],
  ['tiny estimate', [{ kcal: 20, provenance: 'ai_estimate', band: 'low' }], '~20 kcal · 1 estimate'],
];
console.log('## parity with the backend total_display');
for (const [name, rows, want] of CASES) {
  const got = mealTotal(rows).display;
  t(`${name}: "${want}"`, got === want, got);
}

console.log('## a chip tap changes the total');
const before = mealTotal([question, roti]);
const after = mealTotal([{ kcal: 150, provenance: 'verified', band: 'medium' }, roti]);
t('before the chip: the ask word is not counted', before.kcal === 200 && before.notCounted === 1);
t('after the chip: the new row is in the total', after.kcal === 350 && after.notCounted === 0);

console.log('## only unanswered questions');
const q = { kcal: null, provenance: 'ai_estimate', band: 'low', question: { term: 'keema' } };
const onlyQ = mealTotal([q, { ...q, question: { term: 'aloo bhaji' } }]);
t('every row a question -> "Pick an option above", nothing "not counted"', onlyQ.display === 'Pick an option above' && onlyQ.display === PICK_AN_OPTION && onlyQ.notCounted === 0, onlyQ.display);
t('one question + roti keeps the backend line', mealTotal([q, roti]).display === '200 kcal · 1 item not counted');
t('answered question (row replaced) -> a number again', mealTotal([{ kcal: 267, provenance: 'verified', band: 'high' }, { ...q }]).display === '267 kcal · 1 item not counted');
t('an empty meal is not a question', mealTotal([]).display === 'not enough verified data');

console.log('## formatTotalKcal keeps its old output');
t('labelled range unchanged', formatTotalKcal(380, true) === '300–460 kcal · estimate');
t('exact unchanged', formatTotalKcal(350, false) === '350 kcal');

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
