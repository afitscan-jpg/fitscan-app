// src/components/share-day-card.tsx
// The 1080×1350 "Share my day" card, drawn from lib/share-day's model and
// LAYOUT. Rendered offscreen and captured by lib/share-day-capture.ts. Light
// theme by construction (every colour is a literal here, never a theme token
// that could flip), static (no animation on the share path), and shows only
// what the model holds: kcal, macros, meals with provenance pills, a footer.

import { View, Text, StyleSheet } from 'react-native';
import Svg, { Circle, Defs, LinearGradient as SvgLinearGradient, Stop } from 'react-native-svg';

import { BrandMark } from '@/components/brand/brand-mark';
import { Fonts } from '@/constants/theme';
import { CARD_H, CARD_W, LAYOUT, type PillTone, type ShareCardModel } from '@/lib/share-day';

// Light palette, pinned (mirrors theme.ts light values on 2026-10-20).
const L = {
  bg: '#FAF8F4', card: '#FFFFFF', line: 'rgba(74,58,34,0.09)',
  ink: '#16241D', inkSoft: '#5F6B64', inkFaint: '#A79F91',
  green: '#4C7C63', greenDeep: '#3A5E4B', greenFrom: '#5B9075', greenTint: '#E9ECE6',
  amberSoft: '#F4EDE0', amberInk: '#8A5E28',
  blueSoft: '#E9EFF3', blueInk: '#3A6EA5',
  track: 'rgba(74,58,34,0.06)',
};

const PILL: Record<PillTone, { bg: string; fg: string; border?: string }> = {
  measured:   { bg: L.greenTint, fg: L.greenDeep },
  calculated: { bg: L.blueSoft, fg: L.blueInk },
  estimate:   { bg: L.amberSoft, fg: L.amberInk },
  neutral:    { bg: L.card, fg: L.inkSoft, border: L.line },
};

const RING = LAYOUT.ring.size;      // 380
const RING_STROKE = 30;
const RING_R = RING / 2 - RING_STROKE / 2 - 10;
const RING_CIRC = 2 * Math.PI * RING_R;

export function ShareDayCard({ model }: { model: ShareCardModel }) {
  const offset = RING_CIRC * (1 - model.progress);
  const rowH = LAYOUT.list.rowHeight;
  return (
    <View style={s.card}>
      {/* header: mark top-left, date top-right */}
      <View style={[s.header, { top: LAYOUT.header.top, height: LAYOUT.header.height }]}>
        <View style={s.brandRow}>
          <BrandMark size={56} color={L.green} />
          <Text style={s.brandName}>Calibreta</Text>
        </View>
        <Text style={s.date}>{model.dateLabel}</Text>
      </View>

      {/* ring: same look as Home — sage gradient on a faint track, never red */}
      <View style={[s.ringWrap, { top: LAYOUT.ring.top, width: RING, height: RING }]}>
        <Svg width={RING} height={RING} viewBox={`0 0 ${RING} ${RING}`}>
          <Defs>
            <SvgLinearGradient id="shareRingGrad" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={L.greenFrom} />
              <Stop offset="0.55" stopColor={L.green} />
              <Stop offset="1" stopColor={L.greenDeep} />
            </SvgLinearGradient>
          </Defs>
          <Circle cx={RING / 2} cy={RING / 2} r={RING_R} fill="none" stroke={L.track} strokeWidth={RING_STROKE} />
          <Circle
            cx={RING / 2} cy={RING / 2} r={RING_R} fill="none"
            stroke="url(#shareRingGrad)" strokeWidth={RING_STROKE} strokeLinecap="round"
            strokeDasharray={RING_CIRC} strokeDashoffset={offset}
            transform={`rotate(-90 ${RING / 2} ${RING / 2})`}
          />
        </Svg>
        <View style={s.ringCenter}>
          <Text style={s.ringNum}>{model.eaten.toLocaleString()}</Text>
          <Text style={s.ringLabel}>{model.target > 0 ? `of ${model.target.toLocaleString()} kcal` : 'kcal'}</Text>
        </View>
      </View>

      {/* macros: three small numbers */}
      <View style={[s.macros, { top: LAYOUT.macros.top, height: LAYOUT.macros.height }]}>
        {([['protein', 'protein'], ['carbs', 'carbs'], ['fat', 'fat']] as const).map(([key, label]) => (
          <View key={key} style={s.macro}>
            <Text style={s.macroNum}>{model.macros[key]}g</Text>
            <Text style={s.macroLabel}>{label}</Text>
          </View>
        ))}
      </View>

      {/* meals: name · amount · kcal, with the provenance pill */}
      {model.rows.map((r, i) => {
        const pill = PILL[r.tone];
        return (
          <View key={`${r.name}-${i}`} style={[s.row, { top: LAYOUT.list.top + i * (rowH + LAYOUT.list.gap), height: rowH }]}>
            <Text style={s.rowName} numberOfLines={1}>{r.name}</Text>
            <Text style={s.rowDetail} numberOfLines={1}>{r.detail}</Text>
            <View style={[s.pill, { backgroundColor: pill.bg }, pill.border ? { borderWidth: 2, borderColor: pill.border } : null]}>
              <Text style={[s.pillText, { color: pill.fg }]}>{r.pill}</Text>
            </View>
          </View>
        );
      })}
      {model.moreCount > 0 ? (
        <Text style={[s.more, { top: LAYOUT.list.top + model.rows.length * (rowH + LAYOUT.list.gap) }]}>
          +{model.moreCount} more
        </Text>
      ) : null}

      {/* footer */}
      <View style={[s.footer, { height: LAYOUT.footer.height }]}>
        <Text style={s.footerLine}>{model.footer.line}</Text>
        <Text style={s.footerLink}>{model.footer.link}</Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: { width: CARD_W, height: CARD_H, backgroundColor: L.bg, overflow: 'hidden' },
  header: { position: 'absolute', left: LAYOUT.padX, right: LAYOUT.padX, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  brandName: { fontFamily: Fonts?.display ?? 'system', fontSize: 40, color: L.ink, letterSpacing: -0.5 },
  date: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 30, fontWeight: '600', color: L.inkSoft },

  ringWrap: { position: 'absolute', left: (CARD_W - RING) / 2, alignItems: 'center', justifyContent: 'center' },
  ringCenter: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center' },
  ringNum: { fontFamily: Fonts?.display ?? 'system', fontSize: 92, color: L.ink, letterSpacing: -2, fontVariant: ['tabular-nums'] },
  ringLabel: { fontFamily: Fonts?.body ?? 'system', fontSize: 30, color: L.inkSoft, marginTop: 2 },

  macros: { position: 'absolute', left: LAYOUT.padX, right: LAYOUT.padX, flexDirection: 'row', justifyContent: 'space-evenly', alignItems: 'center' },
  macro: { alignItems: 'center', gap: 2 },
  macroNum: { fontFamily: Fonts?.displaySemi ?? 'system', fontSize: 40, color: L.ink, fontVariant: ['tabular-nums'] },
  macroLabel: { fontFamily: Fonts?.body ?? 'system', fontSize: 24, color: L.inkSoft },

  row: {
    position: 'absolute', left: LAYOUT.padX, right: LAYOUT.padX,
    flexDirection: 'row', alignItems: 'center', gap: 16,
    backgroundColor: L.card, borderRadius: 18, paddingHorizontal: 22, borderWidth: 2, borderColor: L.line,
  },
  rowName: { flex: 1, fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 27, fontWeight: '600', color: L.ink },
  rowDetail: { fontFamily: Fonts?.body ?? 'system', fontSize: 24, color: L.inkSoft, fontVariant: ['tabular-nums'] },
  pill: { borderRadius: 999, paddingHorizontal: 16, paddingVertical: 6 },
  pillText: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 21, fontWeight: '600' },
  more: { position: 'absolute', left: LAYOUT.padX, right: LAYOUT.padX, height: LAYOUT.more.height, fontFamily: Fonts?.body ?? 'system', fontSize: 24, color: L.inkSoft, textAlign: 'center', lineHeight: LAYOUT.more.height },

  footer: { position: 'absolute', left: LAYOUT.padX, right: LAYOUT.padX, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 6, borderTopWidth: 2, borderTopColor: L.line },
  footerLine: { fontFamily: Fonts?.display ?? 'system', fontSize: 32, color: L.ink, letterSpacing: -0.3 },
  footerLink: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 24, fontWeight: '600', color: L.green },
});
