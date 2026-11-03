// node tests/reminders-core.test.js — v3 local reminders: meals (breakfast /
// lunch / snack / dinner) and water; migration from v2 (Midday/Evening) and v1;
// skip rules; the planner; anti-guilt copy.
const ts = require('typescript'); const fs = require('fs'); const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'src/lib/reminders-core.ts'), 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { module: 'commonjs', target: 'es2020' } }).outputText;
const m = {}; new Function('exports', 'require', out)(m, require);
const { DEFAULT_SETTINGS, COPY, KINDS, MEAL_KINDS, plannedOccurrences, skipsFor, clampToDaytime, normalizeSettings,
        formatTime12, waterTimes, HORIZON_DAYS, MAX_SCHEDULED } = m;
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
t('water default: every 2 h, 09:00–21:00', DEFAULT_SETTINGS.water.everyHours === 2 && DEFAULT_SETTINGS.water.start === '09:00' && DEFAULT_SETTINGS.water.end === '21:00');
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
t('v3: times clamped to 06:00–22:00, bad interval → 2 h, start/end ordered',
  s.breakfast.time === '06:00' && s.water.everyHours === 2 && s.water.start === '08:00' && s.water.end === '22:00', JSON.stringify(s.water));

console.log('\n## water times');
t('every 2 h, 09:00–21:00 → 7 a day', waterTimes(DEFAULT_SETTINGS.water).join() === '09:00,11:00,13:00,15:00,17:00,19:00,21:00');
t('every 3 h → 09, 12, 15, 18, 21', waterTimes({ ...DEFAULT_SETTINGS.water, everyHours: 3 }).join() === '09:00,12:00,15:00,18:00,21:00');
t('every 1 h, 10:00–12:30 → 10, 11, 12 (end inclusive only on the hour grid)', waterTimes({ enabled: true, everyHours: 1, start: '10:00', end: '12:30' }).join() === '10:00,11:00,12:00');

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
const hourly = withOn({ ...Object.fromEntries(MEAL_KINDS.map((k) => [k, { enabled: true }])), water: { enabled: true, everyHours: 1, start: '06:00', end: '22:00' } });
occ = plannedOccurrences(hourly, local(2026, 10, 28, 5, 0), noSkip, 30);
t(`never more than ${MAX_SCHEDULED} scheduled (Android's alarm limit is 500); the soonest kept`,
  occ.length === MAX_SCHEDULED && occ[0].date.getDate() === 28, String(occ.length));

console.log('\n## time helpers (unchanged)');
t('clamp to daytime', clampToDaytime('05:30') === '06:00' && clampToDaytime('23:15') === '22:00' && clampToDaytime('13:00') === '13:00');
t('12-hour display', formatTime12('13:00') === '1:00 PM' && formatTime12('08:30') === '8:30 AM' && formatTime12('00:05') === '12:05 AM');

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
