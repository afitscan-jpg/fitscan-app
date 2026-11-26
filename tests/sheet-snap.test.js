// node tests/sheet-snap.test.js — the photo "Ready to log" sheet: the last row
// clears the pinned "Log all" at every snap, and a focused field is scrolled
// above the keyboard and the footer (closed test 2026-11-26: 5 foods, items
// 4–5 unreachable).
const ts = require('typescript'); const fs = require('fs'); const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'src/lib/sheet-snap.ts'), 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { module: 'commonjs', target: 'es2020' } }).outputText;
const m = {}; new Function('exports', 'require', out)(m, require);
const { pickSheetHeight, revealOffset, REVEAL_GAP, SHEET_SNAPS } = m;
let fails = 0; const t = (n, c, d) => { console.log((c ? 'ok    ' : 'FAIL  ') + n + (c || d === undefined ? '' : `  — ${JSON.stringify(d)}`)); if (!c) fails++; };

// ── revealOffset ──────────────────────────────────────────────────────────────
const band = { offsetY: 0, viewportH: 400, footerOverlap: 100 };          // visible 0..300
t('a field already in the band: no scroll', revealOffset({ ...band, fieldY: 100, fieldH: 44 }) === null);
t('a field under the footer: scroll so its bottom + gap sits at the band edge',
  revealOffset({ ...band, fieldY: 290, fieldH: 44 }) === 290 + 44 + REVEAL_GAP - 300, revealOffset({ ...band, fieldY: 290, fieldH: 44 }));
t('a field far below (row 5 of 5): brought up the same way',
  revealOffset({ ...band, fieldY: 900, fieldH: 44 }) === 900 + 44 + REVEAL_GAP - 300);
t('a field scrolled above the top: scroll up to it', revealOffset({ ...band, offsetY: 500, fieldY: 450, fieldH: 44 }) === 450 - REVEAL_GAP);
t('never a negative offset', revealOffset({ ...band, offsetY: 10, fieldY: 5, fieldH: 44 }) === 0);
t('a field taller than the band keeps its top in view',
  revealOffset({ ...band, fieldY: 600, fieldH: 400 }) === 600 - REVEAL_GAP);
t('no visible band (footer covers it all): no scroll', revealOffset({ offsetY: 0, viewportH: 80, footerOverlap: 100, fieldY: 300, fieldH: 44 }) === null);
// With the keyboard up the sheet is capped shorter: same field, smaller band, scrolls further.
const kbUp = revealOffset({ offsetY: 0, viewportH: 260, footerOverlap: 100, fieldY: 290, fieldH: 44 });
t('keyboard up (viewport 400 → 260): the last row still lands above the footer',
  kbUp !== null && 290 + 44 - kbUp <= 260 - 100 - REVEAL_GAP + 0.001, kbUp);

// ── Layout model: last row above "Log all" at 50 / 70 / 88 % with 1, 5, 10 rows ──
// Values from add.tsx: 16 top padding, ~92 top chrome, 12 gap; list content =
// edit hint 22 + meal chips 46 + rows + TOTAL 84; footer 92 (button 50 + 10 +
// 32); bottom inset 24–48; KeyboardSheet pads the list by footer + inset + 12.
const PAD_TOP = 16, TOP = 92, GAP = 12, HINT = 22, CHIPS = 46, TOTAL = 84, FOOTER = 92, ROW = 152;
function sheet({ winH, rows, inset, keyboard = 0 }) {
  const padBottom = FOOTER + inset + 12;                      // contentPaddingBottom
  const contentH = HINT + CHIPS + rows * ROW + TOTAL + padBottom;
  const needed = PAD_TOP + TOP + GAP + contentH;
  const maxHeight = Math.max(200, winH - keyboard - 24 - 8);  // top inset 24
  const sheetH = Math.min(pickSheetHeight(needed, winH, rows), maxHeight);
  const viewport = sheetH - PAD_TOP - TOP - GAP;
  const maxScroll = Math.max(0, contentH - viewport);
  const lastRowBottom = HINT + CHIPS + rows * ROW - maxScroll;  // on screen, scrolled to the end
  const totalBottom = lastRowBottom + TOTAL;
  return { sheetH, viewport, maxScroll, lastRowBottom, totalBottom, footerTop: viewport - FOOTER, snapPct: Math.round(sheetH / winH * 100) };
}
for (const winH of [640, 732, 800, 915]) {
  for (const rows of [1, 5, 10]) {
    for (const inset of [24, 48]) {
      const r = sheet({ winH, rows, inset });
      t(`${winH} dp, ${rows} row(s), inset ${inset}: last row and TOTAL end above "Log all" (snap ${r.snapPct}%)`,
        r.lastRowBottom <= r.footerTop && r.totalBottom <= r.footerTop, r);
      if (rows >= 5) t(`  …and the list has room to scroll (${r.maxScroll} px)`, r.maxScroll > 0, r);
    }
  }
}
t('a 640 dp phone with 10 rows uses the tall snap', sheet({ winH: 640, rows: 10, inset: 24 }).sheetH === Math.round(SHEET_SNAPS[2] * 640));
for (const rows of [1, 5, 10]) {
  const r = sheet({ winH: 640, rows, inset: 24, keyboard: 290 });
  t(`keyboard up on a 640 dp phone, ${rows} row(s): the end of the list still clears "Log all"`, r.totalBottom <= r.footerTop, r);
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
