// src/components/report-estimate-sheet.tsx
// The "Report this estimate" sheet: reason chips, an optional note, Send. Shown
// from any AI-estimated row (text-log card, photo sheet). On success it shows a
// thank-you toast and closes; a refusal (10 a day) or failure is shown as the
// server said it, with the sheet left open so nothing typed is lost.
//
// The form lives in an inner component mounted only while a target is set, so
// each open starts clean without resetting state in an effect.

import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { AnimatedPressable } from '@/components/animated-pressable';
import { KeyboardSheet } from '@/components/keyboard-sheet';
import { SelectChip } from '@/components/motion/select-chip';
import { useToast } from '@/components/toast';
import { C, Fonts, Radius, Shadow } from '@/constants/theme';
import { RequestRefusedError, TimeoutError } from '@/lib/api';
import { REPORT_REASONS, reportEstimate, type ReportReason } from '@/lib/report';

export interface ReportTarget {
  surface: 'text' | 'photo';
  logId: string | null;
  itemName: string;
  itemKcal: number | null;
  provenance: string;
}

const MAX_NOTE = 500;

export function ReportEstimateSheet({ target, onClose }: { target: ReportTarget | null; onClose: () => void }) {
  return (
    <KeyboardSheet visible={target !== null} onClose={onClose}>
      {({ maxHeight }) => (
        <Pressable style={s.overlay} onPress={onClose}>
          <Pressable style={[s.sheet, { maxHeight }]} onPress={() => undefined}>
            {target ? <ReportForm target={target} onClose={onClose} /> : null}
          </Pressable>
        </Pressable>
      )}
    </KeyboardSheet>
  );
}

function ReportForm({ target, onClose }: { target: ReportTarget; onClose: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    if (!reason || busy) return;
    setBusy(true);
    setError(null);
    try {
      await reportEstimate({
        reason, note, logId: target.logId, itemName: target.itemName,
        itemKcal: target.itemKcal, provenance: target.provenance, surface: target.surface,
      });
      toast('Thanks — we’ll check that estimate.');
      onClose();
    } catch (e) {
      if (e instanceof RequestRefusedError) setError(e.message);          // 10 a day, in the server's words
      else if (e instanceof TimeoutError || e instanceof TypeError) setError('No connection — check your network and try again.');
      else setError("Couldn’t send that report — please try again.");
    } finally {
      setBusy(false);
    }
  }

  const kcal = target.itemKcal != null ? ` · ≈${target.itemKcal} kcal` : '';

  return (
    <View>
      <View style={s.handle} />
      <View style={s.headerRow}>
        <Text style={s.title}>Report this estimate</Text>
        <Pressable onPress={onClose} hitSlop={12} style={s.closeBtn} accessibilityLabel="Close">
          <Text style={s.closeTxt}>×</Text>
        </Pressable>
      </View>
      <Text style={s.subtitle} numberOfLines={2}>{target.itemName}{kcal}</Text>
      <Text style={s.lede}>What looks wrong? This goes to us, not to your diary.</Text>

      <View style={s.chips}>
        {REPORT_REASONS.map((r) => {
          const on = reason === r.key;
          return (
            <SelectChip key={r.key} selected={on} onPress={() => setReason(r.key)} disabled={busy} style={s.chip} radius={Radius.pill}>
              <Text style={[s.chipText, on && s.chipTextOn]}>{r.label}</Text>
            </SelectChip>
          );
        })}
      </View>

      <TextInput
        style={s.note}
        value={note}
        onChangeText={setNote}
        placeholder="Anything that helps (optional)"
        placeholderTextColor={C.inkFaint}
        multiline
        maxLength={MAX_NOTE}
        editable={!busy}
        accessibilityLabel="Note"
      />

      {error ? <Text style={s.error}>{error}</Text> : null}

      <AnimatedPressable style={s.primary} disabledOpacity={0.4} onPress={send} disabled={!reason || busy} accessibilityRole="button">
        <Text style={s.primaryText}>{busy ? 'Sending…' : 'Send report'}</Text>
      </AnimatedPressable>
      <Pressable onPress={onClose} style={s.secondary} hitSlop={8} disabled={busy}>
        <Text style={s.secondaryText}>Cancel</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: C.card, borderTopLeftRadius: Radius.xl, borderTopRightRadius: Radius.xl,
    paddingHorizontal: 22, paddingTop: 12, paddingBottom: 28, ...Shadow.md,
  },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: C.line, alignSelf: 'center', marginBottom: 14 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontFamily: Fonts?.displaySemi ?? 'system', fontSize: 18, color: C.inkStrong, letterSpacing: -0.2 },
  closeBtn: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  closeTxt: { fontSize: 22, color: C.inkSoft, lineHeight: 24 },
  subtitle: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: C.ink, marginTop: 4 },
  lede: { fontFamily: Fonts?.body ?? 'system', fontSize: 13.5, color: C.inkSoft, lineHeight: 19, marginTop: 4, marginBottom: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: Radius.pill, borderWidth: 1, borderColor: C.line, backgroundColor: C.card },
  chipText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 13.5, fontWeight: '600', color: C.ink },
  chipTextOn: { color: '#fff' },
  note: {
    minHeight: 64, maxHeight: 120, borderWidth: 1, borderColor: C.line, borderRadius: Radius.md,
    paddingHorizontal: 12, paddingVertical: 10, fontFamily: Fonts?.body ?? 'system', fontSize: 14.5,
    color: C.ink, textAlignVertical: 'top', backgroundColor: C.bg,
  },
  error: { fontFamily: Fonts?.body ?? 'system', fontSize: 13, color: C.amberInk, marginTop: 10, lineHeight: 18 },
  primary: { marginTop: 14, backgroundColor: C.green, borderRadius: Radius.md, height: 50, alignItems: 'center', justifyContent: 'center', ...Shadow.md },
  primaryText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15.5, fontWeight: '600', color: '#fff' },
  secondary: { height: 44, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  secondaryText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14.5, fontWeight: '600', color: C.inkSoft },
});
