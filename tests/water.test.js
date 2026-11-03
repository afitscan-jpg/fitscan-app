// node tests/water.test.js — water goal and glass size: the ranges migration_037
// enforces, the "12 glasses · 3 L" line, glasses at the chosen size.
const ts = require('typescript'); const fs = require('fs'); const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'src/lib/water.ts'), 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { module: 'commonjs', target: 'es2020' } }).outputText;
const m = {}; new Function('exports', 'require', out)(m, require);
const { clampGoal, clampGlassMl, waterSettingsFrom, validCustomGlass, volumeLabel, goalSummary, glassesFromMl, goalMet, GLASS_PRESETS_ML } = m;
let fails = 0; const t = (n, c, d) => { console.log((c ? 'ok    ' : 'FAIL  ') + n + (!c && d ? '  — ' + d : '')); if (!c) fails++; };

console.log('## ranges (same as the profiles checks)');
t('goal 4–20, default 8', clampGoal(2) === 4 && clampGoal(25) === 20 && clampGoal('x') === 8 && clampGoal(12) === 12);
t('glass 50–1000 ml, default 250', clampGlassMl(20) === 50 && clampGlassMl(5000) === 1000 && clampGlassMl(null) === 250);
t('presets 150/200/250/300/500', GLASS_PRESETS_ML.join() === '150,200,250,300,500');
t('profile before migration_037 → 8 × 250', JSON.stringify(waterSettingsFrom({ water_goal_glasses: 8 })) === '{"goalGlasses":8,"glassMl":250}');
t('no profile → defaults', waterSettingsFrom(null).goalGlasses === 8 && waterSettingsFrom(null).glassMl === 250);
t('custom size: 50–1000 whole ml only', validCustomGlass('330') === 330 && validCustomGlass('40') === null &&
  validCustomGlass('1001') === null && validCustomGlass('2.5') === null && validCustomGlass('') === null);

console.log('## the goal line');
t('"12 glasses · 3 L"', goalSummary({ goalGlasses: 12, glassMl: 250 }) === '12 glasses · 3 L');
t('"8 glasses · 2 L"', goalSummary({ goalGlasses: 8, glassMl: 250 }) === '8 glasses · 2 L');
t('"8 glasses · 2.4 L" at 300 ml', goalSummary({ goalGlasses: 8, glassMl: 300 }) === '8 glasses · 2.4 L');
t('under a litre in ml', volumeLabel(750) === '750 ml');

console.log('## counting glasses at the chosen size');
t('500 ml at 250 → 2', glassesFromMl(500, 250) === 2);
t('1000 ml at 500 → 2', glassesFromMl(1000, 500) === 2);
t('a 300 ml glass at 250 reads as 1', glassesFromMl(300, 250) === 1);
t('nothing → 0', glassesFromMl(0, 250) === 0);
t('goal met at goal × size', goalMet(3000, { goalGlasses: 12, glassMl: 250 }) && !goalMet(2750, { goalGlasses: 12, glassMl: 250 }));

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
