import { router, useFocusEffect } from 'expo-router';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  type GestureResponderEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { LinearGradient as SvgLinearGradient, Defs, Stop, Svg } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import Reanimated, {
  Easing as REasing,
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { AmbientBackground } from '@/components/ambient-background';
import { useToast } from '@/components/toast';
import { runOptimistic } from '@/lib/optimistic';
import { AnimatedPressable } from '@/components/animated-pressable';
import { GlassCard } from '@/components/glass-card';
import { SkeletonPulse } from '@/components/skeleton-pulse';
import { WeightCard } from '@/components/weight-card';
import { useCountUp } from '@/hooks/use-count-up';
import { BrandMark } from '@/components/brand/brand-mark';
import { Breathe } from '@/components/motion/breathe';
import { ShareDayCard } from '@/components/share-day-card';
import { useLogsChanged } from '@/hooks/use-logs-changed';
import { buildShareCard, FIRST_SHARE_NOTE } from '@/lib/share-day';
import { shareDayCard } from '@/lib/share-day-capture';
import { CIcon } from '@/components/CalibretaIcon';
import { Icon } from '@/components/Icon';
import { C, Fonts, Gradients, Radius, RingGradient, Shadow, Spacing } from '@/constants/theme';
import {
  addWater,
  deleteFoodLog,
  getDailyTotals,
  getDataFootprint,
  getProfile,
  getStreak,
  getTodayLog,
  getWaterToday,
  getWeekTotals,
  undoLastWater,
  updateFoodLog,
  updateProfile,
  type DailyTotals,
  type DayTotal,
  type Goal,
  type Profile,
  type Streak,
  type LogSource,
} from '@/lib/db';
import { authFetch, PaywallError } from '@/lib/api';
import { localISODate } from '@/lib/plan-log-date';
import { getEntitlement, trialDaysLeft, type Entitlement } from '@/lib/entitlement';
import { getAuthState } from '@/lib/auth';
import { celebrate, logSuccess } from '@/lib/feedback';
import { PickFoodsSheet, type PickableFood } from '@/components/pick-foods-sheet';
import { addFavorite, getFavorites, isFavorite, removeFavorite, saveMeal, type FavoriteFood } from '@/lib/quick-log';
import { afterWeeklyInsight, syncWidgetFromDiary } from '@/lib/success-moments';
import { getExerciseLogs, type ExerciseLog } from '@/lib/exercises';
import { getAdaptiveTdee, type AdaptiveTdee } from '@/lib/me';
import {
  dismissRemindersNudge,
  enableBothReminders,
  shouldOfferRemindersNudge,
  syncReminders,
} from '@/lib/reminders';
import { PaywallSheet } from '@/components/paywall-sheet';
import { KeyboardSheet } from '@/components/keyboard-sheet';
import { WaterSettingsSheet } from '@/components/water-settings-sheet';
import { glassesFromMl, waterSettingsFrom, type WaterSettings } from '@/lib/water';

// TRIAL kill-switch (fluid layer): a single spring follower gives the whole Home
// content a tiny weight-in-water trail on fast flicks only. Flip to false to
// remove it entirely in one line after device testing.
const FLUID_CONTENT_LAG = true;

// Ink-drop tap ripple (fluid layer) — tuned to be clearly visible on every tap
// yet still calm, never flashy. Tweak these three after feeling it on device:
const INK_PEAK_OPACITY = 0.5;   // opacity at the moment of the tap (was 0.32)
const INK_END_SCALE    = 1.7;   // how wide the disc spreads before it fades
const INK_FADE_MS      = 800;   // how long the ripple takes to fade out

// Session-scoped dismiss flag for the account nudge — once dismissed it won't
// reappear until the app is relaunched (kept in memory on purpose).
let accountNudgeDismissed = false;

// Mount-only staggered section reveal (section i enters at i*60ms, 350ms cbOut,
// translateY 12→0). Uses useAnimatedStyle rather than the `entering` prop, which
// is release-fragile on this stack (see motion notes). Each StaggerIn mounts once
// (after the load flag flips) so it plays once and never re-staggers on refresh.
function StaggerIn({ index, children }: { index: number; children: ReactNode }) {
  const reduced = useReducedMotion();
  const v = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    if (reduced) { v.value = 1; return; }
    v.value = withDelay(index * 60, withTiming(1, { duration: 350, easing: REasing.out(REasing.cubic) }));
  }, [v, reduced, index]);
  const style = useAnimatedStyle(() => ({
    opacity: v.value,
    transform: [{ translateY: 12 * (1 - v.value) }],
  }));
  return <Reanimated.View style={style}>{children}</Reanimated.View>;
}

// ─── Types ───────────────────────────────────────────────────────────────────

type TodayEntry = Awaited<ReturnType<typeof getTodayLog>>[number];
type MealTypeLocal = 'breakfast' | 'lunch' | 'dinner' | 'snack';
type WaterData = { ml: number; glasses: number };

interface WeekInsight {
  readout: string;
  one_change: string;
  tomorrow_plan: string;
  /** LIVE count of days logged this week — always current, so the badge can
   *  never contradict the week strip beside it. */
  days_logged: number;
  /** The count the narrative was actually written from (may lag days_logged). */
  insight_days_logged?: number | null;
  /** True when the stored narrative predates the current day count. */
  stale?: boolean;
  week_start: string;
  created_at?: string | null;
}

/** "as of Monday" — when the narrative was written, so a stale readout reads as
 *  a dated snapshot rather than a contradiction of the live badge. */
function insightAsOf(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { weekday: 'long' });
}

// ─── Calorie ring — gradient + mount animation ───────────────────────────────

const RING_SIZE   = 148;
const RING_R      = 62;
const RING_STROKE = 13;
const RING_CIRCUM = 2 * Math.PI * RING_R; // ≈ 389.6
const GRADIENT_ID = 'calRingGrad';

// cb-out easing as a REANIMATED worklet easing. Using RN's Easing inside a
// Reanimated withTiming would capture a non-worklet fn (release-crash class #1),
// so the ring's Reanimated moments (glow ramp, number pulse) use this one.
const CB_OUT_RE = REasing.bezier(0.2, 0.7, 0.2, 1);

// react-native-svg circle doesn't directly accept Animated values via
// Animated.createAnimatedComponent in all RN versions, so we animate a wrapper
// View's scale as a glow and drive the dashoffset via a JS-animated value
// interpolated as a string prop. We pass it as `strokeDashoffset` directly.

const AnimatedCircleWrapper = Animated.createAnimatedComponent(
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('react-native-svg').Circle,
);

function CalorieRing({ eaten, target }: { eaten: number; target: number }) {
  const ratio  = target > 0 ? Math.min(eaten / target, 1) : 0;
  const targetOffset = RING_CIRCUM * (1 - ratio);
  const diff = target - eaten;
  const over = diff < 0;

  const [animOffset] = useState(() => new Animated.Value(RING_CIRCUM));   // one instance, created once
  const firstSweep = useRef(true);
  const [reduceMotion, setReduceMotion] = useState(false);

  // Count the centre "kcal left/over" number when it changes (e.g. after a log).
  const displayDiff = useCountUp(diff, 350);

  // v2 §17 — warm glow + number pulse, both on Reanimated useAnimatedStyle
  // (transform/opacity only). The legacy Animated stroke above is untouched.
  const pulse = useSharedValue(1); // number scale, one soft pulse on change
  const glow = useSharedValue(0); // amber halo opacity, ramps near/over target
  const firstPulse = useRef(true);
  const roundedDiff = Math.round(diff);

  // Warm glow: an amber halo behind the ring that ramps in as intake approaches
  // and passes the target — amber is the strongest tone, never red, and the ring
  // itself stays sage / the number stays neutral over target (anti-guilt). Below
  // 80% there is no amber; the base sage glow (rs.glow) always shows. Opacity is a
  // fade, so it ramps in reduced-motion too (no gating).
  useEffect(() => {
    const pctRaw = target > 0 ? eaten / target : 0;
    const amber =
      pctRaw <= 0.8 ? 0 : pctRaw >= 1 ? 0.35 : ((pctRaw - 0.8) / 0.2) * 0.35;
    glow.value = withTiming(amber, { duration: 420, easing: CB_OUT_RE });
  }, [eaten, target, glow]);

  // Number pulse: one soft scale bump when the kcal figure changes (after a log).
  // Skips the first mount and reduced-motion (transform-only moment).
  useEffect(() => {
    if (firstPulse.current) {
      firstPulse.current = false;
      return;
    }
    if (reduceMotion) return;
    pulse.value = withSequence(
      withTiming(1.08, { duration: 180, easing: CB_OUT_RE }),
      withTiming(1, { duration: 240, easing: CB_OUT_RE }),
    );
  }, [roundedDiff, reduceMotion, pulse]);

  const glowStyle = useAnimatedStyle(() => ({ opacity: glow.value }));
  const numStyle = useAnimatedStyle(() => ({ transform: [{ scale: pulse.value }] }));

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled()
      .then(setReduceMotion)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (reduceMotion) {
      animOffset.setValue(targetOffset);
      return;
    }
    if (firstSweep.current) {
      // First mount: full sweep from empty for the signature reveal.
      firstSweep.current = false;
      animOffset.setValue(RING_CIRCUM);
      Animated.timing(animOffset, {
        toValue: targetOffset,
        duration: 800, // cbOut reveal (retuned from 1100ms per Calibreta motion spec)
        easing: Easing.bezier(0.2, 0.7, 0.2, 1),
        useNativeDriver: false,
      }).start();
    } else {
      // Data refresh after a log: spring to the new value so the ring "finds
      // level" — a slight overshoot + single wobble (fluid layer). Reduced motion
      // is already handled by the early return above.
      Animated.spring(animOffset, {
        toValue: targetOffset,
        damping: 12,
        stiffness: 150, // v2 §17 "find level" overshoot + single wobble
        mass: 1,
        useNativeDriver: false,
      }).start();
    }
  }, [targetOffset, reduceMotion, animOffset]);

  return (
    <View style={rs.wrap}>
      {/* Soft green glow behind the ring (always present) */}
      <View style={rs.glow} />
      {/* Warm amber halo — ramps in near/over target (opacity, never red) */}
      <Reanimated.View pointerEvents="none" style={[rs.glowAmber, glowStyle]} />
      <Svg width={RING_SIZE} height={RING_SIZE} viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}>
        <Defs>
          <SvgLinearGradient id={GRADIENT_ID} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={RingGradient.from} />
            <Stop offset="0.55" stopColor={RingGradient.mid} />
            <Stop offset="1" stopColor={RingGradient.to} />
          </SvgLinearGradient>
        </Defs>
        {/* Track */}
        <AnimatedCircleWrapper
          cx={RING_SIZE / 2}
          cy={RING_SIZE / 2}
          r={RING_R}
          fill="none"
          stroke="rgba(74,58,34,0.06)"
          strokeWidth={RING_STROKE}
        />
        {/* Animated progress */}
        <AnimatedCircleWrapper
          cx={RING_SIZE / 2}
          cy={RING_SIZE / 2}
          r={RING_R}
          fill="none"
          stroke={`url(#${GRADIENT_ID})`}
          strokeWidth={RING_STROKE}
          strokeLinecap="round"
          strokeDasharray={RING_CIRCUM}
          strokeDashoffset={animOffset}
          transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
        />
      </Svg>
      <View style={rs.center}>
        <Reanimated.Text style={[rs.num, numStyle]}>
          {Math.abs(Math.round(displayDiff)).toLocaleString()}
        </Reanimated.Text>
        <Text style={rs.label}>{over ? 'kcal over' : 'kcal left'}</Text>
      </View>
    </View>
  );
}

const rs = StyleSheet.create({
  wrap: {
    width: RING_SIZE,
    height: RING_SIZE,
    alignSelf: 'center',
    position: 'relative',
  },
  glow: {
    position: 'absolute',
    top: 10,
    bottom: 10,
    left: 10,
    right: 10,
    borderRadius: RING_SIZE / 2,
    backgroundColor: 'rgba(76,124,99,0.08)',
  },
  glowAmber: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
    right: 4,
    borderRadius: RING_SIZE / 2,
    backgroundColor: C.amber,
  },
  center: {
    position: 'absolute',
    top: 0, bottom: 0, left: 0, right: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  num: {
    fontFamily: Fonts?.display ?? 'system',
    fontSize: 38,
    fontWeight: '700',
    color: C.ink,
    lineHeight: 40,
    letterSpacing: -1,
    fontVariant: ['tabular-nums'],
  },
  label: {
    fontFamily: Fonts?.body ?? 'system',
    fontSize: 11,
    color: C.inkSoft,
    marginTop: 5,
    fontWeight: '500',
  },
});

// ─── Verdict dot ─────────────────────────────────────────────────────────────

const VERDICT_COLORS: Record<string, string> = {
  good: C.green,
  ok:   C.amber,
  avoid:C.red,
};

function VerdictDot({ verdict }: { verdict: string | null }) {
  const color = verdict ? (VERDICT_COLORS[verdict] ?? C.inkFaint) : C.inkFaint;
  return <View style={[dot.circle, { backgroundColor: color }]} />;
}

const dot = StyleSheet.create({
  circle: { width: 9, height: 9, borderRadius: 5, flexShrink: 0 },
});

// ─── Week balance strip (dark card) ──────────────────────────────────────────

const MON_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

function dayLabel(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return MON_LABELS[(new Date(y, m - 1, d).getDay() + 6) % 7];
}

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function WeekStrip({ days, target }: { days: DayTotal[]; target: number }) {
  const today     = todayStr();
  const logged    = days.filter((d) => d.items > 0).length;
  const metaText  = days.length === 0 ? '' : `${logged} of 7 logged`;

  return (
    <View style={wk.card}>
      <View style={wk.header}>
        <Text style={wk.title}>This week</Text>
        {metaText ? <Text style={wk.meta}>{metaText}</Text> : null}
      </View>
      <View style={wk.dots}>
        {days.map((day) => {
          const isToday  = day.log_date === today;
          const hasData  = day.items > 0;
          const ratio    = target > 0 && hasData ? day.kcal / target : 0;
          const dotColor = !hasData
            ? 'rgba(74,58,34,0.1)'
            : ratio <= 1.1
              ? C.green
              : ratio <= 1.25
                ? C.amber
                : C.red;
          // Past days open a read-only detail view; today's dot behaves as before
          // (the live diary already lives on Home), so it stays inert.
          const Cell = isToday ? View : Pressable;
          return (
            <Cell
              key={day.log_date}
              style={wk.day}
              {...(isToday
                ? {}
                : {
                    onPress: () => router.push(`/day?date=${day.log_date}` as never),
                    accessibilityRole: 'button' as const,
                    accessibilityLabel: `View ${dayLabel(day.log_date)}`,
                    hitSlop: 8,
                  })}
            >
              <Text style={[wk.dayLabel, isToday && wk.dayLabelToday]}>
                {dayLabel(day.log_date)}
              </Text>
              <View style={[wk.dot, { backgroundColor: dotColor }, isToday && wk.dotToday]} />
            </Cell>
          );
        })}
      </View>
    </View>
  );
}

const wk = StyleSheet.create({
  card: {
    // White v3 card
    backgroundColor: C.card,
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: C.cardBorder,
    paddingHorizontal: 19,
    paddingTop: 18,
    paddingBottom: 16,
    ...Shadow.md,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15 },
  title:  { fontFamily: Fonts?.displaySemi ?? 'system', fontSize: 15, color: C.ink },
  meta:   { fontFamily: Fonts?.body ?? 'system', fontSize: 12, color: C.inkSoft },
  dots:   { flexDirection: 'row', justifyContent: 'space-between' },
  day:    { alignItems: 'center', gap: 8 },
  dayLabel:      { fontFamily: Fonts?.body ?? 'system', fontSize: 10.5, color: C.inkSoft },
  dayLabelToday: { color: C.ink, fontWeight: '600' },
  dot: { width: 23, height: 23, borderRadius: 12 },
  dotToday: { borderWidth: 2, borderColor: C.accent },
});

// ─── Week AI insight card ─────────────────────────────────────────────────────

function WeekInsightCard({
  data,
  loading,
  onRefresh,
}: {
  data: WeekInsight | null;
  loading: boolean;
  onRefresh: () => void;
}) {
  if (!loading && !data) return null;

  if (loading && !data) {
    return (
      <View style={wi.card}>
        <SkeletonPulse style={wi.skGroup}>
          <View style={wi.skRow}>
            <View style={wi.skChip} />
            <View style={wi.skBadge} />
          </View>
          <View style={[wi.skLine, { width: '95%' }]} />
          <View style={[wi.skLine, { width: '80%' }]} />
          <View style={[wi.skLine, { width: '65%' }]} />
          <View style={[wi.skLine, { width: '50%', marginTop: 8 }]} />
          <View style={[wi.skLine, { width: '85%' }]} />
        </SkeletonPulse>
      </View>
    );
  }

  if (!data) return null;

  return (
    <GlassCard
      contentStyle={wi.card}
      colors={Gradients.coach}
      borderColor="rgba(76,124,99,0.16)"
    >
      <View style={wi.header}>
        <AnimatedPressable
          style={wi.headerLeft}
          onPress={() => router.push('/insights' as never)}
          accessibilityRole="button"
          accessibilityLabel="See your nutrition trends"
        >
          <View style={wi.aiIcon}>
            <CIcon name="insights" color="#fff" size={16} />
          </View>
          <Text style={wi.title}>Your week</Text>
          <View style={wi.badge}>
            <Text style={wi.badgeText}>{data.days_logged} of 7 logged</Text>
          </View>
        </AnimatedPressable>
        <AnimatedPressable onPress={onRefresh} hitSlop={12} style={wi.refreshBtn} disabled={loading} accessibilityRole="button" accessibilityLabel="Refresh your weekly readout">
          <Icon name="refresh" color={C.inkFaint} size={16} strokeWidth={2} />
        </AnimatedPressable>
      </View>

      <Text style={wi.readout}>{data.readout}</Text>
      {/* The narrative is a snapshot; the badge above is live. Dating it is what
          stops the two from reading as a contradiction. */}
      {data.stale && insightAsOf(data.created_at) ? (
        <Text style={wi.asOf}>
          Written as of {insightAsOf(data.created_at)} · pull to refresh for an updated readout
        </Text>
      ) : null}

      <View style={wi.section}>
        <Text style={wi.sectionLabel}>One change to try</Text>
        <Text style={wi.sectionBody}>{data.one_change}</Text>
      </View>

      <View style={wi.section}>
        <Text style={wi.sectionLabel}>Tomorrow</Text>
        <Text style={wi.sectionBody}>{data.tomorrow_plan}</Text>
        <AnimatedPressable onPress={() => router.push('/plan' as never)} hitSlop={8} style={wi.planLink}>
          <Text style={wi.planLinkText}>See full plan →</Text>
        </AnimatedPressable>
      </View>
    </GlassCard>
  );
}

const wi = StyleSheet.create({
  card: {
    padding: 18,
    gap: 10,
  },
  header:     { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  asOf: {
    fontFamily: Fonts?.body ?? 'system',
    fontSize: 11.5,
    lineHeight: 15,
    color: C.inkSoft,
    marginTop: -4,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 9, flexShrink: 1 },
  aiIcon: {
    width: 30, height: 30, borderRadius: 10, backgroundColor: C.accent,
    alignItems: 'center', justifyContent: 'center',
  },
  title: {
    fontFamily: Fonts?.displaySemi ?? 'system',
    fontSize: 15,
    color: C.inkStrong,
  },
  badge: {
    backgroundColor: C.greenSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 20,
  },
  badgeText: {
    fontFamily: Fonts?.bodySemi ?? 'system',
    fontSize: 11,
    fontWeight: '600',
    color: C.greenInk,
  },
  refreshBtn:  { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  readout: {
    fontFamily: Fonts?.body ?? 'system',
    fontSize: 14.5,
    color: C.inkSoft,
    lineHeight: 22,
  },
  section:      { gap: 3, marginTop: 2 },
  sectionLabel: {
    fontFamily: Fonts?.bodySemi ?? 'system',
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    color: C.inkSoft,
  },
  sectionBody: {
    fontFamily: Fonts?.body ?? 'system',
    fontSize: 14,
    color: C.ink,
    lineHeight: 21,
  },
  // plan link
  planLink:     { marginTop: 5, alignSelf: 'flex-start' },
  planLinkText: {
    fontFamily: Fonts?.bodySemi ?? 'system',
    fontSize: 13,
    fontWeight: '600',
    color: C.green,
  },
  // skeleton
  skGroup: { gap: 10 },
  skRow:  { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  skChip: { height: 14, width: 90, borderRadius: 7, backgroundColor: C.line },
  skBadge:{ height: 14, width: 70, borderRadius: 7, backgroundColor: C.line },
  skLine: { height: 12, borderRadius: 6, backgroundColor: C.line },
});

// ─── Water card ──────────────────────────────────────────────────────────────

const BOTTLE_INNER_H = 70;

// Bubble fade curve (0→1→0). MUST be a worklet: it is called inside the
// bubble useAnimatedStyle worklets on the UI thread. A plain JS helper is
// captured as a non-callable reference in release builds → "Object is not a
// function" crash at launch (dev builds often mask it).
function bubbleFade(b: number): number {
  'worklet';
  return b <= 0 || b >= 1 ? 0 : b < 0.5 ? b * 2 : (1 - b) * 2;
}

// The centerpiece bottle: fills with a cyan gradient to `pct`, with a gentle
// looping wave shimmer on the surface.
function WaterBottle({ pct }: { pct: number }) {
  const clampedPct = Math.max(0, Math.min(1, pct));
  const fill = useSharedValue(clampedPct);
  const wave = useSharedValue(0);
  const ripple = useSharedValue(0);   // one-shot on a glass being added
  const bubble = useSharedValue(0);
  const prevPct = useRef(clampedPct);
  const reduced = useReducedMotion();

  useEffect(() => {
    fill.value = withTiming(clampedPct, { duration: 900, easing: REasing.out(REasing.cubic) });
    // WATER log-success: fire the ripple + bubbles only when the level rises
    // (a glass was added), never on first mount or a same-value refocus.
    if (!reduced && clampedPct > prevPct.current + 0.001) {
      ripple.value = 0;
      ripple.value = withTiming(1, { duration: 650, easing: REasing.out(REasing.cubic) });
      bubble.value = 0;
      bubble.value = withTiming(1, { duration: 900, easing: REasing.out(REasing.cubic) });
    }
    prevPct.current = clampedPct;
  }, [clampedPct, fill, ripple, bubble, reduced]);
  useEffect(() => {
    wave.value = withRepeat(withTiming(1, { duration: 2200, easing: REasing.linear }), -1, false);
  }, [wave]);

  const fillStyle = useAnimatedStyle(() => ({ height: fill.value * BOTTLE_INNER_H }));
  const waveStyle = useAnimatedStyle(() => ({ transform: [{ translateX: -30 * wave.value }] }));
  // ripple: scale 0.4 → 1.7, opacity 0.6 → 0
  const rippleStyle = useAnimatedStyle(() => ({
    opacity: 0.6 * (1 - ripple.value),
    transform: [{ scale: 0.4 + ripple.value * 1.3 }],
  }));
  // two bubbles rise (translateY → −44) and fade in-then-out (bubbleFade is a
  // module-level worklet so it is callable from these UI-thread worklets)
  const bubbleAStyle = useAnimatedStyle(() => ({
    opacity: bubbleFade(bubble.value) * 0.7,
    transform: [{ translateY: -44 * bubble.value }],
  }));
  const bubbleBStyle = useAnimatedStyle(() => {
    const b = Math.max(0, (bubble.value - 0.18) / 0.82);
    return { opacity: bubbleFade(b) * 0.55, transform: [{ translateY: -38 * b }] };
  });

  return (
    <View style={wa.bottle}>
      <Reanimated.View style={[wa.bottleFill, fillStyle]}>
        <LinearGradient colors={Gradients.water} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={StyleSheet.absoluteFill} />
        <Reanimated.View style={[wa.wave, waveStyle]}>
          <LinearGradient
            colors={['rgba(191,234,243,0)', 'rgba(191,234,243,0.65)', 'rgba(191,234,243,0)']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={StyleSheet.absoluteFill}
          />
        </Reanimated.View>
      </Reanimated.View>
      <Reanimated.View pointerEvents="none" style={[wa.ripple, rippleStyle]} />
      <Reanimated.View pointerEvents="none" style={[wa.bubbleA, bubbleAStyle]} />
      <Reanimated.View pointerEvents="none" style={[wa.bubbleB, bubbleBStyle]} />
    </View>
  );
}

function WaterCard({ glasses, goal, glassMl, onAdd, onUndo, onEdit, adding }: {
  glasses: number; goal: number; glassMl: number; onAdd: () => void; onUndo: () => void; onEdit: () => void; adding: boolean;
}) {
  const shownGlasses = Math.round(useCountUp(glasses, 350));
  const pct = goal > 0 ? glasses / goal : 0;
  const dropScale = useSharedValue(1);
  const dropStyle = useAnimatedStyle(() => ({ transform: [{ scale: dropScale.value }] }));

  function handlePress() {
    if (adding) return;
    // .set(), not `.value =`: same assignment via Reanimated's setter (compiler-safe).
    dropScale.set(withSequence(
      withTiming(1.18, { duration: 110, easing: REasing.out(REasing.quad) }),
      withTiming(1, { duration: 130, easing: REasing.out(REasing.quad) }),
    ));
    onAdd();
  }

  return (
    <GlassCard
      contentStyle={wa.card}
      colors={['#F2F7FA', '#FFFFFF']}
      borderColor="rgba(92,134,166,0.18)"
    >
      {/* Tap the card (or ✎) for the goal and glass size. */}
      <Pressable onPress={onEdit} style={wa.left} accessibilityRole="button"
        accessibilityLabel={`Hydration, ${glasses} of ${goal} glasses. Change the goal or glass size`}>
        <WaterBottle pct={pct} />
        <View>
          <View style={wa.eyebrowRow}>
            <Text style={wa.eyebrow}>Hydration</Text>
            <Icon name="pencil" color={C.waterBlueInk} size={12} strokeWidth={2} />
          </View>
          <Text style={wa.count}>
            <Text style={wa.countBold}>{shownGlasses}</Text>
            <Text style={wa.countSub}>{` / ${goal} glasses`}</Text>
          </Text>
        </View>
      </Pressable>
      {/* Tap: one glass of the chosen size. Hold: undo the last one. */}
      <AnimatedPressable onPress={handlePress} onLongPress={onUndo} delayLongPress={450} disabled={adding} pressedScale={0.92}
        style={wa.addBtnWrap} accessibilityRole="button" accessibilityLabel={`Add a ${glassMl} ml glass`}
        accessibilityHint="Hold to undo the last glass">
        <LinearGradient colors={Gradients.water} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={wa.addBtn}>
          <Reanimated.View style={dropStyle}>
            <Text style={wa.addPlus}>+</Text>
          </Reanimated.View>
          <Text style={wa.addSub}>{adding ? '…' : `${glassMl}ml`}</Text>
        </LinearGradient>
      </AnimatedPressable>
    </GlassCard>
  );
}

const wa = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 18 },
  left: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  eyebrow: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 11, fontWeight: '600', letterSpacing: 1.2, textTransform: 'uppercase', color: C.waterBlueInk },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  count: { marginTop: 4 },
  countBold: { fontFamily: Fonts?.displaySemi ?? 'system', fontSize: 23, fontWeight: '600', color: C.inkStrong, letterSpacing: -0.5, fontVariant: ['tabular-nums'] },
  countSub: { fontFamily: Fonts?.body ?? 'system', fontSize: 13, color: C.inkSoft },
  bottle: {
    width: 46, height: 74,
    borderTopLeftRadius: 16, borderTopRightRadius: 16, borderBottomLeftRadius: 13, borderBottomRightRadius: 13,
    borderWidth: 1.5, borderColor: 'rgba(92,134,166,0.22)',
    backgroundColor: '#EDF2F5', overflow: 'hidden', justifyContent: 'flex-end',
  },
  bottleFill: { position: 'absolute', left: 0, right: 0, bottom: 0, overflow: 'hidden' },
  wave: { position: 'absolute', top: -3, left: 0, width: '220%', height: 8 },
  ripple: {
    position: 'absolute', alignSelf: 'center', bottom: 22,
    width: 22, height: 22, borderRadius: 11,
    borderWidth: 2, borderColor: 'rgba(191,234,243,0.9)',
  },
  bubbleA: { position: 'absolute', left: 14, bottom: 16, width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.85)' },
  bubbleB: { position: 'absolute', right: 13, bottom: 12, width: 4.5, height: 4.5, borderRadius: 2.25, backgroundColor: 'rgba(255,255,255,0.75)' },
  addBtnWrap: { borderRadius: 20, ...Shadow.md },
  addBtn: {
    width: 60, height: 60, borderRadius: 20, borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)',
    alignItems: 'center', justifyContent: 'center',
  },
  addPlus: { fontFamily: Fonts?.displaySemi ?? 'system', fontSize: 22, color: '#fff', lineHeight: 24 },
  addSub: { fontFamily: Fonts?.body ?? 'system', fontSize: 10, color: 'rgba(255,255,255,0.9)', marginTop: 1 },
});

// ─── Today list ──────────────────────────────────────────────────────────────

function formatQtyUnit(quantity: number | null | undefined, unit: string | null | undefined): string | null {
  if (quantity == null || unit == null) return null;
  if (unit === 'piece') return `${quantity} piece${quantity !== 1 ? 's' : ''}`;
  return `${quantity} ${unit}`;
}

const MEAL_TINT: Record<string, { bg: string; border: string; fg: string }> = {
  breakfast: { bg: '#F4EDE0', border: 'rgba(185,132,56,0.22)', fg: '#B98438' },
  lunch:     { bg: '#E9ECE6', border: 'rgba(76,124,99,0.22)',  fg: '#4C7C63' },
  snack:     { bg: '#E9EFF3', border: 'rgba(92,134,166,0.22)', fg: '#5C86A6' },
  dinner:    { bg: '#ECEAF2', border: 'rgba(107,94,140,0.22)', fg: '#6B5E8C' },
};

// Per-item macro line: "12g protein · 40g carbs · 7g fat".
//
// B1: this used to read "P12 · C40 · F7", which a real user could not decode —
// and it was the ONLY place in the app that abbreviated. Every other macro
// surface (day, plan, quick-add, the photo sheet) already spells out
// protein/carbs/fat, so the fix is to make the diary card match its siblings
// rather than invent a third vocabulary or bolt on an explanatory hint.
//
// Rounds to whole numbers, omits any macro that's null, and hides the line
// entirely when there's no macro data at all, so scanned rows stay clean.
function itemMacroLine(item: TodayEntry): string | null {
  const p = item.protein_g == null ? null : Math.round(Number(item.protein_g));
  const c = item.carbs_g   == null ? null : Math.round(Number(item.carbs_g));
  const f = item.fat_g     == null ? null : Math.round(Number(item.fat_g));
  if ((p ?? 0) === 0 && (c ?? 0) === 0 && (f ?? 0) === 0) return null;
  const parts: string[] = [];
  if (p != null) parts.push(`${p}g protein`);
  if (c != null) parts.push(`${c}g carbs`);
  if (f != null) parts.push(`${f}g fat`);
  return parts.length ? parts.join(' · ') : null;
}

function TodayItem({ item, onEdit, onDelete, highlight = false }: { item: TodayEntry; onEdit: () => void; onDelete: () => void; highlight?: boolean }) {
  const mealType    = (item.meal_type as string) ?? 'snack';
  const mealLabel   = mealType.charAt(0).toUpperCase() + mealType.slice(1);
  const sourceLabel = item.source === 'scan' ? 'Scanned' : item.source === 'quick_add' ? 'Quick add' : '';
  const qtyUnit     = formatQtyUnit(item.quantity, item.unit);
  const metaText    = qtyUnit ? `${mealLabel} · ${qtyUnit}` : mealLabel;
  const macroText   = itemMacroLine(item);
  const tint        = MEAL_TINT[mealType] ?? MEAL_TINT.snack;
  // Estimate provenance carries into the diary: a "≈" on the number + a muted tag.
  // Null / verified rows render unchanged — absence of the marker IS the verified state.
  const isEstimate  = item.provenance === 'ai_estimate' || item.provenance === 'analog_estimate';

  // FOOD log-success: a newly-logged diary row glides in from above with a slight
  // scale (cbOut, 500ms). Driven per-mount via useAnimatedStyle rather than the
  // `entering` prop — `entering` is release-fragile on this stack (Reanimated 4 +
  // Fabric), while useAnimatedStyle ships reliably. The ring arc growing to the
  // new total is handled by CalorieRing's 450ms data-refresh sweep.
  const reducedMotionItem = useReducedMotion();
  const enterV = useSharedValue(reducedMotionItem ? 1 : 0);
  useEffect(() => {
    if (reducedMotionItem) { enterV.value = 1; return; }
    enterV.value = withTiming(1, { duration: 500, easing: REasing.bezier(0.2, 0.7, 0.2, 1) });
  }, [enterV, reducedMotionItem]);
  const enterStyle = useAnimatedStyle(() => ({
    opacity: enterV.value,
    transform: [{ translateY: -18 * (1 - enterV.value) }, { scale: 0.96 + 0.04 * enterV.value }],
  }));

  // Return-from-log reveal: a one-shot soft sage wash (0.18 → 0 over 1.2 s) when
  // Home scrolls this just-logged row into view. Opacity only, so it still
  // shows under reduced motion (the scroll is what jumps there, not the wash).
  const wash = useSharedValue(0);
  useEffect(() => {
    if (!highlight) return;
    wash.value = 0.18;
    wash.value = withTiming(0, { duration: 1200, easing: REasing.out(REasing.quad) });
  }, [highlight, wash]);
  const washStyle = useAnimatedStyle(() => ({ opacity: wash.value }));

  return (
    <Reanimated.View style={[ti.card, enterStyle]}>
      <Reanimated.View pointerEvents="none" style={[ti.wash, washStyle]} />
      <Pressable style={ti.rowMain} onPress={onEdit} accessibilityLabel={`Edit ${item.name}`}>
        <View style={[ti.tile, { backgroundColor: tint.bg, borderColor: tint.border }]}>
          <Text style={[ti.tileLetter, { color: tint.fg }]}>{mealLabel.charAt(0)}</Text>
        </View>
        <View style={ti.info}>
          <View style={ti.topRow}>
            <Text style={ti.name} numberOfLines={1}>
              {item.name}
              {sourceLabel ? <Text style={ti.tag}>{'  ·  '}{sourceLabel}</Text> : null}
            </Text>
            <Text style={ti.kcal}>
              {isEstimate ? '≈' : ''}{item.kcal}<Text style={ti.kcalUnit}> kcal</Text>
            </Text>
          </View>
          <View style={ti.metaRow}>
            <VerdictDot verdict={item.verdict ?? null} />
            <Text style={ti.meta} numberOfLines={1}>{metaText}</Text>
            {isEstimate ? <Text style={ti.estTag}>estimate</Text> : null}
          </View>
          {/* B1: spelled-out labels are longer, so allow a shrink-to-fit rather
              than truncating "…7g f" on a 5.5" screen. */}
          {macroText ? (
            <Text style={ti.macro} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
              {macroText}
            </Text>
          ) : null}
        </View>
      </Pressable>
      <Pressable onPress={onDelete} hitSlop={10} style={ti.delBtn}>
        <Text style={ti.delBtnText}>×</Text>
      </Pressable>
    </Reanimated.View>
  );
}

const ti = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 20,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.cardBorder,
    paddingRight: 6,
    marginBottom: 11,
    ...Shadow.sm,
  },
  wash:      { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderRadius: 20, backgroundColor: C.green },
  rowMain:   { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 13, padding: 11 },
  tile:      { width: 52, height: 52, borderRadius: 15, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  tileLetter:{ fontFamily: Fonts?.display ?? 'system', fontSize: 22, fontWeight: '600' },
  info:      { flex: 1, gap: 5 },
  topRow:    { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  name:      { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, color: C.inkStrong, fontWeight: '600', flex: 1 },
  tag:       { fontFamily: Fonts?.body ?? 'system', fontSize: 12, color: C.inkSoft, fontWeight: '400' },
  metaRow:   { flexDirection: 'row', alignItems: 'center', gap: 7 },
  meta:      { fontFamily: Fonts?.body ?? 'system', fontSize: 12, color: C.inkSoft, flex: 1 },
  estTag:    { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 10, fontWeight: '600', color: C.amberInk, backgroundColor: C.amberSoft, paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999, overflow: 'hidden' },
  macro:     { fontFamily: Fonts?.body ?? 'system', fontSize: 11.5, color: C.inkSoft, fontVariant: ['tabular-nums'], letterSpacing: 0.1 },
  kcal:      { fontFamily: Fonts?.displaySemi ?? 'system', fontSize: 15, fontWeight: '600', color: C.inkStrong, fontVariant: ['tabular-nums'], flexShrink: 0 },
  kcalUnit:  { fontFamily: Fonts?.body ?? 'system', fontSize: 10.5, fontWeight: '400', color: C.inkSoft },
  delBtn:    { paddingHorizontal: 6, paddingVertical: 16, alignItems: 'center', justifyContent: 'center' },
  delBtnText:{ fontSize: 20, lineHeight: 24, color: C.inkSoft },
});

// ─── Edit-a-logged-entry sheet ───────────────────────────────────────────────

const round1 = (n: number) => Math.round(n * 10) / 10;

function EditLogBody({ entry, onClose, onSaved }: {
  entry: TodayEntry; onClose: () => void; onSaved: () => void;
}) {
  const hasQty  = entry.quantity != null && entry.unit != null;
  const isPiece = entry.unit === 'piece';
  const oldQty  = Number(entry.quantity) || 0;
  const oldKcal = Number(entry.kcal) || 0;
  const step    = isPiece ? 1  : 10;
  const minA    = isPiece ? 1  : 10;
  const maxA    = isPiece ? 20 : 2000;
  const unitLabel = isPiece ? (oldQty === 1 ? 'piece' : 'pieces') : String(entry.unit ?? '');

  const clampQty = (n: number) =>
    isPiece ? Math.max(1, Math.min(20, Math.round(n * 2) / 2)) : Math.max(1, Math.min(2000, Math.round(n)));

  const [qty, setQty]           = useState(hasQty ? oldQty : 0);
  const [qtyDraft, setQtyDraft] = useState(hasQty ? String(oldQty) : '');
  const [kcalDraft, setKcalDraft] = useState(String(oldKcal));
  const [saving, setSaving]     = useState(false);

  function applyQty(next: number) {
    const c = clampQty(next);
    setQty(c);
    setQtyDraft(String(c));
    if (hasQty && oldQty > 0) setKcalDraft(String(Math.round(oldKcal * (c / oldQty))));
  }
  function commitQty() {
    const parsed = isPiece ? parseFloat(qtyDraft) : parseInt(qtyDraft, 10);
    if (Number.isNaN(parsed)) { setQtyDraft(String(qty)); return; }
    applyQty(parsed);
  }

  async function handleSave() {
    if (saving) return;
    setSaving(true);
    const newKcal = Math.max(0, parseInt(kcalDraft, 10) || 0);
    const fields: {
      quantity?: number; kcal: number; protein_g?: number; carbs_g?: number; fat_g?: number;
    } = { kcal: newKcal };

    if (hasQty && oldQty > 0) {
      const ratio = qty / oldQty;
      fields.quantity  = qty;
      fields.protein_g = round1((Number(entry.protein_g) || 0) * ratio);
      fields.carbs_g   = round1((Number(entry.carbs_g)   || 0) * ratio);
      fields.fat_g     = round1((Number(entry.fat_g)     || 0) * ratio);
    } else {
      const ratio = oldKcal > 0 ? newKcal / oldKcal : 1;
      fields.protein_g = round1((Number(entry.protein_g) || 0) * ratio);
      fields.carbs_g   = round1((Number(entry.carbs_g)   || 0) * ratio);
      fields.fat_g     = round1((Number(entry.fat_g)     || 0) * ratio);
    }

    try {
      await updateFoodLog(entry.id, fields);
      onSaved();
    } catch {
      setSaving(false);
      Alert.alert('Could not save changes. Please try again.');
    }
  }

  return (
    <Pressable style={es.overlay} onPress={onClose}>
      <Pressable style={es.sheet} onPress={() => undefined}>
        <View style={es.handle} />
        <View style={es.headerRow}>
          <Text style={es.title} numberOfLines={1}>{entry.name}</Text>
          <Pressable onPress={onClose} hitSlop={12} style={es.closeBtn}>
            <Text style={es.closeTxt}>×</Text>
          </Pressable>
        </View>

        {hasQty ? (
          <View style={es.fieldRow}>
            <Text style={es.fieldLabel}>Amount</Text>
            <View style={es.amtGroup}>
              <Pressable
                style={[es.stepBtn, qty <= minA && es.stepDim]}
                onPress={() => applyQty(qty - step)}
                disabled={qty <= minA}
                hitSlop={8}
              >
                <Text style={[es.stepTxt, qty <= minA && es.stepTxtDim]}>−</Text>
              </Pressable>
              <TextInput
                style={es.numInput}
                value={qtyDraft}
                onChangeText={(t) => setQtyDraft(isPiece ? t.replace(/[^0-9.]/g, '') : t.replace(/[^0-9]/g, ''))}
                onBlur={commitQty}
                onSubmitEditing={commitQty}
                keyboardType={isPiece ? 'decimal-pad' : 'number-pad'}
                returnKeyType="done"
                maxLength={6}
                selectTextOnFocus
              />
              <Pressable
                style={[es.stepBtn, qty >= maxA && es.stepDim]}
                onPress={() => applyQty(qty + step)}
                disabled={qty >= maxA}
                hitSlop={8}
              >
                <Text style={[es.stepTxt, qty >= maxA && es.stepTxtDim]}>+</Text>
              </Pressable>
              <Text style={es.unit}>{unitLabel}</Text>
            </View>
          </View>
        ) : null}

        <View style={es.fieldRow}>
          <Text style={es.fieldLabel}>Calories</Text>
          <View style={es.kcalGroup}>
            <TextInput
              style={es.numInput}
              value={kcalDraft}
              onChangeText={(t) => setKcalDraft(t.replace(/[^0-9]/g, ''))}
              keyboardType="number-pad"
              returnKeyType="done"
              maxLength={5}
              selectTextOnFocus
            />
            <Text style={es.unit}>kcal</Text>
          </View>
        </View>

        <Text style={es.hint}>
          {hasQty ? 'Calories & macros scale with the amount.' : 'Macros scale with the calories.'}
        </Text>

        <Pressable style={[es.saveBtn, saving && es.saveDim]} onPress={handleSave} disabled={saving}>
          {saving ? <ActivityIndicator color="#fff" /> : <Text style={es.saveTxt}>Save changes</Text>}
        </Pressable>

        <FavoriteToggle entry={entry} />
      </Pressable>
    </Pressable>
  );
}

/** Sprint 3: star / un-star this food from the edit sheet. Stores the row's
 *  current amount and numbers so "log again" repeats exactly this. */
function FavoriteToggle({ entry }: { entry: TodayEntry }) {
  const [fav, setFav] = useState<FavoriteFood | null | undefined>(undefined);  // undefined = loading
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    getFavorites().then((all) => { if (alive) setFav(isFavorite(all, entry.name) ?? null); }).catch(() => { if (alive) setFav(null); });
    return () => { alive = false; };
  }, [entry.name]);
  if (fav === undefined) return null;
  async function toggle() {
    if (busy) return;
    setBusy(true);
    try {
      if (fav) { await removeFavorite(fav.id); setFav(null); }
      else {
        await addFavorite({
          name: entry.name, quantity: entry.quantity == null ? null : Number(entry.quantity), unit: entry.unit,
          kcal: Number(entry.kcal) || 0, protein_g: Number(entry.protein_g) || 0, carbs_g: Number(entry.carbs_g) || 0,
          fat_g: Number(entry.fat_g) || 0, sugar_g: 0, source: (entry.source as LogSource | null) ?? null, provenance: entry.provenance ?? null,
        });
        const all = await getFavorites();
        setFav(isFavorite(all, entry.name) ?? null);
      }
    } catch {
      Alert.alert("Couldn't update favourites — please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Pressable style={es.favRow} onPress={toggle} disabled={busy} accessibilityRole="button"
      accessibilityLabel={fav ? 'Remove from favourites' : 'Add to favourites'}>
      <Icon name="star" color={fav ? C.amber : C.inkFaint} size={16} strokeWidth={2} />
      <Text style={[es.favTxt, fav && es.favTxtOn]}>{fav ? 'In your favourites — tap to remove' : 'Add to favourites for one-tap logging'}</Text>
    </Pressable>
  );
}

const es = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: C.card,
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    paddingHorizontal: 22,
    paddingTop: 12,
    paddingBottom: 32,
  },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: C.line, alignSelf: 'center', marginBottom: 18 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 18 },
  title: { flex: 1, fontFamily: Fonts?.display ?? 'system', fontSize: 20, color: C.ink, letterSpacing: -0.3 },
  closeBtn: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  closeTxt: { fontSize: 22, lineHeight: 26, color: C.inkSoft },

  fieldRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  fieldLabel: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: C.inkSoft },
  amtGroup: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  kcalGroup: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepBtn: { width: 32, height: 32, borderRadius: 16, borderWidth: 1.5, borderColor: C.green, alignItems: 'center', justifyContent: 'center' },
  stepDim: { borderColor: C.line },
  stepTxt: { fontSize: 18, lineHeight: 22, color: C.green, fontWeight: '500' },
  stepTxtDim: { color: C.inkFaint },
  numInput: {
    minWidth: 56,
    textAlign: 'center',
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: Radius.sm,
    paddingVertical: 8,
    paddingHorizontal: 8,
    fontFamily: Fonts?.bodySemi ?? 'system',
    fontSize: 16,
    fontWeight: '600',
    color: C.ink,
    fontVariant: ['tabular-nums'],
  },
  unit: { fontFamily: Fonts?.body ?? 'system', fontSize: 13, color: C.inkSoft },

  hint: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft, marginTop: -4, marginBottom: 18 },
  saveBtn: { backgroundColor: C.green, borderRadius: Radius.md, height: 52, alignItems: 'center', justifyContent: 'center', ...Shadow.md },
  saveDim: { opacity: 0.7 },
  saveTxt: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, fontWeight: '600', color: '#fff' },
  favRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 14 },
  favTxt: { fontFamily: Fonts?.bodyMed ?? 'system', fontSize: 13.5, fontWeight: '500', color: C.inkSoft },
  favTxtOn: { color: C.amberInk },
});

// ─── Helpers ─────────────────────────────────────────────────────────────────

function proteinTarget(weight_kg: number | null, goal: Goal | undefined): number | null {
  if (weight_kg == null) return null;
  const factor =
    goal === 'build_muscle' || goal === 'recomp' ? 2.0 :
    goal === 'lose'         ? 1.8 :
    goal === 'gain'         ? 1.6 :
                              1.4;
  return Math.round((weight_kg * factor) / 5) * 5;
}

function round5(n: number): number {
  return Math.round(n / 5) * 5;
}

function macroTargets(
  weight_kg: number | null,
  goal: Goal | undefined,
  dailyTargetKcal: number | null,
): { protein_g: number; carbs_g: number; fat_g: number } | null {
  if (weight_kg == null || dailyTargetKcal == null) return null;
  const protein_g = proteinTarget(weight_kg, goal);
  if (protein_g == null) return null;
  const fat_g = Math.max(
    round5((0.27 * dailyTargetKcal) / 9),
    round5(0.5 * weight_kg),
  );
  const carbs_g = Math.max(0, round5((dailyTargetKcal - protein_g * 4 - fat_g * 9) / 4));
  return { protein_g, carbs_g, fat_g };
}

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function goalLabel(g?: Profile['goal']): string {
  if (g === 'lose')          return 'Lose slowly';
  if (g === 'gain')          return 'Gain weight';
  if (g === 'build_muscle')  return 'Build muscle';
  if (g === 'recomp')        return 'Recomp';
  return 'Maintain';
}

// ─── Entitlement strip (trial banner / free usage chip / premium badge) ──────

function EntitlementStrip({ ent, onUpgrade }: { ent: Entitlement; onUpgrade: () => void }) {
  if (ent.is_premium && ent.status === 'premium') {
    return (
      <View style={ent$.premiumBadge}>
        <Icon name="spark" color={C.greenInk} size={13} strokeWidth={2} />
        <Text style={ent$.premiumText}>Premium</Text>
      </View>
    );
  }

  if (ent.status === 'trial') {
    const days = trialDaysLeft(ent.trial_ends);
    return (
      <AnimatedPressable style={ent$.trialBanner} onPress={onUpgrade}>
        <Text style={ent$.trialText}>
          ✨ {days} {days === 1 ? 'day' : 'days'} left in your free trial
        </Text>
        <Icon name="arrow" color={C.greenInk} size={15} strokeWidth={2} />
      </AnimatedPressable>
    );
  }

  // free
  const used = Math.min(ent.ai_used_today, ent.ai_limit);
  return (
    <AnimatedPressable style={ent$.freeChip} onPress={onUpgrade}>
      <Text style={ent$.freeText}>
        {used} of {ent.ai_limit} free AI logs used today
      </Text>
      <Text style={ent$.freeCta}>Upgrade</Text>
    </AnimatedPressable>
  );
}

function AccountNudge({ onPress, onDismiss }: { onPress: () => void; onDismiss: () => void }) {
  return (
    <View style={ent$.nudge}>
      <AnimatedPressable style={ent$.nudgeMain} onPress={onPress}>
        <Icon name="spark" color={C.greenInk} size={15} strokeWidth={2} />
        <Text style={ent$.nudgeText} numberOfLines={2}>
          Create an account to keep your progress safe
        </Text>
        <Icon name="arrow" color={C.greenInk} size={15} strokeWidth={2} />
      </AnimatedPressable>
      <Pressable onPress={onDismiss} hitSlop={10} style={ent$.nudgeClose} accessibilityLabel="Dismiss">
        <Text style={ent$.nudgeCloseTxt}>×</Text>
      </Pressable>
    </View>
  );
}

// One-time offer of local reminders after the FIRST successful log. "Yes" asks the
// OS and turns both reminders on; "Not now" means we never ask again by ourselves
// (Settings → Reminders is the only path after). Invitational, no streak talk.
function RemindersNudge({ onEnable, onDismiss }: { onEnable: () => void; onDismiss: () => void }) {
  return (
    <View style={rn$.card}>
      <View style={rn$.row}>
        <Icon name="spark" color={C.greenInk} size={16} strokeWidth={2} />
        <Text style={rn$.text}>Want a gentle nudge to log? You can turn it off any time.</Text>
      </View>
      <View style={rn$.btns}>
        <AnimatedPressable style={rn$.yes} onPress={onEnable} accessibilityRole="button">
          <Text style={rn$.yesText}>Yes</Text>
        </AnimatedPressable>
        <Pressable onPress={onDismiss} hitSlop={8} style={rn$.no} accessibilityRole="button">
          <Text style={rn$.noText}>Not now</Text>
        </Pressable>
      </View>
    </View>
  );
}

const rn$ = StyleSheet.create({
  card: { backgroundColor: C.greenSoft, borderRadius: Radius.lg, padding: 14, gap: 12, borderWidth: 1, borderColor: 'rgba(76,124,99,0.18)' },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  text: { flex: 1, fontFamily: Fonts?.body ?? 'system', fontSize: 14, color: C.greenInk, lineHeight: 20 },
  btns: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  yes: { backgroundColor: C.green, borderRadius: Radius.pill, paddingHorizontal: 18, paddingVertical: 9 },
  yesText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: '#fff' },
  no: { paddingVertical: 9 },
  noText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: C.greenInk },
});

function InsightUpsellCard({ onPress }: { onPress: () => void }) {
  return (
    <AnimatedPressable onPress={onPress}>
      <GlassCard contentStyle={ent$.upsell} colors={Gradients.coach} borderColor="rgba(76,124,99,0.16)">
        <View style={ent$.upsellIcon}>
          <Icon name="spark" color="#fff" size={16} strokeWidth={2} />
        </View>
        <View style={ent$.upsellText}>
          <Text style={ent$.upsellTitle}>Unlock weekly insights</Text>
          <Text style={ent$.upsellSub}>An honest readout of your week — part of Premium.</Text>
        </View>
        <Icon name="arrow" color={C.green} size={17} strokeWidth={2} />
      </GlassCard>
    </AnimatedPressable>
  );
}

const ent$ = StyleSheet.create({
  trialBanner: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    backgroundColor: C.greenSoft, borderWidth: 1, borderColor: 'rgba(76,124,99,0.22)',
    borderRadius: Radius.md, paddingHorizontal: 14, paddingVertical: 10,
  },
  trialText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 13, fontWeight: '600', color: C.greenInk, flexShrink: 1 },
  freeChip: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    backgroundColor: C.card, borderWidth: 1, borderColor: C.cardBorder,
    borderRadius: Radius.md, paddingHorizontal: 14, paddingVertical: 10, ...Shadow.sm,
  },
  freeText: { fontFamily: Fonts?.body ?? 'system', fontSize: 13, color: C.inkSoft, flexShrink: 1 },
  freeCta: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 13, fontWeight: '600', color: C.green },
  premiumBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start',
    backgroundColor: C.greenSoft, borderRadius: Radius.pill, paddingHorizontal: 11, paddingVertical: 5,
  },
  premiumText: {
    fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 11.5, fontWeight: '600',
    letterSpacing: 0.3, color: C.greenInk,
  },
  upsell: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 },
  upsellIcon: {
    width: 34, height: 34, borderRadius: 11, backgroundColor: C.accent,
    alignItems: 'center', justifyContent: 'center',
  },
  upsellText: { flex: 1, gap: 2 },
  upsellTitle: { fontFamily: Fonts?.displaySemi ?? 'system', fontSize: 15, color: C.inkStrong },
  upsellSub: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft, lineHeight: 17 },
  nudge: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: C.greenSoft, borderWidth: 1, borderColor: 'rgba(76,124,99,0.22)',
    borderRadius: Radius.md, paddingLeft: 14, paddingRight: 6,
  },
  nudgeMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 11 },
  nudgeText: { flex: 1, fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 13, fontWeight: '600', color: C.greenInk },
  nudgeClose: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  nudgeCloseTxt: { fontSize: 18, lineHeight: 20, color: C.greenInk, opacity: 0.7 },
});

// ─── Workouts-today row ──────────────────────────────────────────────────────

// "sets/reps or duration" (+ weight/distance when present), from the log fields.
function workoutDetail(w: ExerciseLog): string {
  const parts: string[] = [];
  if (w.sets != null && w.reps != null) parts.push(`${w.sets} × ${w.reps}`);
  else if (w.sets != null) parts.push(`${w.sets} sets`);
  else if (w.reps != null) parts.push(`${w.reps} reps`);
  if (w.weight_kg != null) parts.push(`${w.weight_kg} kg`);
  if (w.duration_min != null) parts.push(`${w.duration_min} min`);
  if (w.distance_km != null) parts.push(`${w.distance_km} km`);
  return parts.join(' · ');
}

function WorkoutItem({ workout }: { workout: ExerciseLog }) {
  const detail = workoutDetail(workout);
  return (
    <View style={wo.card}>
      <View style={wo.tile}>
        <CIcon name="workout" color={C.greenInk} size={20} />
      </View>
      <View style={wo.info}>
        <Text style={wo.name} numberOfLines={1}>{workout.exercise_name}</Text>
        {detail ? <Text style={wo.detail} numberOfLines={1}>{detail}</Text> : null}
      </View>
    </View>
  );
}

const wo = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    borderRadius: 20,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.cardBorder,
    padding: 11,
    marginBottom: 11,
    ...Shadow.sm,
  },
  tile: {
    width: 52, height: 52, borderRadius: 15,
    backgroundColor: C.greenSoft,
    alignItems: 'center', justifyContent: 'center',
  },
  info: { flex: 1, gap: 4 },
  name: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, fontWeight: '600', color: C.inkStrong },
  detail: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft, fontVariant: ['tabular-nums'] },
});

// ─── Streak pill ─────────────────────────────────────────────────────────────
// Anti-guilt by design: there is NO broken/red/lost state. A run of ≥2 days shows
// the count; a fresh or empty streak shows a warm invitation to log — never a
// "you broke it" message. A missed day just quietly makes current 0 again.
function StreakPill({ streak }: { streak: Streak | null }) {
  if (!streak) return null;
  const { current, loggedToday } = streak;

  let label: string;
  let active = true;
  if (current >= 2) {
    label = `${current} day streak`;
  } else if (current === 1) {
    label = loggedToday ? 'Day 1 — nice start' : 'Log today to keep your streak';
  } else {
    label = 'Log today to start a streak';
    active = false;
  }

  return (
    <View style={[stk.pill, active ? stk.pillActive : stk.pillIdle]} accessibilityLabel={label}>
      <CIcon name="streak" active={active} color={active ? C.amberInk : C.inkFaint} size={16} />
      <Text style={[stk.text, active ? stk.textActive : stk.textIdle]}>{label}</Text>
    </View>
  );
}

const stk = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    marginBottom: 14,
  },
  pillActive: { backgroundColor: C.amberSoft, borderColor: 'rgba(185,132,56,0.25)' },
  pillIdle:   { backgroundColor: C.card, borderColor: C.cardBorder },
  text:       { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 12.5, fontWeight: '600' },
  textActive: { color: C.amberInk },
  textIdle:   { color: C.inkSoft },
});

// ─── Load-error banner (Home) ────────────────────────────────────────────────
// Shown when the core Home fetch fails, so the screen never silently renders an
// all-zeros dashboard against a fallback target. Neutral, anti-guilt copy.

function LoadErrorBanner({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={eb.banner}>
      <Text style={eb.text}>Couldn&apos;t load your data.</Text>
      <Pressable onPress={onRetry} hitSlop={8} accessibilityRole="button" accessibilityLabel="Retry loading">
        <Text style={eb.retry}>Tap to retry</Text>
      </Pressable>
    </View>
  );
}

const eb = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: C.amberSoft,
    borderWidth: 1,
    borderColor: 'rgba(185,132,56,0.25)',
    borderRadius: Radius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 14,
  },
  text: { flex: 1, fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 13.5, fontWeight: '600', color: C.amberInk },
  retry: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 13.5, fontWeight: '700', color: C.amberInk, textDecorationLine: 'underline' },
});

// ─── Screen ──────────────────────────────────────────────────────────────────

export default function HomeScreen() {
  const [totals,         setTotals]         = useState<DailyTotals | null>(null);
  const [profile,        setProfile]        = useState<Profile | null>(null);
  const [log,            setLog]            = useState<TodayEntry[]>([]);
  // v2 — return-from-log reveal. The logs-changed signal firing while Home is NOT
  // focused means a log happened elsewhere; we snapshot the ids Home had, and the
  // rows missing from that set after the focus reload are the new ones. A normal
  // open, a tab switch or Home's own edits never set `pendingReveal`.
  const focusedRef       = useRef(false);
  const logRef           = useRef<TodayEntry[]>([]);
  const pendingRevealRef = useRef<Set<string> | null>(null);
  const [revealIds, setRevealIds] = useState<Set<string>>(() => new Set());
  // "Share my day": the card is rendered offscreen and captured on demand.
  const shareCardRef = useRef<View>(null);
  const [sharing, setSharing] = useState(false);
  const [shareNote, setShareNote] = useState(false);   // one-time privacy line under the first share
  const rowRefs          = useRef(new Map<string, View>());
  const viewportRef      = useRef<View>(null);
  const scrollRef        = useAnimatedRef<Reanimated.ScrollView>();
  useEffect(() => { logRef.current = log; }, [log]);
  useLogsChanged(() => {
    // First signal of a batch wins: the snapshot must predate every new row.
    if (!focusedRef.current && !pendingRevealRef.current) {
      pendingRevealRef.current = new Set(logRef.current.map((r) => r.id));
    }
  });
  const [weekData,       setWeekData]       = useState<DayTotal[]>([]);
  const [water,          setWater]          = useState<WaterData>({ ml: 0, glasses: 0 });
  const [loading,        setLoading]        = useState(true);
  const [addingWater,    setAddingWater]    = useState(false);
  const [waterSheet,     setWaterSheet]     = useState(false);
  const toast = useToast();
  const [insightData,    setInsightData]    = useState<WeekInsight | null>(null);
  const [insightLoading, setInsightLoading] = useState(false);
  const [insightLocked,  setInsightLocked]  = useState(false);
  const [editing,        setEditing]        = useState<TodayEntry | null>(null);
  // Sprint 3: "Save as meal" from today's list.
  const [saveMealOpen,   setSaveMealOpen]   = useState(false);
  const [ent,            setEnt]            = useState<Entitlement | null>(null);
  const [paywall,        setPaywall]        = useState<PaywallError | null>(null);
  const [nudgeVisible,   setNudgeVisible]   = useState(false);
  const [workouts,       setWorkouts]       = useState<ExerciseLog[]>([]);
  const [streak,         setStreak]         = useState<Streak | null>(null);
  // Streak celebration: fire when the count ticks up, never on first load.
  const prevStreak = useRef<number | null>(null);
  useEffect(() => {
    const cur = streak?.current ?? null;
    if (prevStreak.current != null && cur != null && cur > prevStreak.current) celebrate();
    prevStreak.current = cur;
  }, [streak]);
  const [loadError,      setLoadError]      = useState(false);
  const [adaptive,       setAdaptive]       = useState<AdaptiveTdee | null>(null);
  const [remindersNudge, setRemindersNudge] = useState(false);

  const load = useCallback(async () => {
    try {
      const [t, p, l, w, wk, st] = await Promise.all([
        getDailyTotals(), getProfile(), getTodayLog(), getWaterToday(), getWeekTotals(), getStreak(),
      ]);
      setTotals(t); setProfile(p); setLog(l); setWater(w); setWeekData(wk); setStreak(st);
      setLoadError(false);
    } catch (e) {
      // Surface the failure instead of silently rendering an all-zeros dashboard
      // against a fake target — see LoadErrorBanner below.
      console.warn('[Home] load error', e);
      setLoadError(true);
    } finally {
      setLoading(false);
      void syncWidgetFromDiary();   // Home has the freshest numbers; mirror them to the widget
      // Re-apply reminder suppression after a refresh (e.g. returning to Home
      // post-log cancels today's now-satisfied meal/weigh-in nudge). Serialized.
      void syncReminders();
    }
  }, []);

  const loadInsight = useCallback(async (force = false) => {
    setInsightLoading(true);
    try {
      const res = await authFetch('/insights/weekly', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The phone's date: the server runs on UTC, so early on a Monday (IST) it
        // would otherwise still read last week.
        body: JSON.stringify({ ...(force ? { force: true } : {}), today: localISODate() }),
      });
      if (!res.ok) throw new Error(`Status ${res.status}`);
      const json: { insight: WeekInsight } = await res.json();
      setInsightData(json.insight);
      setInsightLocked(false);
      // A weekly insight was just shown — a success moment for the review
      // prompt (review-prompt.ts decides; this only reports the moment). Not
      // on a stale narrative: that is the same text the user has seen before.
      if (json.insight && !json.insight.stale) void afterWeeklyInsight();
    } catch (e) {
      if (e instanceof PaywallError) {
        // Insights are premium-only (limit_reached shouldn't occur, but treat it
        // the same). Show the upsell card instead of silently vanishing.
        setInsightLocked(true);
        setInsightData(null);
      }
      // other failures: keep existing data if any; hide card if none
    } finally {
      setInsightLoading(false);
    }
  }, []);

  const loadEnt = useCallback(async () => {
    const e = await getEntitlement();
    if (e) setEnt(e);
  }, []);

  // Adaptive TDEE (advisory). Session-cached in the client; any failure resolves to
  // null so Home silently keeps the static profile target. Never blocks the ring.
  const loadAdaptive = useCallback(async () => {
    const a = await getAdaptiveTdee();
    if (a) setAdaptive(a);
  }, []);

  // Whether to offer local reminders: after the first successful log, once.
  const loadRemindersNudge = useCallback(async () => {
    try { setRemindersNudge(await shouldOfferRemindersNudge()); } catch { /* ignore */ }
  }, []);

  // Today's logged workouts. Kept separate/resilient like loadEnt/loadNudge so a
  // backend hiccup never blanks the core (Supabase) Home data in load().
  const loadWorkouts = useCallback(async () => {
    try {
      setWorkouts(await getExerciseLogs(todayStr()));
    } catch {
      // backend optional — leave any existing list in place
    }
  }, []);

  // Gentle account nudge: only for an anonymous user who has meaningful data
  // (>= 5 food logs OR any weight logs), and only until dismissed this session.
  const loadNudge = useCallback(async () => {
    if (accountNudgeDismissed) return;
    try {
      const st = await getAuthState();
      if (!st.isAnonymous) { setNudgeVisible(false); return; }
      const fp = await getDataFootprint();
      if (!accountNudgeDismissed && (fp.foodLogs >= 5 || fp.weightLogs > 0)) {
        setNudgeVisible(true);
      }
    } catch {
      // A failed footprint/auth check simply means no nudge — never block Home.
    }
  }, []);

  useFocusEffect(useCallback(() => {
    focusedRef.current = true;
    setLoading(true);
    load();
    loadInsight();
    loadEnt();
    loadNudge();
    loadWorkouts();
    loadAdaptive();
    loadRemindersNudge();
    return () => { focusedRef.current = false; };
  }, [load, loadInsight, loadEnt, loadNudge, loadWorkouts, loadAdaptive, loadRemindersNudge]));

  function handleDelete(id: string, name: string) {
    Alert.alert('Remove this entry?', name, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          // A1: was `catch { /* silently ignore */ }` — offline, the row simply
          // stayed and said nothing, inviting a second tap.
          const before = log;
          await runOptimistic({
            apply:  () => setLog((rows) => rows.filter((r) => r.id !== id)),
            revert: () => setLog(before),
            commit: () => deleteFoodLog(id),
            settle: load,
            notify: toast,
            message: "Couldn't remove that entry — check your connection.",
          });
        },
      },
    ]);
  }

  // The user's goal and glass size (profile; defaults before migration_037).
  const waterSettings = waterSettingsFrom(profile);

  async function handleAddWater() {
    // A1: was `catch { /* ignore */ }` — the tap appeared to do nothing at all.
    setAddingWater(true);
    const before = water;
    const ml = waterSettings.glassMl;
    const ok = await runOptimistic({
      apply:  () => setWater((w) => ({ ml: w.ml + ml, glasses: w.glasses + 1 })),
      revert: () => setWater(before),
      commit: () => addWater(ml),
      settle: async () => setWater(await getWaterToday(ml)),
      notify: toast,
      message: "Couldn't save that glass — check your connection.",
    });
    if (ok !== null) {
      logSuccess();
      void syncReminders();     // goal reached → today's remaining water nudges drop
    }
    setAddingWater(false);
  }

  async function handleUndoWater() {
    if (addingWater || water.ml <= 0) return;
    setAddingWater(true);
    try {
      const removed = await undoLastWater();
      setWater(await getWaterToday(waterSettings.glassMl));
      if (removed !== null) toast(`Removed the last glass (${removed} ml)`);
      void syncReminders();
    } catch {
      toast("Couldn't undo that glass — check your connection.");
    } finally {
      setAddingWater(false);
    }
  }

  async function handleSaveWaterSettings(next: WaterSettings) {
    const p = await updateProfile({ water_goal_glasses: next.goalGlasses, water_glass_ml: next.glassMl });
    setProfile(p);
    void syncReminders();
  }

  const target      = profile?.daily_target_kcal ?? 2000;
  // Adaptive target surfacing (advisory). Use the adaptive number on the ring ONLY
  // when the engine's blended maintenance meaningfully differs from the static anchor
  // (>5%) AND there's real trend+intake data (adaptive_tdee non-null); otherwise keep
  // the static number so it doesn't flicker. `adaptive` is null on any call failure →
  // static path, silently.
  const adaptiveShift = adaptive && adaptive.adaptive_tdee != null && adaptive.static_tdee > 0
    ? Math.abs(adaptive.estimated_tdee - adaptive.static_tdee) / adaptive.static_tdee
    : 0;
  const useAdaptive   = !!adaptive && adaptive.adaptive_tdee != null && adaptiveShift > 0.05;
  const ringTarget    = useAdaptive ? adaptive!.target_kcal : target;
  const targetWeeks   = adaptive ? Math.min(3, Math.max(1, Math.round(adaptive.intake_day_count / 7))) : 3;
  const targetCaption = useAdaptive
    ? `Target ${ringTarget.toLocaleString()} · tuned from your last ${targetWeeks} ${targetWeeks === 1 ? 'week' : 'weeks'} of logging + weight trend`
    : `Target ${ringTarget.toLocaleString()} · based on your profile — logs + weigh-ins will tune this`;
  const maintenance = profile?.maintenance_kcal  ?? target;
  const eaten       = totals?.kcal ?? 0;
  const waterGoal   = waterSettings.goalGlasses;
  const dayName     = DAYS[new Date().getDay()];
  // Macro budget is derived from the SAME target the ring shows (ringTarget), so the
  // macro chips judge intake against the same number as the ring and week strip.
  const targets     = macroTargets(profile?.weight_kg ?? null, profile?.goal, ringTarget);


  // ── Fluid layer (all gated by reduced motion) ──────────────────────────────
  const reducedMotion = useReducedMotion();
  const scrollY = useSharedValue(0);
  const scrollHandler = useAnimatedScrollHandler((e) => { scrollY.value = e.contentOffset.y; });

  // Bring a just-logged row into view: measured against the viewport, so a row
  // already on screen is left alone (only the wash plays). Lands the row just
  // under the compact header; for the first row, far enough to show the "Today"
  // header above it. Reduced motion: jump, no animated scroll.
  const scrollToRow = useCallback((id: string, isFirstRow: boolean) => {
    const row = rowRefs.current.get(id);
    const vp = viewportRef.current;
    if (!row || !vp) return;
    vp.measureInWindow((_vx, vy, _vw, vh) => {
      row.measureInWindow((_rx, ry, _rw, rh) => {
        const top = ry - vy;
        if (top >= 0 && top + rh <= vh) return;              // already visible
        const margin = 52 + 12 + (isFirstRow ? 48 : 0);     // compact bar + gap (+ section header)
        const y = Math.max(0, scrollY.value + top - margin);
        scrollRef.current?.scrollTo({ y, animated: !reducedMotion });
      });
    });
  }, [reducedMotion, scrollRef, scrollY]);

  // The compact header is display-only while it fades in; its Share icon becomes
  // tappable only once the bar is fully on (scrolled past the greeting).
  const [compactOn, setCompactOn] = useState(false);
  useAnimatedReaction(
    () => scrollY.value >= 150,
    (on, prev) => { if (on !== prev) runOnJS(setCompactOn)(on); },
    [scrollY],
  );

  // Share my day: capture the offscreen card → PNG → share sheet. No animation
  // on this path; errors say what happened and nothing else changes.
  const shareModel = buildShareCard(log, totals, ringTarget, new Date());
  const canShare = log.length > 0 && !sharing;
  async function handleShareDay() {
    if (!canShare) return;
    setSharing(true);
    try {
      const first = await shareDayCard(shareCardRef);
      if (first) setShareNote(true);
    } catch (e) {
      Alert.alert('Couldn’t share', e instanceof Error && e.name === 'ShareUnavailableError'
        ? 'Sharing isn’t available on this device.'
        : 'Something went wrong making the picture. Please try again.');
    } finally {
      setSharing(false);
    }
  }

  // After the focus reload lands: wait ~400 ms for the ring's count-up, then
  // scroll (if needed) and wash every new row; the wash flag clears after it ends.
  useEffect(() => {
    const prev = pendingRevealRef.current;
    if (!prev) return;
    pendingRevealRef.current = null;
    const fresh = log.filter((r) => !prev.has(r.id)).map((r) => r.id);
    if (fresh.length === 0) return;
    const isFirstRow = log[0]?.id === fresh[0];
    const t1 = setTimeout(() => {
      setRevealIds(new Set(fresh));
      scrollToRow(fresh[0], isFirstRow);
    }, 400);
    const t2 = setTimeout(() => setRevealIds(new Set()), 400 + 1600);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [log, scrollToRow]);

  // Greeting parallax (drifts ~0.85× scroll) + overscroll header stretch (wave).
  // v2 §6 — the tall greeting also dissolves as it leaves, handing off to the
  // pinned compact bar below. Opacity is a fade, so it is kept even under reduced
  // motion; the parallax/stretch transforms stay gated off.
  const greetStyle = useAnimatedStyle(() => {
    const fade = 1 - interpolate(scrollY.value, [50, 150], [0, 1], Extrapolation.CLAMP);
    if (reducedMotion) return { opacity: fade };
    const overscroll = Math.min(0, scrollY.value); // negative when pulled past the top
    return {
      opacity: fade,
      transform: [
        { translateY: scrollY.value * 0.15 },
        { scaleY: interpolate(overscroll, [-120, 0], [1.055, 1], Extrapolation.CLAMP) },
      ],
    };
  });

  // v2 §6 — collapsing compact header: a pinned bar that fades + slides down into
  // place as the tall greeting scrolls away (transform/opacity via a scroll
  // handler — the release-safe collapse; never height). Display-only + pointerEvents
  // none so it can never intercept a touch while faint. Reduced motion: cross-fade
  // only, no slide.
  const compactStyle = useAnimatedStyle(() => {
    const t = interpolate(scrollY.value, [50, 150], [0, 1], Extrapolation.CLAMP);
    return {
      opacity: t,
      transform: reducedMotion ? [] : [{ translateY: -52 * (1 - t) }],
    };
  });

  // Ink-drop tap ripple: a soft radial spawned at the touch point on press-down.
  const inkX = useSharedValue(0);
  const inkY = useSharedValue(0);
  const ink = useSharedValue(0);
  const onInkTouch = (e: GestureResponderEvent) => {
    if (reducedMotion) return;
    inkX.value = e.nativeEvent.pageX;
    inkY.value = e.nativeEvent.pageY;
    ink.value = 0;
    ink.value = withTiming(1, { duration: INK_FADE_MS, easing: REasing.out(REasing.cubic) });
  };
  const inkStyle = useAnimatedStyle(() => ({
    opacity: INK_PEAK_OPACITY * (1 - ink.value),
    transform: [
      { translateX: inkX.value },
      { translateY: inkY.value },
      { scale: 0.2 + ink.value * (INK_END_SCALE - 0.2) }, // 0.2 → INK_END_SCALE
    ],
  }));

  // Single-follower content lag (trial): a near-critically-damped spring chases
  // scrollY, so the content only trails on fast flicks (≤5px) and settles at once
  // on slow scrolls. Overdamped (ratio ~1.1) → no wobble.
  const contentFollower = useDerivedValue(() =>
    (FLUID_CONTENT_LAG && !reducedMotion)
      ? withSpring(scrollY.value, { damping: 24, stiffness: 200, mass: 0.55 })
      : scrollY.value,
  );
  const contentLagStyle = useAnimatedStyle(() => {
    if (!FLUID_CONTENT_LAG || reducedMotion) return {};
    const trail = contentFollower.value - scrollY.value;
    return { transform: [{ translateY: Math.max(-5, Math.min(5, trail)) }] };
  });

  return (
    <View style={hs.root} onTouchStart={onInkTouch}>
      <AmbientBackground />
      <SafeAreaView style={hs.flex} edges={['top']}>
        {/* Plain View around the scroller: a measurable viewport for the reveal. */}
        <View ref={viewportRef} style={hs.flex} collapsable={false}>
        <Reanimated.ScrollView
          ref={scrollRef}
          style={hs.flex}
          contentContainerStyle={hs.scroll}
          showsVerticalScrollIndicator={false}
          onScroll={scrollHandler}
          scrollEventThrottle={16}
        >
        <Reanimated.View style={[hs.scrollInner, contentLagStyle]}>

          {/* Greeting (parallax drift + overscroll stretch) */}
          <Reanimated.View style={[hs.greet, hs.greetOrigin, greetStyle]}>
            <View style={hs.greetLeft}>
              {/* Brand mark — static, reduced-motion-safe; sized to sit level with
                  the greeting without adding header height or moving the streak. */}
              <BrandMark size={28} color={C.green} />
              <View style={hs.greetText}>
                <Text style={hs.eyebrow}>{dayName}</Text>
                <Text style={hs.greetTitle}>{greeting()}</Text>
              </View>
            </View>
            <AnimatedPressable
              onPress={() => router.push('/settings' as never)}
              hitSlop={10}
              style={hs.gearBtn}
              accessibilityLabel="Settings"
            >
              <CIcon name="settings" color={C.inkSoft} size={22} />
            </AnimatedPressable>
          </Reanimated.View>

          {/* Logging streak (anti-guilt: never a broken/red state) */}
          <StreakPill streak={streak} />

          {/* Plan status: trial banner / free usage chip / premium badge */}
          {ent ? (
            <EntitlementStrip ent={ent} onUpgrade={() => router.push('/premium' as never)} />
          ) : null}

          {/* Gentle, dismissible account nudge (never blocks anything) */}
          {nudgeVisible ? (
            <AccountNudge
              onPress={() => router.push('/account' as never)}
              onDismiss={() => { accountNudgeDismissed = true; setNudgeVisible(false); }}
            />
          ) : null}

          {/* First-log reminders offer (permission-gated, invitational, one time) */}
          {remindersNudge ? (
            <RemindersNudge
              onEnable={() => { setRemindersNudge(false); void enableBothReminders(); }}
              onDismiss={() => { setRemindersNudge(false); void dismissRemindersNudge(); }}
            />
          ) : null}

          {loading ? (
            <View style={{ alignItems: 'center', marginTop: 40 }}>
              <View style={[hs.loadingCard, { alignItems: 'center', paddingVertical: 40 }]}>
                <Text style={hs.loadingText}>Loading…</Text>
              </View>
            </View>
          ) : (
            <>
              {loadError ? <LoadErrorBanner onRetry={load} /> : null}
              {/* On a failed profile fetch, show only the banner — never a fake-target ring. */}
              {loadError && !profile ? null : (
              <>
              {/* ── Calorie card ── */}
              <StaggerIn index={0}>
               <GlassCard contentStyle={hs.calCard}>
                {/* Ring — centered hero. v2 §14: on an empty day (nothing logged
                    yet) it breathes — the one ambient element on an empty screen. */}
                <Breathe active={totals != null && totals.items === 0} haloInset={-6} haloPeak={0.14} style={hs.ringBreathe}>
                  <CalorieRing eaten={eaten} target={ringTarget} />
                </Breathe>
                <Text style={hs.targetBasis}>{targetCaption}</Text>

                {/* Stats row below the ring */}
                <View style={hs.statsRow}>
                  <View style={hs.stat}>
                    <Text style={hs.statKey}>Maintenance</Text>
                    <Text style={hs.statVal}>{maintenance.toLocaleString()}</Text>
                  </View>
                  <View style={[hs.stat, hs.statDiv]}>
                    <Text style={hs.statKey}>Eaten</Text>
                    <Text style={hs.statVal}>{eaten.toLocaleString()}</Text>
                  </View>
                  <View style={[hs.stat, hs.statDiv]}>
                    <Text style={hs.statKey}>Goal</Text>
                    <Text style={[hs.statVal, hs.statGoal]}>{goalLabel(profile?.goal)}</Text>
                  </View>
                </View>

                {/* Macros */}
                <View style={hs.macros}>
                  <MacroChip label="Protein" value={totals?.protein_g ?? 0} unit="g" target={targets?.protein_g ?? null} emphasis />
                  <MacroChip label="Carbs"   value={totals?.carbs_g   ?? 0} unit="g" target={targets?.carbs_g   ?? null} />
                  <MacroChip label="Fat"     value={totals?.fat_g      ?? 0} unit="g" target={targets?.fat_g      ?? null} />
                </View>
                <Text style={hs.disclaimer}>Estimates for general guidance, not medical advice. Consult a doctor if you have a health condition.</Text>
               </GlassCard>
              </StaggerIn>

              {/* Week balance */}
              <StaggerIn index={1}>
                <WeekStrip days={weekData} target={ringTarget} />
              </StaggerIn>

              {/* AI weekly insight (or a Premium upsell when it's locked) */}
              <StaggerIn index={2}>
                {insightLocked ? (
                  <InsightUpsellCard
                    onPress={() => setPaywall(new PaywallError('premium', { feature: 'insights' }))}
                  />
                ) : (
                  <WeekInsightCard
                    data={insightData}
                    loading={insightLoading}
                    onRefresh={() => loadInsight(true)}
                  />
                )}
              </StaggerIn>

              {/* Nutrition trends — free, reachable by everyone (not just premium) */}
              <StaggerIn index={2}>
                <AnimatedPressable
                  style={hs.trendsRow}
                  onPress={() => router.push('/insights' as never)}
                  accessibilityRole="button"
                  accessibilityLabel="See your 7-day nutrition trends"
                >
                  <View style={hs.trendsIcon}>
                    <CIcon name="insights" color={C.green} size={16} />
                  </View>
                  <View style={hs.trendsText}>
                    <Text style={hs.trendsTitle}>Your nutrition</Text>
                    <Text style={hs.trendsSub}>See your 7-day trends</Text>
                  </View>
                  <Text style={hs.trendsChev}>›</Text>
                </AnimatedPressable>
              </StaggerIn>

              {/* Water */}
              <StaggerIn index={3}>
                <WaterCard glasses={glassesFromMl(water.ml, waterSettings.glassMl)} goal={waterGoal} glassMl={waterSettings.glassMl}
                  onAdd={handleAddWater} onUndo={handleUndoWater} onEdit={() => setWaterSheet(true)} adding={addingWater} />
              </StaggerIn>

              {/* Weight */}
              <StaggerIn index={4}>
                <WeightCard />
              </StaggerIn>

              {/* Today list */}
              <View>
                <View style={hs.secHeader}>
                  <Text style={hs.secTitle}>Today</Text>
                  <View style={hs.secActions}>
                    {log.length > 0 ? (
                      <AnimatedPressable
                        style={hs.secLinkWrap}
                        onPress={() => setSaveMealOpen(true)}
                        accessibilityLabel="Save today's foods as a meal"
                      >
                        <Icon name="bookmark" color={C.green} size={15} strokeWidth={2.2} />
                        <Text style={hs.secLink}>Save as meal</Text>
                      </AnimatedPressable>
                    ) : null}
                    <AnimatedPressable style={hs.secLinkWrap} onPress={() => router.push('/add')}>
                      <Icon name="plus" color={C.green} size={15} strokeWidth={2.2} />
                      <Text style={hs.secLink}>Add food</Text>
                    </AnimatedPressable>
                  </View>
                </View>
                {log.length === 0 ? (
                  <Text style={hs.empty}>Nothing logged yet — scan or add your first food.</Text>
                ) : (
                  log.map((item) => (
                    <View
                      key={item.id}
                      collapsable={false}
                      ref={(node) => { if (node) rowRefs.current.set(item.id, node); else rowRefs.current.delete(item.id); }}
                    >
                      <TodayItem
                        item={item}
                        highlight={revealIds.has(item.id)}
                        onEdit={() => setEditing(item)}
                        onDelete={() => handleDelete(item.id, item.name)}
                      />
                    </View>
                  ))
                )}
                {log.length > 0 ? (
                  <View>
                    <Pressable onPress={handleShareDay} disabled={!canShare} style={hs.shareRow} accessibilityRole="button" accessibilityLabel="Share my day">
                      <Icon name="share" color={C.green} size={16} strokeWidth={2.2} />
                      <Text style={hs.shareRowText}>{sharing ? 'Making the picture…' : 'Share my day'}</Text>
                    </Pressable>
                    {shareNote ? <Text style={hs.shareNote}>{FIRST_SHARE_NOTE}</Text> : null}
                  </View>
                ) : null}
              </View>

              {/* Workouts logged today (nothing rendered when empty) */}
              {workouts.length > 0 ? (
                <View>
                  <View style={hs.secHeader}>
                    <Text style={hs.secTitle}>Workouts today</Text>
                  </View>
                  {workouts.map((w) => (
                    <WorkoutItem key={w.id} workout={w} />
                  ))}
                </View>
              ) : null}
              </>
              )}
            </>
          )}
        </Reanimated.View>
        </Reanimated.ScrollView>
        </View>

        {/* v2 §6 — pinned compact header, fades/slides in as the greeting leaves.
            Display-only (pointerEvents none) so it never intercepts a touch. */}
        <Reanimated.View pointerEvents={compactOn ? 'box-none' : 'none'} style={[hs.compactBar, compactStyle]}>
          <BrandMark size={22} color={C.green} />
          <Text style={hs.compactTitle} numberOfLines={1}>{greeting()}</Text>
          {log.length > 0 ? (
            <Pressable
              onPress={handleShareDay}
              disabled={!compactOn || !canShare}
              hitSlop={10}
              style={hs.compactShare}
              accessibilityRole="button"
              accessibilityLabel="Share my day"
            >
              <Icon name="share" color={C.green} size={20} strokeWidth={2} />
            </Pressable>
          ) : null}
        </Reanimated.View>

        {/* Offscreen share card: laid out at full size, never visible, captured on demand. */}
        {log.length > 0 ? (
          <View style={hs.shareOffscreen} pointerEvents="none" collapsable={false}>
            <View ref={shareCardRef} collapsable={false}>
              <ShareDayCard model={shareModel} />
            </View>
          </View>
        ) : null}
      </SafeAreaView>

      {/* Ink-drop tap ripple (fluid layer) — sits above content, never blocks it */}
      <Reanimated.View pointerEvents="none" style={[hs.inkRipple, inkStyle]} />

      {/* Edit a logged entry */}
      <KeyboardSheet visible={editing !== null} onClose={() => setEditing(null)}>
        {() => editing ? (
          <EditLogBody
            key={editing.id}
            entry={editing}
            onClose={() => setEditing(null)}
            onSaved={() => { setEditing(null); load(); void syncWidgetFromDiary(); }}
          />
        ) : null}
      </KeyboardSheet>

      {/* Sprint 3: bundle today's foods into a saved meal (logged again from Add). */}
      <PickFoodsSheet
        visible={saveMealOpen}
        title="Save as meal"
        subtitle="Untick anything that isn't part of the meal, give it a name, and it's one tap to log from now on."
        foods={log.map((i): PickableFood => ({
          key: i.id, name: i.name, quantity: i.quantity == null ? null : Number(i.quantity), unit: i.unit,
          kcal: Number(i.kcal) || 0, protein_g: Number(i.protein_g) || 0, carbs_g: Number(i.carbs_g) || 0,
          fat_g: Number(i.fat_g) || 0, sugar_g: 0, source: (i.source as LogSource | null) ?? null, provenance: i.provenance ?? null,
          meal_type: i.meal_type as MealTypeLocal,
        }))}
        onSaveMeal={async (name, sel) => {
          const items = sel.map(({ key: _k, meal_type: _m, ...food }) => food);
          await saveMeal(name, items, null);
          setSaveMealOpen(false);
          toast(`Saved "${name.trim()}" — find it under Log again`);
        }}
        onClose={() => setSaveMealOpen(false)}
      />

      <PaywallSheet error={paywall} onClose={() => setPaywall(null)} />
      {waterSheet ? (
        <WaterSettingsSheet visible initial={waterSettings} onClose={() => setWaterSheet(false)} onSave={handleSaveWaterSettings} />
      ) : null}
    </View>
  );
}

function MacroChip({ label, value, unit, warn = false, target, emphasis = false }: {
  label: string; value: number; unit: string; warn?: boolean; target?: number | null; emphasis?: boolean;
}) {
  return (
    <View style={[mc.chip, emphasis && mc.chipEmph, warn && mc.chipWarn]}>
      <Text style={[mc.key, emphasis && mc.keyEmph, warn && mc.keyWarn]}>{label}</Text>
      <Text style={[mc.val, emphasis && mc.valEmph, warn && mc.valWarn]}>
        {Math.round(value)}
        {target != null
          ? <Text style={[mc.unit, emphasis && mc.keyEmph, warn && mc.keyWarn]}> / {target} {unit}</Text>
          : <Text style={[mc.unit, emphasis && mc.keyEmph, warn && mc.keyWarn]}> {unit}</Text>
        }
      </Text>
    </View>
  );
}

const mc = StyleSheet.create({
  chip:     { flex: 1, backgroundColor: '#FBF9F4', borderWidth: 1, borderColor: C.cardBorder, borderRadius: 16, paddingHorizontal: 13, paddingVertical: 12 },
  chipWarn: { backgroundColor: C.redSoft, borderColor: 'rgba(196,85,61,0.25)' },
  // Protein is emphasised — accent-tinted chip + green value, since it's the
  // macro users track most.
  chipEmph: { backgroundColor: C.greenSoft, borderColor: 'rgba(76,124,99,0.28)' },
  keyEmph:  { color: C.greenInk },
  valEmph:  { color: C.greenInk, fontSize: 21 },
  key:      { fontFamily: Fonts?.body ?? 'system', fontSize: 11.5, color: C.inkSoft },
  keyWarn:  { color: C.red },
  val:      { fontFamily: Fonts?.displaySemi ?? 'system', fontSize: 19, fontWeight: '600', color: C.inkStrong, marginTop: 3, fontVariant: ['tabular-nums'] },
  valWarn:  { color: C.red },
  unit:     { fontSize: 13, fontWeight: '400', color: C.inkSoft },
});

// ─── Screen styles ────────────────────────────────────────────────────────────

const hs = StyleSheet.create({
  root:  { flex: 1, backgroundColor: C.bg },
  flex:  { flex: 1 },
  scroll:{ paddingHorizontal: 22, paddingBottom: 120 },
  scrollInner: { gap: 16 },

  ringBreathe: { alignSelf: 'center' },
  compactBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 22,
    backgroundColor: C.bg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.cardBorder,
  },
  compactTitle: { fontFamily: Fonts?.display ?? 'system', fontSize: 17, color: C.ink, letterSpacing: -0.2, flex: 1 },
  compactShare: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  shareOffscreen: { position: 'absolute', top: 0, left: -4000, width: 1080, height: 1350, opacity: 0 },
  shareRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12, marginTop: 2 },
  shareRowText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: C.green },
  shareNote: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft, textAlign: 'center', lineHeight: 18, marginTop: 2 },
  greet:      { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', paddingTop: 8, marginBottom: 4 },
  greetOrigin:{ transformOrigin: 'top' },
  greetLeft:  { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  greetText:  { flex: 1 },
  // Ink-drop ripple: 80px disc centred on the touch point via translate + margin.
  inkRipple: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 80,
    height: 80,
    marginLeft: -40,
    marginTop: -40,
    borderRadius: 40,
    backgroundColor: 'rgba(76,124,99,0.30)',
  },
  gearBtn:    { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  eyebrow:    { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 11, fontWeight: '600', letterSpacing: 1.1, textTransform: 'uppercase', color: C.inkSoft },
  greetTitle: { fontFamily: Fonts?.display ?? 'system', fontSize: 25, color: C.ink, marginTop: 3, letterSpacing: -0.3 },

  calCard: {
    padding: 22,
    paddingBottom: 18,
  },
  loadingCard: {
    backgroundColor: C.card,
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: C.cardBorder,
    padding: 20,
    ...Shadow.sm,
  },
  loadingText: { fontFamily: Fonts?.body ?? 'system', fontSize: 14, color: C.inkSoft },

  // Stats row (below ring)
  statsRow: { flexDirection: 'row', marginTop: 18 },
  stat:     { flex: 1, alignItems: 'center', paddingHorizontal: 6 },
  statDiv:  { borderLeftWidth: 1, borderLeftColor: C.line },
  statKey:  { fontFamily: Fonts?.body ?? 'system', fontSize: 11.5, color: C.inkSoft },
  statVal:  { fontFamily: Fonts?.displaySemi ?? 'system', fontWeight: '600', fontSize: 18, color: C.ink, marginTop: 5, letterSpacing: -0.3, fontVariant: ['tabular-nums'] },
  statGoal: { color: C.greenInk },

  macros: { flexDirection: 'row', gap: 10, marginTop: 18 },

  secHeader:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 0 },
  secTitle:    { fontFamily: Fonts?.displaySemi ?? 'system', fontSize: 17, color: C.ink, letterSpacing: -0.2 },
  secActions: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  secLinkWrap: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  secLink:     { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 13, color: C.green, fontWeight: '600' },
  empty:       { fontFamily: Fonts?.body ?? 'system', fontSize: 14, color: C.inkSoft, textAlign: 'center', paddingVertical: Spacing.four },
  trendsRow:   { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.card, borderWidth: 1, borderColor: C.cardBorder, borderRadius: Radius.lg, paddingVertical: 13, paddingHorizontal: 15, ...Shadow.sm },
  trendsIcon:  { width: 34, height: 34, borderRadius: 11, backgroundColor: C.greenSoft, alignItems: 'center', justifyContent: 'center' },
  trendsText:  { flex: 1 },
  trendsTitle: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14.5, fontWeight: '600', color: C.inkStrong },
  trendsSub:   { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft, marginTop: 1 },
  trendsChev:  { fontFamily: Fonts?.body ?? 'system', fontSize: 22, color: C.inkSoft, marginTop: -2 },
  targetBasis: { fontFamily: Fonts?.body ?? 'system', fontSize: 11.5, color: C.inkSoft, textAlign: 'center', lineHeight: 16, marginTop: 6 },
  disclaimer:  { fontFamily: Fonts?.body ?? 'system', fontSize: 10.5, color: C.inkSoft, textAlign: 'center', lineHeight: 15, marginTop: 8 },
});
