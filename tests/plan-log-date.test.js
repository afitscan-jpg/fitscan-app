// node tests/plan-log-date.test.js — which diary date a planned meal is logged to.
const ts = require('typescript'); const fs = require('fs'); const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'src/lib/plan-log-date.ts'), 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { module: 'commonjs', target: 'es2020' } }).outputText;
const m = {}; new Function('exports', 'require', out)(m, require);
const { logDateFor, locksPlan, dayLabel, localISODate, localTomorrowISO } = m;
let fails = 0; const t = (n, c, d) => { console.log((c ? 'ok    ' : 'FAIL  ') + n + (c || d === undefined ? '' : `  — ${JSON.stringify(d)}`)); if (!c) fails++; };

const today = '2026-11-03', tomorrow = '2026-11-04';

// Plan for today -> straight to today, no question
let r = logDateFor(today, today);
t("plan for today: logs to today, no choice", r.kind === 'direct' && r.date === today, r);
t("today's meal locks today's plan", locksPlan(r.date, today));

// Plan for tomorrow -> one-tap choice, default today
r = logDateFor(tomorrow, today);
t('plan for tomorrow: asks', r.kind === 'choose' && r.planDate === tomorrow && r.today === today, r);
t('... and the default is today (eating it now)', r.defaultDate === today, r);
t('logged for tomorrow: locks tomorrow\'s plan', locksPlan(tomorrow, tomorrow));
t('logged for today from tomorrow\'s plan: does NOT lock tomorrow\'s plan', !locksPlan(today, tomorrow));

// Odd inputs fall back to today, never to a guessed date
t('unknown plan date: today, no choice', logDateFor(null, today).kind === 'direct' && logDateFor(undefined, today).date === today);
t('malformed plan date: today', logDateFor('tomorrow', today).date === today);
t('a stale plan (yesterday): today, no choice', logDateFor('2026-11-02', today).kind === 'direct');
t('no logged date never locks', !locksPlan(null, tomorrow) && !locksPlan(today, null));

// Labels
t("labels: today / tomorrow", dayLabel(today, today) === 'today' && dayLabel(tomorrow, today) === 'tomorrow');
t('label across a month end', dayLabel('2026-12-01', '2026-11-30') === 'tomorrow');
t('label for another date is the date', dayLabel('2026-11-09', today) === '2026-11-09');

// Local date helpers use the device day, not UTC
const lateNight = new Date(2026, 10, 3, 23, 30);   // 3 Nov 23:30 local
t('localISODate uses the local calendar day', localISODate(lateNight) === '2026-11-03');
t('localTomorrowISO is the next local day', localTomorrowISO(lateNight) === '2026-11-04');
t('localTomorrowISO across a year end', localTomorrowISO(new Date(2026, 11, 31, 9)) === '2027-01-01');

console.log(fails ? `\n${fails} FAILED` : '\nall ok'); process.exit(fails ? 1 : 0);
