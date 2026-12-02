// node tests/billing-core.test.js — subscriptions without the SDK: which package is
// sold, what each store error tells the user, waiting for the server after a
// purchase (trial users are already is_premium, so only status 'premium' counts),
// which RevenueCat user the SDK follows, and the Manage subscription link.
const ts = require('typescript'); const fs = require('fs'); const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'src/lib/billing-core.ts'), 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { module: 'commonjs', target: 'es2020' } }).outputText;
const m = {}; new Function('exports', 'require', out)(m, require);
let fails = 0; const t = (n, c, d) => { console.log((c ? 'ok    ' : 'FAIL  ') + n + (c || d === undefined ? '' : `  — ${JSON.stringify(d)}`)); if (!c) fails++; };

(async () => {
  // ── pickMonthly ───────────────────────────────────────────────────────────────
  const pkg = (identifier, product, price = '₹199.00') => ({ identifier, product: { identifier: product, priceString: price } });
  const monthly = pkg('$rc_monthly', 'calibreta_premium_monthly:monthly');
  t('the offering\'s monthly package is sold', m.pickMonthly({ current: { monthly, availablePackages: [monthly] } }) === monthly);
  t('no monthly slot: the $rc_monthly package', m.pickMonthly({ current: { monthly: null, availablePackages: [pkg('x', 'other'), monthly] } }) === monthly);
  const custom = pkg('custom', 'calibreta_premium_monthly:monthly');
  t('…or a package for our product (subscription:base_plan)', m.pickMonthly({ current: { monthly: null, availablePackages: [pkg('y', 'other'), custom] } }) === custom);
  t('no current offering → null (paywall says the price could not load)', m.pickMonthly({ current: null }) === null);
  t('nothing that matches → null, never another product', m.pickMonthly({ current: { monthly: null, availablePackages: [pkg('y', 'other')] } }) === null);
  t('null offerings → null', m.pickMonthly(null) === null);

  // ── purchaseFailure ───────────────────────────────────────────────────────────
  const f = (code) => m.purchaseFailure({ code });
  t('user backed out (1) → cancelled, nothing shown', f('1').kind === 'cancelled' && !('message' in f('1')));
  t('slow card (20) → pending, says not to pay again', f('20').kind === 'pending' && /don't need to pay again/.test(f('20').message));
  t('already owned (6) → points at Restore', f('6').kind === 'already_owned' && /Restore purchases/.test(f('6').message));
  for (const c of ['7', '13', '40']) t(`on another profile (${c}) → points at Restore`, f(c).kind === 'other_account' && /Restore purchases/.test(f(c).message));
  for (const c of ['10', '35', '32']) t(`network (${c}) → no connection, not charged`, f(c).kind === 'network' && /haven't been charged/.test(f(c).message));
  t('not allowed (3) → store, explains', f('3').kind === 'store' && /can't make purchases/.test(f('3').message));
  t('unknown code → store error, not charged', f('99').kind === 'store' && /haven't been charged/.test(f('99').message));
  t('a non-RevenueCat error / null → store error, no throw', m.purchaseFailure(new Error('x')).kind === 'store' && m.purchaseFailure(null).kind === 'store');
  t('numeric codes are read too', m.purchaseFailure({ code: 1 }).kind === 'cancelled');

  // ── serverHasPremium / confirmPremium ─────────────────────────────────────────
  t('trial (is_premium but not paid) is NOT confirmation', !m.serverHasPremium({ status: 'trial', is_premium: true }));
  t('premium is confirmation', m.serverHasPremium({ status: 'premium' }));
  t('null is not', !m.serverHasPremium(null));

  function clock() {
    let now = 0; const sleeps = [];
    return { now: () => now, sleep: async (ms) => { sleeps.push(ms); now += ms; }, sleeps };
  }
  let c = clock(); let reads = 0;
  let r = await m.confirmPremium({ sync: async () => ({ status: 'premium' }), read: async () => { reads++; return null; }, ...c });
  t('sync already premium → confirmed, no polling', r === 'confirmed' && reads === 0 && c.sleeps.length === 0);

  c = clock(); reads = 0;
  r = await m.confirmPremium({ sync: async () => ({ status: 'trial' }), read: async () => (++reads >= 3 ? { status: 'premium' } : { status: 'trial' }), ...c });
  t('webhook lands while polling → confirmed on the 3rd read', r === 'confirmed' && reads === 3 && c.sleeps.every((s) => s === m.CONFIRM_INTERVAL_MS));

  c = clock(); reads = 0;
  r = await m.confirmPremium({ sync: async () => ({ status: 'trial' }), read: async () => { reads++; return { status: 'trial' }; }, ...c });
  t('never premium → catching_up after 20 s (not "failed")', r === 'catching_up' && c.now() >= m.CONFIRM_TIMEOUT_MS && c.now() < m.CONFIRM_TIMEOUT_MS + m.CONFIRM_INTERVAL_MS + 1);
  t('…polled about every 2 s', reads === m.CONFIRM_TIMEOUT_MS / m.CONFIRM_INTERVAL_MS, reads);

  c = clock(); reads = 0;
  r = await m.confirmPremium({ sync: async () => { throw new Error('down'); }, read: async () => { reads++; if (reads === 1) throw new Error('blip'); return { status: 'premium' }; }, ...c });
  t('a throwing sync and a throwing read are just "not yet"', r === 'confirmed' && reads === 2);

  c = clock();
  r = await m.confirmPremium({ sync: async () => null, read: async () => null, ...c, timeoutMs: 5000, intervalMs: 1000 });
  t('timeout and interval can be set', r === 'catching_up' && c.sleeps.length === 5);

  // ── nextRcUser ────────────────────────────────────────────────────────────────
  const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
  t('same uid → nothing to do', m.nextRcUser(A, A) === null);
  t('uid changed (Start fresh / sign in / delete) → log in as the new one', m.nextRcUser(A, B) === B);
  t('signed out (no session) → stay, never log out to an anonymous RevenueCat id', m.nextRcUser(A, null) === null && m.nextRcUser(A, '') === null);
  t('first uid → log in', m.nextRcUser(null, A) === A);

  // ── manageUrl ─────────────────────────────────────────────────────────────────
  t('RevenueCat managementURL is used', m.manageUrl('https://play.google.com/store/account/subscriptions?x=1') === 'https://play.google.com/store/account/subscriptions?x=1');
  t('none → Play subscriptions page for this sku and package',
    m.manageUrl(null) === 'https://play.google.com/store/account/subscriptions?sku=calibreta_premium_monthly&package=com.sr8mu.fitscan');
  t('blank or non-https → the Play page', m.manageUrl('  ') === m.PLAY_MANAGE_URL && m.manageUrl('javascript:alert(1)') === m.PLAY_MANAGE_URL);

  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})();
