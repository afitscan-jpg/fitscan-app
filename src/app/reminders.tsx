// src/app/reminders.tsx — Settings → Reminders.
// Two local reminders, Midday and Evening, each with its own switch and time
// (native time picker, clamped to 06:00–22:00). A test-notification button, and
// the system-settings link when permission was denied. Nothing here talks to a
// server: see lib/reminders.ts.

import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AmbientBackground } from '@/components/ambient-background';
import { AnimatedPressable } from '@/components/animated-pressable';
import { Icon } from '@/components/Icon';
import { C, Fonts, Radius, Shadow } from '@/constants/theme';
import {
  COPY,
  LABEL,
  clampToDaytime,
  formatTime12,
  getPermissionStatus,
  getReminderMeta,
  getReminderSettings,
  requestRemindersPermission,
  resumeReminderKind,
  sendTestNotification,
  updateReminderSettings,
  type ReminderKind,
  type ReminderMeta,
  type ReminderSettings,
} from '@/lib/reminders';

// Notifications.NotificationPermissionsStatus without importing the module here.
type Perm = { status: string; canAskAgain: boolean };

const KINDS: ReminderKind[] = ['midday', 'evening'];
const SUB: Record<ReminderKind, string> = {
  midday: 'Skipped on days lunch is already logged.',
  evening: 'Skipped on days anything is logged after 5 PM.',
};

function hmToDate(hm: string): Date {
  const [h, m] = hm.split(':').map((x) => parseInt(x, 10));
  const d = new Date();
  d.setHours(h || 0, m || 0, 0, 0);
  return d;
}

function dateToHM(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function RemindersScreen() {
  const [settings, setSettings] = useState<ReminderSettings | null>(null);
  const [meta, setMeta] = useState<ReminderMeta | null>(null);
  const [perm, setPerm] = useState<Perm | null>(null);
  const [picking, setPicking] = useState<ReminderKind | null>(null);
  const [testSent, setTestSent] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([getReminderSettings(), getReminderMeta(), getPermissionStatus()])
      .then(([st, mt, p]) => { if (alive) { setSettings(st); setMeta(mt); setPerm(p); } })
      .catch(() => { /* leave the loading state; nothing to show */ });
    return () => { alive = false; };
  }, []);

  const granted = perm?.status === 'granted';

  async function ensurePermitted(): Promise<boolean> {
    const cur = await getPermissionStatus();
    if (cur.status === 'granted') { setPerm(cur); return true; }
    const status = await requestRemindersPermission();
    setPerm(await getPermissionStatus());
    setMeta(await getReminderMeta());
    return status === 'granted';
  }

  async function setEnabled(kind: ReminderKind, value: boolean) {
    if (!settings) return;
    if (value) {
      const ok = await ensurePermitted();
      if (!ok) return; // the permission card guides them; leave the switch off
      if (meta?.paused[kind]) setMeta(await resumeReminderKind(kind));
    }
    setSettings(await updateReminderSettings({ [kind]: { enabled: value } }));
  }

  async function onPicked(kind: ReminderKind, e: DateTimePickerEvent, d?: Date) {
    setPicking(null);
    if (e.type !== 'set' || !d || !settings) return;
    setSettings(await updateReminderSettings({ [kind]: { time: clampToDaytime(dateToHM(d)) } }));
  }

  async function onTest() {
    if (!(await ensurePermitted())) return;
    await sendTestNotification();
    setTestSent(true);
  }

  return (
    <View style={s.root}>
      <AmbientBackground />
      <SafeAreaView style={s.flex} edges={['top']}>
        <View style={s.header}>
          <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Go back" style={s.backBtn} hitSlop={8}>
            <Icon name="chevL" color={C.ink} size={20} strokeWidth={2} />
          </Pressable>
          <Text style={s.title}>Reminders</Text>
          <View style={s.backBtn} />
        </View>

        <ScrollView style={s.flex} contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
          {!settings ? (
            <View style={s.loadingBox}><ActivityIndicator color={C.green} /></View>
          ) : (
            <>
              <Text style={s.intro}>
                Two gentle nudges a day, if you want them. Scheduled on this phone, never about what you missed, off any time.
              </Text>

              {/* Permission state */}
              {perm && perm.status !== 'granted' ? (
                <View style={s.permCard}>
                  <Text style={s.permText}>
                    {perm.canAskAgain
                      ? 'Allow notifications to receive reminders.'
                      : 'Notifications are turned off for Calibreta in your system settings.'}
                  </Text>
                  <Pressable
                    style={({ pressed }) => [s.permBtn, pressed && s.pressed]}
                    onPress={perm.canAskAgain ? ensurePermitted : () => Linking.openSettings()}
                  >
                    <Text style={s.permBtnText}>{perm.canAskAgain ? 'Allow notifications' : 'Open system settings'}</Text>
                  </Pressable>
                </View>
              ) : null}

              {KINDS.map((kind) => {
                const on = settings[kind].enabled && !meta?.paused[kind];
                return (
                  <View key={kind} style={s.card}>
                    <View style={s.toggleRow}>
                      <View style={s.toggleText}>
                        <Text style={s.toggleTitle}>{LABEL[kind]}</Text>
                        <Text style={s.toggleSub}>{SUB[kind]}</Text>
                      </View>
                      <Switch
                        value={on}
                        onValueChange={(v) => setEnabled(kind, v)}
                        trackColor={{ false: C.line, true: C.green }}
                        thumbColor="#fff"
                        accessibilityLabel={`${LABEL[kind]} reminder`}
                      />
                    </View>
                    {meta?.paused[kind] && settings[kind].enabled ? (
                      <Text style={s.pausedNote}>Paused after a few quiet days — turn it back on any time.</Text>
                    ) : null}
                    <View style={s.divider} />
                    <View style={s.timeRow}>
                      <Text style={s.timeLabel}>Time</Text>
                      <Pressable
                        onPress={() => setPicking(kind)}
                        style={({ pressed }) => [s.timeBtn, pressed && s.pressed]}
                        accessibilityRole="button"
                        accessibilityLabel={`${LABEL[kind]} time, ${formatTime12(settings[kind].time)}`}
                      >
                        <Text style={s.timeVal}>{formatTime12(settings[kind].time)}</Text>
                      </Pressable>
                    </View>
                    <Text style={s.preview}>“{COPY[kind].title}” — {COPY[kind].body}</Text>
                    {picking === kind ? (
                      <DateTimePicker
                        value={hmToDate(settings[kind].time)}
                        mode="time"
                        is24Hour={false}
                        minuteInterval={5}
                        onChange={(e, d) => { void onPicked(kind, e, d); }}
                      />
                    ) : null}
                  </View>
                );
              })}

              <AnimatedPressable style={s.testBtn} onPress={onTest} accessibilityRole="button">
                <Text style={s.testBtnText}>Send a test notification</Text>
              </AnimatedPressable>
              {testSent ? <Text style={s.testNote}>Sent — it should appear in a few seconds.</Text> : null}

              <Text style={s.footnote}>
                Between 6 AM and 10 PM only. Ignore a reminder a few times and it quietly pauses itself — no nagging.
                {granted ? '' : ' Nothing is scheduled until notifications are allowed.'}
              </Text>
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  flex: { flex: 1 },
  scroll: { paddingHorizontal: 22, paddingBottom: 100, gap: 12 },

  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10 },
  backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center', fontFamily: Fonts?.display ?? 'system', fontSize: 20, color: C.ink, letterSpacing: -0.3 },

  loadingBox: { paddingTop: 80, alignItems: 'center' },
  intro: { fontFamily: Fonts?.body ?? 'system', fontSize: 13.5, color: C.inkSoft, lineHeight: 19, marginTop: 2, marginBottom: 2 },

  permCard: { backgroundColor: C.amberSoft, borderWidth: 1, borderColor: 'rgba(185,132,56,0.25)', borderRadius: Radius.md, padding: 14, gap: 10 },
  permText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 13.5, fontWeight: '600', color: C.amberInk, lineHeight: 19 },
  permBtn: { alignSelf: 'flex-start', backgroundColor: C.green, borderRadius: Radius.sm, paddingHorizontal: 14, paddingVertical: 9 },
  permBtnText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 13.5, fontWeight: '600', color: '#fff' },

  card: { backgroundColor: C.card, borderRadius: Radius.xl, padding: 16, ...Shadow.sm },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  toggleText: { flex: 1, gap: 3 },
  toggleTitle: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, fontWeight: '600', color: C.ink },
  toggleSub: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft, lineHeight: 17 },
  pausedNote: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft, marginTop: 10 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginVertical: 14 },

  timeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  timeLabel: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: C.inkSoft },
  timeBtn: { borderWidth: 1.5, borderColor: C.green, borderRadius: Radius.pill, paddingHorizontal: 16, paddingVertical: 8, minWidth: 110, alignItems: 'center' },
  timeVal: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, fontWeight: '600', color: C.ink, fontVariant: ['tabular-nums'] },
  preview: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft, lineHeight: 17, marginTop: 12 },

  testBtn: { borderRadius: Radius.md, height: 46, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: C.green, marginTop: 4 },
  testBtnText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14.5, fontWeight: '600', color: C.green },
  testNote: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft, textAlign: 'center' },

  pressed: { opacity: 0.85 },
  footnote: { fontFamily: Fonts?.body ?? 'system', fontSize: 12, color: C.inkSoft, textAlign: 'center', lineHeight: 18, marginTop: 6 },
});
