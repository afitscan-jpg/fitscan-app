// src/components/source-sheet.tsx
// Tapping a logged item's badge: where its number came from, the exact credit
// line, and the portion it was worked out on. Read-only and static.

import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';

import { C, Fonts, Radius, Shadow } from '@/constants/theme';
import { sourceName } from '@/lib/sources';

export interface SourceSheetItem {
  name: string;
  badge: string;
  source?: string | null;
  attribution?: string | null;
  qty: number;
  unit: string;
  grams: number | null;
}

export function SourceSheet({ item, onClose }: { item: SourceSheetItem | null; onClose: () => void }) {
  const portion = item ? `${item.qty} ${item.unit}${item.grams != null ? ` · ${Math.round(item.grams)} g` : ''}` : '';
  const from = item ? (sourceName(item.source) ?? (item.source ? item.source.toUpperCase() : null)) : null;
  return (
    <Modal visible={item !== null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.overlay} onPress={onClose}>
        <Pressable style={s.sheet} onPress={() => undefined}>
          <View style={s.handle} />
          {item ? (
            <>
              <Text style={s.title} numberOfLines={2}>{item.name}</Text>
              <Text style={s.badge}>{item.badge}</Text>
              <View style={s.rowGap}>
                <Text style={s.label}>Source</Text>
                <Text style={s.value}>{from ?? 'Not from a published table (see the badge)'}</Text>
              </View>
              <View style={s.rowGap}>
                <Text style={s.label}>Portion used</Text>
                <Text style={s.value}>{portion}</Text>
              </View>
              {item.attribution ? (
                <View style={s.rowGap}>
                  <Text style={s.label}>Credit</Text>
                  <Text style={s.credit} selectable>{item.attribution}</Text>
                </View>
              ) : null}
              <Pressable onPress={() => { onClose(); router.push('/data-sources' as never); }} hitSlop={8} accessibilityRole="link">
                <Text style={s.link}>All data sources</Text>
              </Pressable>
            </>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.card, borderTopLeftRadius: Radius.xl, borderTopRightRadius: Radius.xl, padding: 22, paddingTop: 12, paddingBottom: 32, gap: 12, ...Shadow.md },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: C.line, alignSelf: 'center', marginBottom: 4 },
  title: { fontFamily: Fonts?.displaySemi ?? 'system', fontSize: 18, color: C.inkStrong },
  badge: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 13.5, fontWeight: '600', color: C.greenInk },
  rowGap: { gap: 2 },
  label: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 12, fontWeight: '600', color: C.inkSoft, textTransform: 'uppercase', letterSpacing: 0.5 },
  value: { fontFamily: Fonts?.body ?? 'system', fontSize: 14.5, color: C.ink },
  credit: { fontFamily: Fonts?.body ?? 'system', fontSize: 13, color: C.ink, lineHeight: 18 },
  link: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: C.green, marginTop: 4 },
});
