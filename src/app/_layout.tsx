import {
  BricolageGrotesque_400Regular,
  BricolageGrotesque_500Medium,
  BricolageGrotesque_600SemiBold,
  BricolageGrotesque_700Bold,
} from '@expo-google-fonts/bricolage-grotesque';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
} from '@expo-google-fonts/inter';
import { useFonts } from 'expo-font';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState as RNAppState, DeviceEventEmitter, Pressable, StyleSheet, Text, View } from 'react-native';

import AppTabs from '@/components/app-tabs';
import { AssistantFab } from '@/components/assistant-fab';
import { ToastProvider } from '@/components/toast';
import { SplashSting } from '@/components/splash-sting';
import { OnboardingFlow } from '@/components/onboarding/OnboardingFlow';
import { C, Fonts, Radius } from '@/constants/theme';
import { initBilling } from '@/lib/billing';
import { getProfile, readProfileCache } from '@/lib/db';
import { launchState, type LaunchState } from '@/lib/launch-state';
import { initFeedback } from '@/lib/feedback';
import { onRemindersAppActive, REMINDER_DATA_KEY, reminderTapHref } from '@/lib/reminders';
import { noteAppOpened } from '@/lib/review-prompt';
import { ensureSession } from '@/lib/supabase';

SplashScreen.preventAutoHideAsync();

// Emitted by the Settings screen to send the user back through onboarding
// (Restart setup / Sign out & start fresh). Onboarding is rendered by state
// here, not a route, so a DeviceEventEmitter signal is the clean way to flip it.
import { WakingBanner } from '@/components/waking-banner';

export const REONBOARD_EVENT = 'fitscan:reonboard';

type AppState = 'loading' | 'onboarding' | 'ready' | 'offline';

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    'BricolageGrotesque-Regular': BricolageGrotesque_400Regular,
    'BricolageGrotesque-Medium': BricolageGrotesque_500Medium,
    'BricolageGrotesque-SemiBold': BricolageGrotesque_600SemiBold,
    'BricolageGrotesque-Bold': BricolageGrotesque_700Bold,
    'Inter-Regular': Inter_400Regular,
    'Inter-Medium': Inter_500Medium,
    'Inter-SemiBold': Inter_600SemiBold,
  });

  const [appState, setAppState] = useState<AppState>('loading');

  // Launch sting: play once per process, the first time the app is ready. A ref
  // guard keeps it from replaying when Settings sends the user back through
  // onboarding (ready → onboarding → ready again).
  const [showSting, setShowSting] = useState(false);
  const stingPlayed = useRef(false);
  useEffect(() => {
    if (appState === 'ready' && !stingPlayed.current) {
      stingPlayed.current = true;
      setShowSting(true);
    }
  }, [appState]);

  // Launch: the server's profile decides. If it can't be read (offline, captive
  // portal), the profile last read on this device decides; with none, a retry
  // screen — never onboarding, which would overwrite a real profile (F-08).
  // Resolves the launch state; callers apply it (in a .then, so state is never
  // set synchronously inside the effect — react-hooks/set-state-in-effect).
  const resolveLaunch = useCallback(async (): Promise<LaunchState> => {
    let sessionUserId: string | null = null;
    try {
      sessionUserId = await ensureSession();
      // RevenueCat as this Supabase user; a no-op without the key. Fire-and-forget.
      void initBilling(sessionUserId);
      const profile = await getProfile();
      return launchState({ fetched: true, profile, cached: null, sessionUserId });
    } catch (e) {
      console.warn('[init] error', e);
      const cached = await readProfileCache();
      return launchState({ fetched: false, cached, sessionUserId });
    }
  }, []);
  useEffect(() => {
    let alive = true;
    void resolveLaunch().then((next) => { if (alive) setAppState(next); });
    return () => { alive = false; };
  }, [resolveLaunch]);

  // Preload the tick sound + load the "Sounds & haptics" preference + set the
  // audio mode (respect the silent switch). Fire-and-forget; never blocks.
  useEffect(() => { void initFeedback(); }, []);
  // Review prompt: "day 3+" counts from the first open, so record it once.
  useEffect(() => { void noteAppOpened(); }, []);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener(REONBOARD_EVENT, () => {
      setAppState('onboarding');
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (fontsLoaded && appState !== 'loading') {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, appState]);

  // Local reminders: resolve auto-pause + rebuild the schedule (skips, times,
  // timezone) once the session is ready and again on every foreground. Never
  // blocks or throws.
  useEffect(() => {
    if (appState !== 'ready') return;
    void onRemindersAppActive();
    const sub = RNAppState.addEventListener('change', (next) => {
      if (next === 'active') void onRemindersAppActive();
    });
    return () => sub.remove();
  }, [appState]);

  // Tapping a reminder opens the Log tab (meals) or Home (water) — covers a cold
  // start (the response is delivered once the app is ready) and a warm tap alike.
  const lastResponse = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (appState !== 'ready' || !lastResponse) return;
    const data = lastResponse.notification.request.content.data as Record<string, unknown> | undefined;
    if (data && data[REMINDER_DATA_KEY]) router.navigate(reminderTapHref(data[REMINDER_DATA_KEY]) as never);
  }, [appState, lastResponse]);

  if (!fontsLoaded || appState === 'loading') {
    return (
      <View style={styles.splash}>
        <StatusBar style="dark" />
        <ActivityIndicator color={C.green} size="large" />
      </View>
    );
  }

  if (appState === 'offline') {
    return (
      <View style={styles.splash}>
        <StatusBar style="dark" />
        <Text style={styles.offlineTitle}>Can’t reach Calibreta</Text>
        <Text style={styles.offlineBody}>Check your connection. Nothing on your account has changed.</Text>
        <Pressable
          style={styles.offlineBtn}
          accessibilityRole="button"
          accessibilityLabel="Try again"
          onPress={() => { setAppState('loading'); void resolveLaunch().then(setAppState); }}
        >
          <Text style={styles.offlineBtnText}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  if (appState === 'onboarding') {
    return (
      <>
        <StatusBar style="dark" />
        <OnboardingFlow onComplete={() => setAppState('ready')} />
      </>
    );
  }

  return (
    <ToastProvider>
      <View style={styles.appRoot}>
        <StatusBar style="dark" />
        <AppTabs />
        {/* B3: "Waking up — a moment" while the server boots; pings /health on
            launch and on every return to the foreground. */}
        <WakingBanner />
        {/* Single global instance — persists across all tabs (never per-screen). */}
        <AssistantFab />
        {showSting && <SplashSting onDone={() => setShowSting(false)} />}
      </View>
    </ToastProvider>
  );
}

const styles = StyleSheet.create({
  appRoot: { flex: 1 },
  splash: {
    flex: 1,
    backgroundColor: C.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineTitle: { fontFamily: Fonts.display, fontSize: 22, color: C.ink, marginBottom: 8, textAlign: 'center' },
  offlineBody: { fontFamily: Fonts.body, fontSize: 15, color: C.inkSoft, textAlign: 'center', paddingHorizontal: 32, marginBottom: 20 },
  offlineBtn: { backgroundColor: C.green, borderRadius: Radius.pill, paddingHorizontal: 28, minHeight: 48, justifyContent: 'center' },
  offlineBtnText: { fontFamily: Fonts.bodySemi, fontSize: 16, color: '#fff' },
});
