// node tests/reminders-core.test.js — skip logic and scheduling times for local reminders.
const ts = require('typescript'); const fs = require('fs'); const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'src/lib/reminders-core.ts'), 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { module: 'commonjs', target: 'es2020' } }).outputText;
const m = {}; new Function('exports', 'require', out)(m, require);
const { DEFAULT_SETTINGS, COPY, plannedOccurrences, skipsFor, shouldSkipMidday, shouldSkipEvening, clampToDaytime, normalizeSettings, formatTime12, HORIZON_DAYS } = m;
let fails = 0; const t = (n, c, d) => { console.log((c ? 'ok    ' : 'FAIL  ') + n + (!c && d ? '  — ' + d : '')); if (!c) fails++; };

const both = { midday: { enabled: true, time: '13:00' }, evening: { enabled: true, time: '20:30' } };
const noSkip = { midday: false, evening: false };
const local = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi, 0, 0);
const hm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const iso = (y, mo, d, h, mi) => local(y, mo, d, h, mi).toISOString();

console.log('## defaults and copy');
t('defaults: Midday 13:00, Evening 20:30, both off until opted in', DEFAULT_SETTINGS.midday.time === '13:00' && DEFAULT_SETTINGS.evening.time === '20:30' && !DEFAULT_SETTINGS.midday.enabled && !DEFAULT_SETTINGS.evening.enabled);
t('copy is the approved anti-guilt text', COPY.midday.title === 'Lunch, if you want to log it.' && COPY.midday.body === 'Takes ten seconds. Or not — tomorrow’s fine too.'
  && COPY.evening.title === 'How did today go?' && COPY.evening.body === 'Log what you can remember. Close enough is fine.');
t('no copy mentions streaks or forgetting', !/streak|forgot|missed|didn.t/i.test(JSON.stringify(COPY)));

console.log('\n## scheduling times');
let occ = plannedOccurrences(both, local(2026, 10, 20, 9, 0), noSkip);
t(`morning: ${HORIZON_DAYS} days × 2 reminders, today included`, occ.length === HORIZON_DAYS * 2, String(occ.length));
t('first two are today 13:00 then 20:30', hm(occ[0].date) === '13:00' && occ[0].kind === 'midday' && occ[0].date.getDate() === 20 && hm(occ[1].date) === '20:30' && occ[1].kind === 'evening');
t('every occurrence lands on its exact local wall-clock time', occ.every((o) => hm(o.date) === both[o.kind].time));
t('sorted by time', occ.every((o, i) => i === 0 || o.date >= occ[i - 1].date));
occ = plannedOccurrences(both, local(2026, 10, 20, 14, 0), noSkip);
t('after 13:00: today’s midday is gone, today’s evening stays', occ.length === HORIZON_DAYS * 2 - 1 && occ[0].kind === 'evening' && occ[0].date.getDate() === 20);
occ = plannedOccurrences(both, local(2026, 10, 20, 21, 0), noSkip);
t('after 20:30: nothing more today, tomorrow midday is first', occ.length === HORIZON_DAYS * 2 - 2 && occ[0].kind === 'midday' && occ[0].date.getDate() === 21);
occ = plannedOccurrences({ ...both, evening: { enabled: false, time: '20:30' } }, local(2026, 10, 20, 9, 0), noSkip);
t('a disabled reminder schedules nothing', occ.length === HORIZON_DAYS && occ.every((o) => o.kind === 'midday'));
occ = plannedOccurrences(both, local(2026, 10, 31, 9, 0), noSkip);
t('horizon crosses a month boundary', occ.some((o) => o.date.getMonth() === 10 && o.date.getDate() === 1));

console.log('\n## skip logic: today only, re-armed for tomorrow');
occ = plannedOccurrences(both, local(2026, 10, 20, 9, 0), { midday: true, evening: false });
t('midday skipped today: first is today 20:30, tomorrow 13:00 still there', occ.length === HORIZON_DAYS * 2 - 1 && occ[0].kind === 'evening' && occ[1].kind === 'midday' && occ[1].date.getDate() === 21);
occ = plannedOccurrences(both, local(2026, 10, 20, 9, 0), { midday: true, evening: true });
t('both skipped today: nothing today, both tomorrow', occ.length === HORIZON_DAYS * 2 - 2 && occ[0].date.getDate() === 21 && occ[1].date.getDate() === 21);

const now = local(2026, 10, 20, 12, 30);
t('midday skips when lunch is logged today (even at 10:30)', shouldSkipMidday([{ meal_type: 'lunch', logged_at: iso(2026, 10, 20, 10, 30) }], now));
t('midday skips when anything was logged from 11:00 today', shouldSkipMidday([{ meal_type: 'snack', logged_at: iso(2026, 10, 20, 11, 5) }], now));
t('midday does NOT skip for a 9:00 breakfast', !shouldSkipMidday([{ meal_type: 'breakfast', logged_at: iso(2026, 10, 20, 9, 0) }], now));
t('midday does NOT skip for yesterday’s lunch', !shouldSkipMidday([{ meal_type: 'lunch', logged_at: iso(2026, 10, 19, 13, 0) }], now));
const eve = local(2026, 10, 20, 19, 0);
t('evening skips when anything was logged from 17:00', shouldSkipEvening([{ meal_type: 'snack', logged_at: iso(2026, 10, 20, 17, 0) }], eve));
t('evening does NOT skip for a 13:00 lunch', !shouldSkipEvening([{ meal_type: 'lunch', logged_at: iso(2026, 10, 20, 13, 0) }], eve));
t('evening does NOT skip for 16:59', !shouldSkipEvening([{ meal_type: 'snack', logged_at: iso(2026, 10, 20, 16, 59) }], eve));
t('empty day skips nothing', JSON.stringify(skipsFor([], now)) === JSON.stringify({ midday: false, evening: false }));
t('a bad timestamp is ignored', !shouldSkipMidday([{ meal_type: 'lunch', logged_at: 'nope' }], now));

console.log('\n## nothing at night + migration');
t('clamp: 23:30 → 22:00, 04:00 → 06:00, 13:00 stays', clampToDaytime('23:30') === '22:00' && clampToDaytime('04:00') === '06:00' && clampToDaytime('13:00') === '13:00');
const v1 = normalizeSettings({ meals: { enabled: true, lunch: '12:45', dinner: '21:15' }, weighIn: { enabled: true }, weeklyInsight: { enabled: true } });
t('v1 settings migrate: lunch→midday, dinner→evening, enabled inherited, extras dropped', v1.midday.time === '12:45' && v1.evening.time === '21:15' && v1.midday.enabled && v1.evening.enabled && !('weighIn' in v1));
const v2 = normalizeSettings({ midday: { enabled: true, time: '02:00' }, evening: { time: '20:00' } });
t('v2 settings: night time clamped, missing fields defaulted', v2.midday.time === '06:00' && v2.evening.enabled === false && v2.evening.time === '20:00');
t('garbage → defaults', JSON.stringify(normalizeSettings('x')) === JSON.stringify(DEFAULT_SETTINGS));
t('formatTime12', formatTime12('13:00') === '1:00 PM' && formatTime12('00:05') === '12:05 AM' && formatTime12('20:30') === '8:30 PM');

console.log(fails ? `\n${fails} FAILED` : '\nall ok'); process.exit(fails ? 1 : 0);
