// node tests/data-sources.test.js — Data sources: the built-in list matches the
// backend's credit lines word for word and never lists IFCT; /sources wins when
// it answers; a failed fetch falls back. Ask-word chips: one per resolved option,
// "Something else" for the rest.
const ts = require('typescript'); const fs = require('fs'); const path = require('path');
const load = (rel, stubs) => {
  const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
  const out = ts.transpileModule(src, { compilerOptions: { module: 'commonjs', target: 'es2020' } }).outputText;
  const m = {}; new Function('exports', 'require', out)(m, (id) => stubs[id] ?? require(id));
  return m;
};
let fails = 0; const t = (n, c, d) => { console.log((c ? 'ok    ' : 'FAIL  ') + n + (!c && d ? '  — ' + d : '')); if (!c) fails++; };

let apiImpl = async () => { throw new Error('offline'); };
const sources = load('src/lib/sources.ts', { './api': { apiFetch: (p) => apiImpl(p) } });
const { FALLBACK_SOURCES, BADGE_MEANINGS, badgeMeanings, fetchSources, sourceName } = sources;

console.log('## fallback list');
t('usda, cofid, off — in that order', FALLBACK_SOURCES.map((s) => s.key).join() === 'usda,cofid,off');
t('no IFCT in the built-in list', !FALLBACK_SOURCES.some((s) => s.key === 'ifct' || /IFCT|Indian Food/i.test(s.name + s.attribution)));
// Exact strings from backend value_resolver.SOURCE_ATTRIBUTION.
const BACKEND = {
  usda: 'USDA FoodData Central (public domain).',
  cofid: "Contains public sector information licensed under the Open Government Licence v3.0. Source: Public Health England, McCance and Widdowson's The Composition of Foods Integrated Dataset 2021.",
  off: 'Open Food Facts (ODbL).',
};
for (const k of Object.keys(BACKEND)) {
  const row = FALLBACK_SOURCES.find((s) => s.key === k);
  t(`${k} credit line matches the backend`, row && row.attribution === BACKEND[k], row && row.attribution);
}
t('CoFID licence is OGL v3', /Open Government Licence v3\.0/.test(FALLBACK_SOURCES[1].licence));
t('OFF licence is ODbL', /ODbL/.test(FALLBACK_SOURCES[2].licence));
for (const b of ['UK lab data (CoFID)', 'USDA verified', 'Calculated']) {
  t(`badge "${b}" is explained`, BADGE_MEANINGS.some((m) => m.badge === b && m.meaning.length > 10));
}
t('estimate badge is explained', BADGE_MEANINGS.some((m) => /Estimate/.test(m.badge)));
t('fallback adds no extra badge lines', badgeMeanings(FALLBACK_SOURCES).length === BADGE_MEANINGS.length);
t('a server-only source badge gets a line', badgeMeanings([...FALLBACK_SOURCES, { key: 'ifct', name: 'Indian Food Composition Tables 2017', badge: 'IFCT verified' }])
  .some((b) => b.badge === 'IFCT verified' && /Indian Food Composition/.test(b.meaning)));
t('sourceName(cofid)', /CoFID/.test(sourceName('cofid')));
t('sourceName(unknown) is null', sourceName('nope') === null && sourceName(null) === null);

(async () => {
  console.log('## fetchSources');
  t('offline → fallback', (await fetchSources()) === FALLBACK_SOURCES);
  apiImpl = async () => ({ sources: [] });
  t('empty list → fallback', (await fetchSources()) === FALLBACK_SOURCES);
  const live = [...FALLBACK_SOURCES, { key: 'ifct', name: 'IFCT', badge: 'IFCT verified', licence: 'x', attribution: 'y', url: 'z' }];
  let asked = null; apiImpl = async (p) => { asked = p; return { sources: live }; };
  const got = await fetchSources();
  t('server list wins (IFCT shown only when the server sends it)', got === live && got.some((s) => s.key === 'ifct'));
  t('asks GET /sources', asked === '/sources');

  console.log('## ask-word chips');
  const textLog = load('src/lib/text-log.ts', { './api': {}, './log-events': { emitLogsChanged() {} } });
  const { questionChips } = textLog;
  const aloo = questionChips({ term: 'aloo bhaji', question: 'Fritter or sabzi?', options: [
    { label: 'sabzi', canonical_food_id: 'a1', name: 'Bhaji, potato' },
    { label: 'fritter', canonical_food_id: 'b2', name: 'Pakora/bhajia, potato' }] });
  t('both resolved → two chips, no "something else"', aloo.choices.length === 2 && !aloo.other);
  const keema = questionChips({ term: 'keema', question: 'Lamb or chicken?', options: [
    { label: 'lamb', canonical_food_id: 'k1', name: 'Kheema, lamb, homemade' },
    { label: 'chicken', canonical_food_id: null, name: null }] });
  t('null option → "something else"', keema.choices.length === 1 && keema.choices[0].canonicalFoodId === 'k1' && keema.other);
  const none = questionChips({ term: 'x', question: '?', options: [{ label: 'a', canonical_food_id: null, name: 'Gone row' }] });
  t('nothing resolved → still a way forward', none.choices.length === 0 && none.other);

  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})();
