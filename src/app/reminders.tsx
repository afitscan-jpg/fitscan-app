// src/app/reminders.tsx — Settings → Reminders.
// Local reminders, all off until the user turns one on:
//  • Meals — breakfast / lunch / snack / dinner, each a switch + a time; skipped
//    on days that meal is already logged.
//  • Water — every 30 min / 1 h / 1.5 h / 2 h / 3 h, or a custom 15 min – 6 h in
//    15-min steps, between a start and an end time; stops for the day once the
//    water goal is met.
// Native time pickers, clamped to 06:00–22:00. A test-notification button, the
// system-settings link when permission was denied, and an honest note that
// Android may deliver a few minutes late. Nothing here talks to a server: see
// lib/reminders.ts.

import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  Platform,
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
import { SelectChip } from '@/components/motion/select-chip';
import { C, Fonts, Radius, Shadow } from '@/constants/theme';
import {
  COPY,
  LABEL,
  MEAL_KINDS,
  WATER_EVERY_MAX,
  WATER_EVERY_MIN,
  WATER_EVERY_PRESETS_MIN,
  WATER_EVERY_STEP,
  clampToDaytime,
  formatInterval,
  formatTime12,
  getPermissionStatus,
  getReminderMeta,
  getReminderSettings,
  requestRemindersPermission,
  resumeReminderKind,
  sendTestNotification,
  updateReminderSettings,
  waterTimes,
  type MealKind,
  type ReminderMeta,
  type ReminderPatch,
  type ReminderSettings,
} from '@/lib/reminders';

// Notifications.NotificationPermissionsStatus without importing the module here.
type Perm = { status: string; canAskAgain: boolean };
type Picking = { kind: MealKind; field: 'time' } | { kind: 'water'; field: 'start' | 'end' };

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
  const [picking, setPicking] = useState<Picking | null>(null);
  const [testSent, setTestSent] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);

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

  async function save(patch: ReminderPatch) {
    setSettings(await updateReminderSettings(patch));
  }

  async function setEnabled(kind: MealKind | 'water', value: boolean) {
    if (!settings) return;
    if (value) {
      const ok = await ensurePermitted();
      if (!ok) return; // the permission card guides them; leave the switch off
      if (meta?.paused[kind]) setMeta(await resumeReminderKind(kind));
    }
    await save({ [kind]: { enabled: value } });
  }

  async function onPicked(e: DateTimePickerEvent, d?: Date) {
    const p = picking;
    setPicking(null);
    if (e.type !== 'set' || !d || !settings || !p) return;
    const hm = clampToDaytime(dateToHM(d));
    if (p.kind === 'water') await save({ water: { [p.field]: hm } });
    else await save({ [p.kind]: { time: hm } });
  }

  async function onTest() {
    if (!(await ensurePermitted())) return;
    await sendTestNotification();
    setTestSent(true);
  }

  const pickerValue = (): string => {
    if (!settings || !picking) return '12:00';
    return picking.kind === 'water' ? settings.water[picking.field] : settings[picking.kind].time;
  };

  const waterSlots = settings ? waterTimes(settings.water) : [];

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
                Gentle nudges, only the ones you turn on. Scheduled on this phone, never about what you missed, off any time.
              </Text>

              {/* Permission state — honest about what is and isn't possible */}
              {perm && perm.status !== 'granted' ? (
                <View style={s.permCard}>
                  <Text style={s.permText}>
                    {perm.canAskAgain
                      ? 'Allow notifications to receive reminders.'
                      : 'Notifications are turned off for Calibreta in your phone’s settings, so no reminder can arrive. Turn them on there, then come back.'}
                  </Text>
                  <Pressable
                    style={({ pressed }) => [s.permBtn, pressed && s.pressed]}
                    onPress={perm.canAskAgain ? ensurePermitted : () => Linking.openSettings()}
                    accessibilityRole="button"
                  >
                    <Text style={s.permBtnText}>{perm.canAskAgain ? 'Allow notifications' : 'Open phone settings'}</Text>
                  </Pressable>
                </View>
              ) : null}

              <Text style={s.eyebrow}>Meals</Text>
              <View style={s.card}>
                {MEAL_KINDS.map((kind, i) => {
                  const slot = settings[kind];
                  const on = slot.enabled && !meta?.paused[kind];
                  return (
                    <View key={kind} style={[s.mealRow, i > 0 && s.rowDivided]}>
                      <View style={s.toggleRow}>
                        <View style={s.toggleText}>
                          <Text style={s.toggleTitle}>{LABEL[kind]}</Text>
                          <Text style={s.toggleSub}>Skipped on days {kind} is already logged.</Text>
                        </View>
                        <Pressable
                          onPress={() => setPicking({ kind, field: 'time' })}
                          style={({ pressed }) => [s.timeBtn, !on && s.timeBtnOff, pressed && s.pressed]}
                          accessibilityRole="button"
                          accessibilityLabel={`${LABEL[kind]} time, ${formatTime12(slot.time)}`}
                        >
                          <Text style={[s.timeVal, !on && s.timeValOff]}>{formatTime12(slot.time)}</Text>
                        </Pressable>
                        <Switch
                          value={on}
                          onValueChange={(v) => { void setEnabled(kind, v); }}
                          trackColor={{ false: C.line, true: C.green }}
                          thumbColor="#fff"
                          accessibilityLabel={`${LABEL[kind]} reminder`}
                        />
                      </View>
                      {meta?.paused[kind] && slot.enabled ? (
                        <Text style={s.pausedNote}>Paused after a few quiet days — turn it back on any time.</Text>
                      ) : null}
                      {on ? <Text style={s.preview}>“{COPY[kind].title}” — {COPY[kind].body}</Text> : null}
                    </View>
                  );
                })}
              </View>

              <Text style={s.eyebrow}>Water</Text>
              <View style={s.card}>
                <View style={s.toggleRow}>
                  <View style={s.toggleText}>
                    <Text style={s.toggleTitle}>Water</Text>
                    <Text style={s.toggleSub}>Stops for the day once you reach your water goal.</Text>
                  </View>
                  <Switch
                    value={settings.water.enabled}
                    onValueChange={(v) => { void setEnabled('water', v); }}
                    trackColor={{ false: C.line, true: C.green }}
                    thumbColor="#fff"
                    accessibilityLabel="Water reminder"
                  />
                </View>
                <View style={s.divider} />
                <Text style={s.fieldLabel}>Every</Text>
                <View style={s.chipRow}>
                  {WATER_EVERY_PRESETS_MIN.map((m) => (
                    <SelectChip key={m} selected={settings.water.everyMin === m} onPress={() => { void save({ water: { everyMin: m } }); }}
                      style={s.chip} radius={Radius.pill} accessibilityLabel={`Every ${formatInterval(m)}`}>
                      <Text style={[s.chipText, settings.water.everyMin === m && s.chipTextOn]}>{formatInterval(m)}</Text>
                    </SelectChip>
                  ))}
                  {(() => {
                    const custom = !(WATER_EVERY_PRESETS_MIN as readonly number[]).includes(settings.water.everyMin);
                    return (
                      <SelectChip selected={custom} onPress={() => setCustomOpen(true)} style={s.chip} radius={Radius.pill}
                        accessibilityLabel={custom ? `Custom, every ${formatInterval(settings.water.everyMin)}` : 'Custom interval'}>
                        <Text style={[s.chipText, custom && s.chipTextOn]}>
                          {custom ? `Custom · ${formatInterval(settings.water.everyMin)}` : 'Custom'}
                        </Text>
                      </SelectChip>
                    );
                  })()}
                </View>
                <View style={s.rangeRow}>
                  {(['start', 'end'] as const).map((field) => (
                    <View key={field} style={s.rangeItem}>
                      <Text style={s.fieldLabel}>{field === 'start' ? 'From' : 'Until'}</Text>
                      <Pressable
                        onPress={() => setPicking({ kind: 'water', field })}
                        style={({ pressed }) => [s.timeBtn, pressed && s.pressed]}
                        accessibilityRole="button"
                        accessibilityLabel={`Water ${field === 'start' ? 'from' : 'until'} ${formatTime12(settings.water[field])}`}
                      >
                        <Text style={s.timeVal}>{formatTime12(settings.water[field])}</Text>
                      </Pressable>
                    </View>
                  ))}
                </View>
                <Text style={s.preview}>
                  {waterSlots.length} a day, from {formatTime12(waterSlots[0] ?? settings.water.start)}
                  {waterSlots.length > 1 ? ` to ${formatTime12(waterSlots[waterSlots.length - 1])}` : ''} · “{COPY.water.title}”
                </Text>
              </View>

              {customOpen ? (
                <IntervalSheet
                  initial={settings.water.everyMin}
                  onClose={() => setCustomOpen(false)}
                  onSave={(m) => { setCustomOpen(false); void save({ water: { everyMin: m } }); }}
                />
              ) : null}

              {picking ? (
                <DateTimePicker
                  value={hmToDate(pickerValue())}
                  mode="time"
                  is24Hour={false}
                  minuteInterval={5}
                  onChange={(e, d) => { void onPicked(e, d); }}
                />
              ) : null}

              <AnimatedPressable style={s.testBtn} onPress={onTest} accessibilityRole="button">
                <Text style={s.testBtnText}>Send a test notification</Text>
              </AnimatedPressable>
              {testSent ? <Text style={s.testNote}>Sent — it should appear in a few seconds.</Text> : null}

              <Text style={s.footnote}>
                Between 6 AM and 10 PM only. Ignore a meal reminder a few times and it quietly pauses itself — no nagging.
                {Platform.OS === 'android' ? ' Android may deliver a reminder a few minutes late to save battery.' : ''}
                {granted ? '' : ' Nothing is scheduled until notifications are allowed.'}
              </Text>
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

// ── Custom water interval: 15 min – 6 h in 15-min steps ─────────────────────
// A stepper, not a scrolling list: one adjustable control, reachable with a
// screen reader, and it fits any phone.

function IntervalSheet({ initial, onClose, onSave }: {
  initial: number; onClose: () => void; onSave: (min: number) => void;
}) {
  const [min, setMin] = useState(initial);
  const step = (d: number) => setMin((m) => Math.min(WATER_EVERY_MAX, Math.max(WATER_EVERY_MIN, m + d * WATER_EVERY_STEP)));
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.sheetOverlay} onPress={onClose}>
        <Pressable style={s.sheet} onPress={() => undefined}>
          <View style={s.sheetHandle} />
          <Text style={s.sheetTitle}>Water every…</Text>
          <View style={s.stepper}>
            <Pressable onPress={() => step(-1)} disabled={min <= WATER_EVERY_MIN} hitSlop={6}
              style={[s.stepBtn, min <= WATER_EVERY_MIN && s.dim]} accessibilityRole="button" accessibilityLabel="15 minutes shorter">
              <Text style={s.stepText}>−</Text>
            </Pressable>
            <Text style={s.stepValue} accessibilityRole="adjustable"
              accessibilityValue={{ min: WATER_EVERY_MIN, max: WATER_EVERY_MAX, now: min, text: formatInterval(min) }}
              accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
              onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}>
              {formatInterval(min)}
            </Text>
            <Pressable onPress={() => step(1)} disabled={min >= WATER_EVERY_MAX} hitSlop={6}
              style={[s.stepBtn, min >= WATER_EVERY_MAX && s.dim]} accessibilityRole="button" accessibilityLabel="15 minutes longer">
              <Text style={s.stepText}>+</Text>
            </Pressable>
          </View>
          <Text style={s.sheetNote}>From 15 minutes to 6 hours. Shorter than that, Android bundles the nudges together anyway.</Text>
          <Pressable onPress={() => onSave(min)} style={s.saveBtn} accessibilityRole="button">
            <Text style={s.saveBtnText}>Save</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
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
  eyebrow: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 12, fontWeight: '600', color: C.inkSoft, textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 6 },
  mealRow: { gap: 8 },
  rowDivided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 12, marginTop: 12 },
  timeBtnOff: { borderColor: C.line },
  timeValOff: { color: C.inkSoft },
  fieldLabel: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 13, fontWeight: '600', color: C.inkSoft, marginBottom: 6 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  sheetOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.card, borderTopLeftRadius: Radius.xl, borderTopRightRadius: Radius.xl, padding: 22, paddingTop: 12, paddingBottom: 34, gap: 14, ...Shadow.md },
  sheetHandle: { width: 36, height: 4, borderRadius: 2, backgroundColor: C.line, alignSelf: 'center', marginBottom: 4 },
  sheetTitle: { fontFamily: Fonts?.displaySemi ?? 'system', fontSize: 19, color: C.inkStrong },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 22 },
  stepBtn: { width: 48, height: 48, borderRadius: 24, borderWidth: 1.5, borderColor: C.green, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 24, color: C.green, lineHeight: 28 },
  stepValue: { fontFamily: Fonts?.displaySemi ?? 'system', fontSize: 24, color: C.inkStrong, minWidth: 130, textAlign: 'center', fontVariant: ['tabular-nums'] },
  sheetNote: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft, lineHeight: 18, textAlign: 'center' },
  saveBtn: { backgroundColor: C.green, borderRadius: Radius.md, minHeight: 50, alignItems: 'center', justifyContent: 'center' },
  saveBtnText: { color: '#fff', fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15.5, fontWeight: '600' },
  dim: { opacity: 0.4 },
  chip: { paddingHorizontal: 16, minHeight: 40, justifyContent: 'center', borderWidth: 1, borderColor: C.cardBorder, backgroundColor: C.card },
  chipText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: C.ink },
  chipTextOn: { color: '#fff' },
  rangeRow: { flexDirection: 'row', gap: 16 },
  rangeItem: { flex: 1 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  toggleText: { flex: 1, gap: 3 },
  toggleTitle: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, fontWeight: '600', color: C.ink },
  toggleSub: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft, lineHeight: 17 },
  pausedNote: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft, marginTop: 10 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginVertical: 14 },

  timeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  timeLabel: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: C.inkSoft },
  timeBtn: { borderWidth: 1.5, borderColor: C.green, borderRadius: Radius.pill, paddingHorizontal: 14, paddingVertical: 8, minWidth: 100, minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  timeVal: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, fontWeight: '600', color: C.ink, fontVariant: ['tabular-nums'] },
  preview: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft, lineHeight: 17, marginTop: 12 },

  testBtn: { borderRadius: Radius.md, height: 46, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: C.green, marginTop: 4 },
  testBtnText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14.5, fontWeight: '600', color: C.green },
  testNote: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft, textAlign: 'center' },

  pressed: { opacity: 0.85 },
  footnote: { fontFamily: Fonts?.body ?? 'system', fontSize: 12, color: C.inkSoft, textAlign: 'center', lineHeight: 18, marginTop: 6 },
});
