import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AmbientBackground } from '@/components/ambient-background';
import { Icon } from '@/components/Icon';
import { C, Fonts, Radius, Shadow } from '@/constants/theme';
import {
  billingAvailable,
  buy,
  loadOffer,
  openManageSubscription,
  restore,
  type BuyResult,
  type Offer,
  type RestoreResult,
} from '@/lib/billing';
import { getEntitlement, type Entitlement } from '@/lib/entitlement';
import { openLegal, PRIVACY_URL, TERMS_URL } from '@/lib/legal';

const BENEFITS: Array<{ title: string; sub: string }> = [
  { title: 'Unlimited AI logging', sub: 'Log by text, voice or photo with no daily cap' },
  { title: 'Weekly insights', sub: 'An honest, anti-guilt readout of your week' },
  { title: 'Diet planner', sub: "Tomorrow's meals built around your goals and history" },
  { title: 'Everything in Free', sub: 'Barcode scanning, exercises and weight tracking stay free' },
];

type Notice = { tone: 'good' | 'info' | 'bad'; title: string; message: string };

// What the user is told after Subscribe / Restore. Cancelled says nothing.
function noticeFor(r: BuyResult | RestoreResult): Notice | null {
  switch (r.kind) {
    case 'confirmed':
      return { tone: 'good', title: "You're on Premium", message: 'Unlimited AI logging, weekly insights and the planner are on. Thank you!' };
    case 'catching_up':
      return {
        tone: 'info',
        title: 'Payment received',
        message:
          "Google Play has your payment; our server is still catching up. Premium switches on by itself within a few minutes — you don't need to pay again.",
      };
    case 'nothing':
      return {
        tone: 'info',
        title: 'No subscription found',
        message: "This Google account doesn't have an active Calibreta Premium subscription.",
      };
    case 'unavailable':
      return { tone: 'bad', title: 'Not available', message: "Subscriptions can't be bought in this version of the app." };
    case 'cancelled':
      return null;
    default:
      return { tone: r.kind === 'pending' ? 'info' : 'bad', title: r.title, message: r.message };
  }
}

export default function PremiumScreen() {
  const available = billingAvailable();
  const [ent, setEnt] = useState<Entitlement | null>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [offerState, setOfferState] = useState<'loading' | 'ready' | 'failed'>(available ? 'loading' : 'failed');
  const [busy, setBusy] = useState<null | 'buy' | 'restore'>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const refreshEnt = useCallback(async () => {
    const e = await getEntitlement();
    if (alive.current && e) setEnt(e);
  }, []);
  useFocusEffect(useCallback(() => { void refreshEnt(); }, [refreshEnt]));

  // State is only set after the await (react-hooks/set-state-in-effect); the
  // first load starts from offerState 'loading', a retry sets it itself.
  const fetchOffer = useCallback(async () => {
    if (!available) return;
    const o = await loadOffer();
    if (!alive.current) return;
    setOffer(o);
    setOfferState(o ? 'ready' : 'failed');
  }, [available]);
  useEffect(() => { void fetchOffer(); }, [fetchOffer]);
  const retryOffer = () => { setOfferState('loading'); void fetchOffer(); };

  const isPremium = ent?.status === 'premium';

  async function onSubscribe() {
    if (!offer || busy) return;
    setBusy('buy');
    setNotice(null);
    const r = await buy(offer);
    if (!alive.current) return;
    setBusy(null);
    setNotice(noticeFor(r));
    void refreshEnt();
  }

  async function onRestore() {
    if (busy) return;
    setBusy('restore');
    setNotice(null);
    const r = await restore();
    if (!alive.current) return;
    setBusy(null);
    setNotice(noticeFor(r));
    void refreshEnt();
  }

  return (
    <View style={s.root}>
      <AmbientBackground />
      <SafeAreaView style={s.flex} edges={['top']}>
        <View style={s.header}>
          <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Go back" style={s.backBtn} hitSlop={8}>
            <Icon name="chevL" color={C.ink} size={20} strokeWidth={2} />
          </Pressable>
          <Text style={s.headerTitle}>Premium</Text>
          <View style={s.backBtn} />
        </View>

        <ScrollView style={s.flex} contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
          <View style={s.heroIcon}>
            <Icon name="spark" color="#fff" size={26} strokeWidth={1.8} />
          </View>
          <Text style={s.hero}>{isPremium ? "You're on\nCalibreta Premium" : 'Go unlimited with\nCalibreta Premium'}</Text>
          <Text style={s.heroSub}>
            {isPremium
              ? 'Everything below is unlocked. Thanks for supporting Calibreta.'
              : 'Keep the AI logging, insights and planner working without limits — same honest, no-guilt app, just more of it.'}
          </Text>

          <View style={s.card}>
            {BENEFITS.map((b, i) => (
              <View key={b.title} style={[s.benefit, i === 0 && s.benefitFirst]}>
                <View style={s.check}>
                  <Icon name="check" color={C.greenInk} size={15} strokeWidth={2.6} />
                </View>
                <View style={s.benefitText}>
                  <Text style={s.benefitTitle}>{b.title}</Text>
                  <Text style={s.benefitSub}>{b.sub}</Text>
                </View>
              </View>
            ))}
          </View>

          {notice ? (
            <View style={[s.notice, notice.tone === 'good' && s.noticeGood, notice.tone === 'bad' && s.noticeBad]} accessibilityLiveRegion="polite">
              <Text style={s.noticeTitle}>{notice.title}</Text>
              <Text style={s.noticeBody}>{notice.message}</Text>
            </View>
          ) : null}

          {isPremium ? (
            <Pressable
              style={({ pressed }) => [s.secondaryBtn, pressed && s.pressed]}
              onPress={() => void openManageSubscription()}
              accessibilityRole="button"
            >
              <Text style={s.secondaryBtnText}>Manage subscription</Text>
            </Pressable>
          ) : !available ? (
            <>
              <View style={s.comingBtn}>
                <Text style={s.comingText}>Subscriptions unavailable</Text>
              </View>
              <Text style={s.footnote}>
                Subscriptions can&apos;t be bought in this version of the app. Your free trial and daily free
                logs keep working.
              </Text>
            </>
          ) : (
            <>
              <Pressable
                style={({ pressed }) => [s.primaryBtn, (!offer || busy) && s.disabled, pressed && offer && !busy && s.pressed]}
                onPress={() => void onSubscribe()}
                disabled={!offer || busy != null}
                accessibilityRole="button"
                accessibilityState={{ disabled: !offer || busy != null, busy: busy === 'buy' }}
              >
                {busy === 'buy' ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={s.primaryText}>
                    {offer ? `Subscribe · ${offer.priceString} / month` : offerState === 'loading' ? 'Loading price…' : 'Subscribe'}
                  </Text>
                )}
              </Pressable>
              {offerState === 'failed' ? (
                <Pressable onPress={retryOffer} hitSlop={8} accessibilityRole="button">
                  <Text style={s.retry}>Couldn&apos;t load the price from Google Play. Tap to try again.</Text>
                </Pressable>
              ) : null}
              {busy === 'buy' ? <Text style={s.footnote}>Confirming with Google Play — this can take a few seconds.</Text> : null}
            </>
          )}

          {available ? (
            <Pressable
              style={({ pressed }) => [s.restoreBtn, pressed && s.pressed]}
              onPress={() => void onRestore()}
              disabled={busy != null}
              hitSlop={6}
              accessibilityRole="button"
            >
              {busy === 'restore' ? <ActivityIndicator color={C.greenInk} /> : <Text style={s.restoreText}>Restore purchases</Text>}
            </Pressable>
          ) : null}

          {available && !isPremium ? (
            <Text style={s.fine}>
              {offer ? `${offer.priceString} a month` : 'Billed monthly'}, charged to your Google Play account. It renews
              automatically every month until you cancel. Cancel any time in Google Play → Payments &amp; subscriptions →
              Subscriptions; Premium stays on until the end of the month you&apos;ve paid for. Deleting the app or your
              Calibreta account does not cancel it.
            </Text>
          ) : null}
          {available ? (
            <Text style={s.fine}>Reinstalled or started fresh? Tap Restore purchases to bring your subscription back.</Text>
          ) : null}

          <View style={s.legalRow}>
            <Pressable onPress={() => void openLegal(TERMS_URL)} hitSlop={8} accessibilityRole="link">
              <Text style={s.legalLink}>Terms</Text>
            </Pressable>
            <Text style={s.legalDot}>·</Text>
            <Pressable onPress={() => void openLegal(PRIVACY_URL)} hitSlop={8} accessibilityRole="link">
              <Text style={s.legalLink}>Privacy</Text>
            </Pressable>
          </View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 8,
  },
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontFamily: Fonts?.display ?? 'system',
    fontSize: 20,
    color: C.ink,
    letterSpacing: -0.3,
  },

  scroll: { paddingHorizontal: 22, paddingBottom: 80, alignItems: 'center' },
  heroIcon: {
    width: 58,
    height: 58,
    borderRadius: 18,
    backgroundColor: C.green,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
    marginBottom: 16,
    ...Shadow.md,
  },
  hero: {
    fontFamily: Fonts?.display ?? 'system',
    fontSize: 26,
    lineHeight: 31,
    color: C.ink,
    textAlign: 'center',
    letterSpacing: -0.4,
  },
  heroSub: {
    fontFamily: Fonts?.body ?? 'system',
    fontSize: 14.5,
    color: C.inkSoft,
    textAlign: 'center',
    lineHeight: 22,
    marginTop: 10,
    marginBottom: 24,
    paddingHorizontal: 4,
  },

  card: {
    alignSelf: 'stretch',
    backgroundColor: C.card,
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: C.cardBorder,
    padding: 18,
    ...Shadow.sm,
  },
  benefit: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 13,
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.line,
  },
  benefitFirst: { paddingTop: 0, borderTopWidth: 0 },
  check: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: C.greenSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  benefitText: { flex: 1, gap: 2, paddingBottom: 14 },
  benefitTitle: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, fontWeight: '600', color: C.ink },
  benefitSub: { fontFamily: Fonts?.body ?? 'system', fontSize: 13, color: C.inkSoft, lineHeight: 19 },

  comingBtn: {
    alignSelf: 'stretch',
    backgroundColor: C.greenSoft,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: 'rgba(76,124,99,0.22)',
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 22,
  },
  comingText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, fontWeight: '600', color: C.greenInk },
  primaryBtn: {
    alignSelf: 'stretch',
    backgroundColor: C.green,
    borderRadius: Radius.md,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 22,
    ...Shadow.md,
  },
  primaryText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, fontWeight: '600', color: '#fff' },
  secondaryBtn: {
    alignSelf: 'stretch',
    backgroundColor: C.card,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: C.cardBorder,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 22,
  },
  secondaryBtnText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, fontWeight: '600', color: C.ink },
  disabled: { opacity: 0.55 },
  pressed: { opacity: 0.8 },
  retry: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.greenInk, textAlign: 'center', marginTop: 10, textDecorationLine: 'underline' },
  restoreBtn: { height: 44, alignItems: 'center', justifyContent: 'center', marginTop: 8, alignSelf: 'center', paddingHorizontal: 12 },
  restoreText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: C.greenInk },
  notice: {
    alignSelf: 'stretch',
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: C.cardBorder,
    backgroundColor: C.card,
    padding: 14,
    marginTop: 18,
    gap: 4,
  },
  noticeGood: { backgroundColor: C.greenSoft, borderColor: 'rgba(76,124,99,0.22)' },
  noticeBad: { borderColor: 'rgba(180,70,60,0.35)' },
  noticeTitle: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14.5, fontWeight: '600', color: C.ink },
  noticeBody: { fontFamily: Fonts?.body ?? 'system', fontSize: 13, color: C.inkSoft, lineHeight: 19 },
  fine: {
    fontFamily: Fonts?.body ?? 'system',
    fontSize: 11.5,
    color: C.inkSoft,
    textAlign: 'center',
    lineHeight: 17,
    marginTop: 10,
    paddingHorizontal: 6,
  },
  legalRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 },
  legalLink: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 12.5, fontWeight: '600', color: C.inkSoft, textDecorationLine: 'underline' },
  legalDot: { color: C.inkDim, fontSize: 12.5 },
  footnote: {
    fontFamily: Fonts?.body ?? 'system',
    fontSize: 12,
    color: C.inkSoft,
    textAlign: 'center',
    lineHeight: 18,
    marginTop: 12,
    paddingHorizontal: 8,
  },
});
