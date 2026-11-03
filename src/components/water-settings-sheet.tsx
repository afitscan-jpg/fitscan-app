// src/components/water-settings-sheet.tsx
// Tap the hydration card (or its ✎): the daily goal (4–20 glasses) and the glass
// size one "+" adds (150/200/250/300/500 ml, or a custom 50–1000). The line on
// top reads "12 glasses · 3 L". Saved on the profile (migration_037).

import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { KeyboardSheet } from '@/components/keyboard-sheet';
import { SelectChip } from '@/components/motion/select-chip';
import { C, Fonts, Radius, Shadow } from '@/constants/theme';
import {
  GLASS_PRESETS_ML, WATER_GOAL_MAX, WATER_GOAL_MIN, goalSummary, validCustomGlass, type WaterSettings,
} from '@/lib/water';

export function WaterSettingsSheet({ visible, initial, onClose, onSave }: {
  visible: boolean;
  initial: WaterSettings;
  onClose: () => void;
  /** Persist; resolve on success, throw to show the error and keep the sheet open. */
  onSave: (s: WaterSettings) => Promise<void>;
}) {
  const insets = useSafeAreaInsets();
  const isPreset = (GLASS_PRESETS_ML as readonly number[]).includes(initial.glassMl);
  const [goal, setGoal] = useState(initial.goalGlasses);
  const [preset, setPreset] = useState<number | 'custom'>(isPreset ? initial.glassMl : 'custom');
  const [customText, setCustomText] = useState(isPreset ? '' : String(initial.glassMl));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const glassMl = preset === 'custom' ? validCustomGlass(customText) : preset;
  const ready = glassMl !== null && !saving;

  async function save() {
    if (glassMl === null) return;
    setSaving(true);
    setError(null);
    try {
      await onSave({ goalGlasses: goal, glassMl });
      onClose();
    } catch {
      setError("Couldn't save — check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <KeyboardSheet visible={visible} onClose={onClose}>
      {({ maxHeight }) => (
        <Pressable style={s.overlay} onPress={onClose}>
          <Pressable style={[s.sheet, { maxHeight, paddingBottom: 20 + insets.bottom }]} onPress={() => undefined}>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.body}>
              <View style={s.handle} />
              <Text style={s.title}>Water goal</Text>
              <Text style={s.summary} accessibilityLiveRegion="polite">
                {glassMl !== null ? goalSummary({ goalGlasses: goal, glassMl }) : `${goal} glasses`}
              </Text>

              <Text style={s.label}>Glasses a day</Text>
              <View style={s.stepper}>
                <Pressable onPress={() => setGoal((g) => Math.max(WATER_GOAL_MIN, g - 1))} disabled={goal <= WATER_GOAL_MIN}
                  style={[s.stepBtn, goal <= WATER_GOAL_MIN && s.dim]} accessibilityRole="button" accessibilityLabel="One glass fewer" hitSlop={6}>
                  <Text style={s.stepText}>−</Text>
                </Pressable>
                <Text style={s.goal} accessibilityRole="adjustable" accessibilityValue={{ min: WATER_GOAL_MIN, max: WATER_GOAL_MAX, now: goal }}>{goal}</Text>
                <Pressable onPress={() => setGoal((g) => Math.min(WATER_GOAL_MAX, g + 1))} disabled={goal >= WATER_GOAL_MAX}
                  style={[s.stepBtn, goal >= WATER_GOAL_MAX && s.dim]} accessibilityRole="button" accessibilityLabel="One glass more" hitSlop={6}>
                  <Text style={s.stepText}>+</Text>
                </Pressable>
              </View>

              <Text style={s.label}>One glass is</Text>
              <View style={s.chips}>
                {GLASS_PRESETS_ML.map((ml) => (
                  <SelectChip key={ml} selected={preset === ml} onPress={() => setPreset(ml)} style={s.chip} radius={Radius.pill}
                    accessibilityLabel={`${ml} millilitres`}>
                    <Text style={[s.chipText, preset === ml && s.chipTextOn]}>{ml} ml</Text>
                  </SelectChip>
                ))}
                <SelectChip selected={preset === 'custom'} onPress={() => setPreset('custom')} style={s.chip} radius={Radius.pill}>
                  <Text style={[s.chipText, preset === 'custom' && s.chipTextOn]}>Custom</Text>
                </SelectChip>
              </View>
              {preset === 'custom' ? (
                <View style={s.customRow}>
                  <TextInput style={s.input} value={customText} onChangeText={setCustomText} keyboardType="number-pad"
                    placeholder="e.g. 330" placeholderTextColor={C.inkFaint} maxLength={4} autoFocus accessibilityLabel="Custom glass size in millilitres" />
                  <Text style={s.unit}>ml</Text>
                  {customText && glassMl === null ? <Text style={s.hint}>50–1000 ml</Text> : null}
                </View>
              ) : null}

              <Text style={s.note}>Tap + on the card to add one glass. Hold + to undo the last one.</Text>
              {error ? <Text style={s.error}>{error}</Text> : null}
              <Pressable onPress={save} disabled={!ready} style={[s.primary, !ready && s.dim]} accessibilityRole="button">
                {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>Save</Text>}
              </Pressable>
            </ScrollView>
          </Pressable>
        </Pressable>
      )}
    </KeyboardSheet>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.card, borderTopLeftRadius: Radius.xl, borderTopRightRadius: Radius.xl, ...Shadow.md },
  body: { padding: 22, paddingTop: 12, gap: 10 },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: C.line, alignSelf: 'center', marginBottom: 6 },
  title: { fontFamily: Fonts?.displaySemi ?? 'system', fontSize: 19, color: C.inkStrong },
  summary: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, fontWeight: '600', color: C.waterBlueInk, fontVariant: ['tabular-nums'] },
  label: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 12, fontWeight: '600', color: C.inkSoft, textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 8 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  stepBtn: { width: 44, height: 44, borderRadius: 22, borderWidth: 1.5, borderColor: C.waterBlueInk, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 22, color: C.waterBlueInk, lineHeight: 26 },
  goal: { fontFamily: Fonts?.displaySemi ?? 'system', fontSize: 28, color: C.inkStrong, minWidth: 40, textAlign: 'center', fontVariant: ['tabular-nums'] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 14, minHeight: 40, justifyContent: 'center', borderWidth: 1, borderColor: C.cardBorder, backgroundColor: C.card },
  chipText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: C.ink },
  chipTextOn: { color: '#fff' },
  customRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 16, color: C.ink, borderWidth: 1, borderColor: C.cardBorder, borderRadius: Radius.sm, paddingHorizontal: 12, minWidth: 96, minHeight: 44 },
  unit: { fontFamily: Fonts?.body ?? 'system', fontSize: 14, color: C.inkSoft },
  hint: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.amberInk },
  note: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft, lineHeight: 18, marginTop: 6 },
  error: { fontFamily: Fonts?.body ?? 'system', fontSize: 13, color: C.amberInk },
  primary: { backgroundColor: C.green, borderRadius: Radius.md, minHeight: 50, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  primaryText: { color: '#fff', fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15.5, fontWeight: '600' },
  dim: { opacity: 0.45 },
});
