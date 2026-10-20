// node tests/share-day.test.js — the share card's model and layout: a fixed 5-row
// day's dimensions, and the 8-row cap with "+N more".
const ts = require('typescript'); const fs = require('fs'); const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'src/lib/share-day.ts'), 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { module: 'commonjs', target: 'es2020' } }).outputText;
const m = {}; new Function('exports', 'require', out)(m, require);
const { buildShareCard, layoutShareCard, LAYOUT, CARD_W, CARD_H, MAX_ROWS, FOOTER_LINE, FOOTER_LINK, FIRST_SHARE_NOTE, formatQty } = m;
let fails = 0; const t = (n, c, d) => { console.log((c ? 'ok    ' : 'FAIL  ') + n + (!c && d ? '  — ' + d : '')); if (!c) fails++; };

const now = new Date(2026, 9, 20, 15, 0);   // Tue 20 Oct 2026
const day5 = [
  { name: 'Roti', quantity: 2, unit: 'piece', kcal: 200, provenance: 'composed' },
  { name: 'Dal tadka', quantity: 1, unit: 'katori', kcal: 180, provenance: 'verified' },
  { name: 'Paneer Sabji', quantity: 1, unit: 'serving', kcal: 300, provenance: 'ai_estimate' },
  { name: 'Mom’s dal', quantity: 1.5, unit: 'katori', kcal: 210, provenance: 'user_recipe' },
  { name: 'Britannia Marie', quantity: 4, unit: 'piece', kcal: 112, provenance: 'verified_packaged' },
];
const totals = { kcal: 1002, protein_g: 41.6, carbs_g: 150.2, fat_g: 28.4 };

console.log('## 5-row day: model');
const model = buildShareCard(day5, totals, 2200, now);
t('card is 1080×1350 (4:5)', CARD_W === 1080 && CARD_H === 1350 && Math.abs(CARD_W / CARD_H - 0.8) < 1e-9);
t('date label', model.dateLabel === 'Tue 20 Oct', model.dateLabel);
t('eaten is the sum of the rows as shown (1002) and the target 2200', model.eaten === 1002 && model.target === 2200);
t('progress clamped to 0..1', Math.abs(model.progress - 1002 / 2200) < 1e-9);
t('macros are integers (42 / 150 / 28)', model.macros.protein === 42 && model.macros.carbs === 150 && model.macros.fat === 28, JSON.stringify(model.macros));
t('five rows, none collapsed', model.rows.length === 5 && model.moreCount === 0);
t('row detail: amount · kcal', model.rows[0].detail === '2 pieces · 200 kcal' && model.rows[3].detail === '1.5 katori · 210 kcal', model.rows[0].detail + ' | ' + model.rows[3].detail);
t('estimate rows carry ≈ and the Estimate pill', model.rows[2].detail === '1 serving · ≈300 kcal' && model.rows[2].pill === 'Estimate' && model.rows[2].tone === 'estimate');
t('provenance pills per row', model.rows[0].pill === 'Calculated' && model.rows[1].pill === 'Verified' && model.rows[3].pill === 'Your recipe' && model.rows[4].pill === 'Label');
t('footer copy', model.footer.line === FOOTER_LINE && model.footer.link === FOOTER_LINK && FOOTER_LINE === 'Numbers, not judgments.' && FOOTER_LINK === 'calibreta.fit');
t('model has exactly the card fields: no name, handle, photo, weight, water, deficit or streak', JSON.stringify(Object.keys(model).sort()) === JSON.stringify(['dateLabel','eaten','footer','macros','moreCount','progress','rows','target'].sort()), Object.keys(model).join(','));
t('no scoreboard words in any copy the card prints', !JSON.stringify([model.footer, model.rows.map((r) => [r.pill, r.detail])]).match(/streak|deficit|surplus|over target|under target|left/i));
t('first-share note is the approved line', FIRST_SHARE_NOTE === 'This shares only what’s on the card, nothing else.');

console.log('\n## 5-row day: layout dimensions');
const lay = layoutShareCard(model);
t('header at 64, ring block 160..540, macros at 580, list starts at 704', LAYOUT.header.top === 64 && LAYOUT.ring.top + LAYOUT.ring.size === 540 && LAYOUT.macros.top === 580 && lay.rowsTop === 704);
t('row tops are 704, 762, 820, 878, 936 (52 + 6 gap)', JSON.stringify(lay.rowTops) === JSON.stringify([704, 762, 820, 878, 936]), JSON.stringify(lay.rowTops));
t('list ends at 988, no "+more" line', lay.listBottom === 988 && lay.moreTop === null);
t('footer pinned at 1240 (1350 − 110) and the list clears it', lay.footerTop === 1240 && lay.fits);
t('every row lies inside the card horizontally (padX 72 each side)', LAYOUT.padX * 2 < CARD_W);

console.log('\n## 8-row cap');
const day12 = Array.from({ length: 12 }, (_, i) => ({ name: `Food ${i + 1}`, quantity: 1, unit: 'serving', kcal: 100, provenance: 'verified' }));
const big = buildShareCard(day12, { kcal: 1200, protein_g: 0, carbs_g: 0, fat_g: 0 }, 2000, now);
t('12 entries → 8 rows shown, "+4 more"', big.rows.length === MAX_ROWS && big.moreCount === 4 && MAX_ROWS === 8);
t('eaten still counts all 12 (1200), not just the shown rows', big.eaten === 1200);
const layBig = layoutShareCard(big);
t('8th row top is 704 + 7×58 = 1110', layBig.rowTops[7] === 1110, String(layBig.rowTops[7]));
t('with 8 rows + "+N more" the list ends at 1208, 32 px above the footer at 1240', layBig.listBottom === 1208 && layBig.footerTop === 1240 && layBig.fits, `listBottom ${layBig.listBottom} footerTop ${layBig.footerTop}`);
const exact8 = buildShareCard(day12.slice(0, 8), null, 2000, now);
t('exactly 8 entries → no "+more" line', exact8.moreCount === 0 && layoutShareCard(exact8).moreTop === null);
const nine = buildShareCard(day12.slice(0, 9), null, 2000, now);
t('9 entries → "+1 more"', nine.moreCount === 1 && layoutShareCard(nine).moreTop !== null);

console.log('\n## edges');
const empty = buildShareCard([], null, null, now);
t('empty day: 0 eaten, target 0, progress 0, no rows, footer intact', empty.eaten === 0 && empty.target === 0 && empty.progress === 0 && empty.rows.length === 0 && empty.footer.link === 'calibreta.fit');
t('over target clamps progress to 1 (no "over" state on the card)', buildShareCard([{ name: 'x', kcal: 3000, provenance: 'verified' }], null, 2000, now).progress === 1);
t('formatQty: 1 piece / 2 pieces / 1.5 katori / null', formatQty(1, 'piece') === '1 piece' && formatQty(2, 'piece') === '2 pieces' && formatQty(1.5, 'katori') === '1.5 katori' && formatQty(null, 'g') === null);

console.log(fails ? `\n${fails} FAILED` : '\nall ok'); process.exit(fails ? 1 : 0);
