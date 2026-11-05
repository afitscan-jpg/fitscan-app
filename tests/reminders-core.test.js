// node tests/reminders-core.test.js — v3 local reminders: meals (breakfast /
// lunch / snack / dinner) and water; migration from v2 (Midday/Evening) and v1;
// skip rules; the planner; anti-guilt copy.
const ts = require('typescript'); const fs = require('fs'); const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'src/lib/reminders-core.ts'), 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { module: 'commonjs', target: 'es2020' } }).outputText;
const m = {}; new Function('exports', 'require', out)(m, require);
const { DEFAULT_SETTINGS, COPY, KINDS, MEAL_KINDS, plannedOccurrences, skipsFor, clampToDaytime, normalizeSettings,
        formatTime12, waterTimes, HORIZON_DAYS, MAX_SCHEDULED, clampEveryMin, formatInterval, WATER_EVERY_PRESETS_MIN } = m;
let fails = 0; const t = (n, c, d) => { console.log((c ? 'ok    ' : 'FAIL  ') + n + (!c && d ? '  — ' + d : '')); if (!c) fails++; };

const local = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi, 0, 0);
const hm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const iso = (y, mo, d, h, mi) => local(y, mo, d, h, mi).toISOString();
const off = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
const withOn = (patch) => { const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)); for (const [k, v] of Object.entries(patch)) Object.assign(s[k], v); return s; };
const noSkip = {};

console.log('## defaults and copy');
t('five kinds: four meals + water', KINDS.join() === 'breakfast,lunch,snack,dinner,water' && MEAL_KINDS.length === 4);
t('defaults 08:30 / 13:00 / 17:00 / 20:30', DEFAULT_SETTINGS.breakfast.time === '08:30' && DEFAULT_SETTINGS.lunch.time === '13:00'
  && DEFAULT_SETTINGS.snack.time === '17:00' && DEFAULT_SETTINGS.dinner.time === '20:30');
t('water default: every 120 min, 09:00–21:00', DEFAULT_SETTINGS.water.everyMin === 120 && DEFAULT_SETTINGS.water.start === '09:00' && DEFAULT_SETTINGS.water.end === '21:00');
t('everything off until the user opts in', KINDS.every((k) => !DEFAULT_SETTINGS[k].enabled));
t('nothing planned when all are off', plannedOccurrences(off, local(2026, 10, 28, 7, 0), noSkip).length === 0);
t('copy: "Sip break?" and "Lunch — want to log it?"', COPY.water.title === 'Sip break?' && COPY.lunch.title === 'Lunch — want to log it?');
t('no copy reports an absence (missed / forgot / didn’t / streak) or shouts', !/missed|forgot|forget|didn.t|streak|!/i.test(JSON.stringify(COPY)));

console.log('\n## migration: current users keep what they had');
let s = normalizeSettings({ midday: { enabled: true, time: '12:30' }, evening: { enabled: false, time: '21:00' } });
t('v2 Midday → lunch (on, 12:30); Evening → dinner (off, 21:00)', s.lunch.enabled && s.lunch.time === '12:30' && !s.dinner.enabled && s.dinner.time === '21:00');
t('…breakfast, snack and water start off with their defaults', !s.breakfast.enabled && s.breakfast.time === '08:30' && !s.snack.enabled && !s.water.enabled);
s = normalizeSettings({ meals: { enabled: true, lunch: '13:15', dinner: '20:00' } });
t('v1 meals → lunch + dinner, both inheriting enabled', s.lunch.enabled && s.lunch.time === '13:15' && s.dinner.enabled && s.dinner.time === '20:00');
s = normalizeSettings(null);
t('nothing stored → defaults', JSON.stringify(s) === JSON.stringify(DEFAULT_SETTINGS));
s = normalizeSettings({ breakfast: { enabled: true, time: '05:00' }, water: { enabled: true, everyHours: 7, start: '23:00', end: '08:00' } });
t('v3: times clamped to 06:00–22:00, bad old interval → 120 min, start/end ordered',
  s.breakfast.time === '06:00' && s.water.everyMin === 120 && s.water.start === '08:00' && s.water.end === '22:00', JSON.stringify(s.water));

console.log('\n## interval in minutes (2026-11-05): migration of the old everyHours');
t('everyHours 1 / 2 / 3 → 60 / 120 / 180 min', [1, 2, 3].every((h) => normalizeSettings({ water: { enabled: true, everyHours: h } }).water.everyMin === h * 60));
t('everyHours migration keeps on/off and the window', (() => { const w = normalizeSettings({ water: { enabled: true, everyHours: 3, start: '10:00', end: '20:00' } }).water;
  return w.enabled && w.everyMin === 180 && w.start === '10:00' && w.end === '20:00' && !('everyHours' in w); })());
t('everyMin wins over a stale everyHours', normalizeSettings({ water: { everyMin: 45, everyHours: 3 } }).water.everyMin === 45);
t('custom values snap to 15 min and clamp to 15 min – 6 h', clampEveryMin(20) === 15 && clampEveryMin(10) === 15 && clampEveryMin(52) === 45
  && clampEveryMin(400) === 360 && clampEveryMin('x') === 120 && clampEveryMin(null) === 120);
t('chips: 30 min · 1 h · 1.5 h · 2 h · 3 h', WATER_EVERY_PRESETS_MIN.map(formatInterval).join(' · ') === '30 min · 1 h · 1.5 h · 2 h · 3 h');
t('custom labels: 15 min, 1 h 15 min, 2.5 h, 6 h', formatInterval(15) === '15 min' && formatInterval(75) === '1 h 15 min' && formatInterval(150) === '2.5 h' && formatInterval(360) === '6 h');

console.log('\n## water times');
t('every 2 h, 09:00–21:00 → 7 a day', waterTimes(DEFAULT_SETTINGS.water).join() === '09:00,11:00,13:00,15:00,17:00,19:00,21:00');
t('every 3 h → 09, 12, 15, 18, 21', waterTimes({ ...DEFAULT_SETTINGS.water, everyMin: 180 }).join() === '09:00,12:00,15:00,18:00,21:00');
t('every 1 h, 10:00–12:30 → 10, 11, 12 (end inclusive only on the grid)', waterTimes({ enabled: true, everyMin: 60, start: '10:00', end: '12:30' }).join() === '10:00,11:00,12:00');

console.log('\n## schedule maths: count per day and the last slot before "Until" (09:00–21:00)');
const W = (everyMin, start = '09:00', end = '21:00') => waterTimes({ enabled: true, everyMin, start, end });
const last = (a) => a[a.length - 1];
for (const [every, count, lastSlot] of [[30, 25, '21:00'], [60, 13, '21:00'], [90, 9, '21:00'], [120, 7, '21:00'], [180, 5, '21:00'],
                                        [15, 49, '21:00'], [45, 17, '21:00'], [75, 10, '20:15'], [150, 5, '19:00'], [360, 3, '21:00']]) {
  const a = W(every);
  t(`every ${formatInterval(every)}: ${count} a day, last ${lastSlot}`, a.length === count && last(a) === lastSlot && a[0] === '09:00', `${a.length}, last ${last(a)}`);
}
t('the last slot is never after "Until" (every interval 15–360, odd windows)', (() => {
  for (let e = 15; e <= 360; e += 15) for (const [st, en] of [['09:00', '21:00'], ['06:00', '22:00'], ['10:10', '17:35'], ['08:00', '08:00']]) {
    const a = W(e, st, en);
    const toMin = (hm) => +hm.slice(0, 2) * 60 + +hm.slice(3);
    if (!a.length || a[0] !== st || toMin(last(a)) > toMin(en) || toMin(last(a)) + e <= toMin(en)) return false;
  }
  return true; })());
t('a window shorter than the interval → just the start time', W(180, '09:00', '10:00').join() === '09:00');

console.log('\n## skip rules');
const now = local(2026, 10, 28, 7, 0);
const rows = [{ meal_type: 'breakfast', logged_at: iso(2026, 10, 28, 8, 40) }, { meal_type: 'lunch', logged_at: iso(2026, 10, 27, 13, 0) }];
let sk = skipsFor(rows, now);
t('a meal logged today skips only that meal', sk.breakfast && !sk.lunch && !sk.snack && !sk.dinner);
t('yesterday’s lunch does not skip today’s', !sk.lunch);
t('water is skipped only when today’s goal is met', !skipsFor([], now, false).water && skipsFor([], now, true).water);

console.log('\n## planner');
const meals = withOn({ breakfast: { enabled: true }, lunch: { enabled: true }, snack: { enabled: true }, dinner: { enabled: true } });
let occ = plannedOccurrences(meals, local(2026, 10, 28, 7, 0), noSkip);
t(`morning: ${HORIZON_DAYS} days × 4 meals`, occ.length === HORIZON_DAYS * 4, String(occ.length));
t('each lands on its exact local time, sorted', occ.every((o) => hm(o.date) === meals[o.kind].time) && occ.every((o, i) => i === 0 || o.date >= occ[i - 1].date));
t('today: 08:30, 13:00, 17:00, 20:30', occ.slice(0, 4).map((o) => hm(o.date)).join() === '08:30,13:00,17:00,20:30' && occ[0].date.getDate() === 28);
occ = plannedOccurrences(meals, local(2026, 10, 28, 14, 0), noSkip);
t('after 13:00: today’s breakfast and lunch are gone', occ.length === HORIZON_DAYS * 4 - 2 && occ[0].kind === 'snack' && occ[0].date.getDate() === 28);
occ = plannedOccurrences(meals, local(2026, 10, 28, 7, 0), skipsFor(rows, now));
t('breakfast logged today → today’s breakfast dropped, tomorrow’s kept',
  !occ.some((o) => o.kind === 'breakfast' && o.date.getDate() === 28) && occ.some((o) => o.kind === 'breakfast' && o.date.getDate() === 29));
const water = withOn({ water: { enabled: true } });
occ = plannedOccurrences(water, local(2026, 10, 28, 12, 0), noSkip);
t('water at noon: 5 left today (13–21) + 7 a day for 13 more days', occ.length === 5 + 7 * (HORIZON_DAYS - 1), String(occ.length));
occ = plannedOccurrences(water, local(2026, 10, 28, 12, 0), { water: true });
t('goal met → the rest of today’s water dropped, tomorrow’s kept',
  !occ.some((o) => o.date.getDate() === 28) && occ.filter((o) => o.date.getDate() === 29).length === 7);
const hourly = withOn({ ...Object.fromEntries(MEAL_KINDS.map((k) => [k, { enabled: true }])), water: { enabled: true, everyMin: 60, start: '06:00', end: '22:00' } });
occ = plannedOccurrences(hourly, local(2026, 10, 28, 5, 0), noSkip, 30);
const tight = withOn({ water: { enabled: true, everyMin: 15, start: '06:00', end: '22:00' } });
const occTight = plannedOccurrences(tight, local(2026, 11, 5, 5, 0), noSkip);
t(`every 15 min, 06–22 (65 a day): capped at ${MAX_SCHEDULED}, soonest first`, occTight.length === MAX_SCHEDULED && hm(occTight[0].date) === '06:00'
  && occTight[0].date.getDate() === 5 && occTight.every((o, i) => i === 0 || o.date >= occTight[i - 1].date), String(occTight.length));
t(`never more than ${MAX_SCHEDULED} scheduled (Android's alarm limit is 500); the soonest kept`,
  occ.length === MAX_SCHEDULED && occ[0].date.getDate() === 28, String(occ.length));

console.log('\n## time helpers (unchanged)');
t('clamp to daytime', clampToDaytime('05:30') === '06:00' && clampToDaytime('23:15') === '22:00' && clampToDaytime('13:00') === '13:00');
t('12-hour display', formatTime12('13:00') === '1:00 PM' && formatTime12('08:30') === '8:30 AM' && formatTime12('00:05') === '12:05 AM');

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
