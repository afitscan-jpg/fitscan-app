// src/app/data-sources.tsx — Settings → Data sources.
// Every source a number can come from, with its exact credit line, and what each
// badge means. The list comes from GET /sources (IFCT appears only once the
// server enables it); a built-in list is shown if the server cannot be reached.

import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AmbientBackground } from '@/components/ambient-background';
import { Icon } from '@/components/Icon';
import { C, Fonts, Radius, Shadow } from '@/constants/theme';
import { badgeMeanings, FALLBACK_SOURCES, fetchSources, type DataSource } from '@/lib/sources';

export default function DataSourcesScreen() {
  const [sources, setSources] = useState<DataSource[]>(FALLBACK_SOURCES);

  useEffect(() => {
    let alive = true;
    fetchSources().then((s) => { if (alive) setSources(s); });
    return () => { alive = false; };
  }, []);

  return (
    <View style={s.root}>
      <AmbientBackground />
      <SafeAreaView style={s.flex} edges={['top']}>
        <View style={s.header}>
          <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Go back" style={s.backBtn} hitSlop={8}>
            <Icon name="chevL" color={C.ink} size={20} strokeWidth={2} />
          </Pressable>
          <Text style={s.title}>Data sources</Text>
          <View style={s.backBtn} />
        </View>
        <ScrollView style={s.flex} contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
          <Text style={s.intro}>
            Every number in Calibreta comes from one of these sources, and the badge on each food says which.
            Two sources are never blended into one number.
          </Text>

          <Text style={s.eyebrow}>What the badges mean</Text>
          <View style={s.card}>
            {badgeMeanings(sources).map((b, i) => (
              <View key={b.badge} style={[s.badgeRow, i > 0 && s.divided]}>
                <Text style={s.badgeName}>{b.badge}</Text>
                <Text style={s.badgeMeaning}>{b.meaning}</Text>
              </View>
            ))}
          </View>

          <Text style={s.eyebrow}>Sources and credits</Text>
          {sources.map((src) => (
            <View key={src.key} style={s.card}>
              <Text style={s.srcName}>{src.name}</Text>
              <Text style={s.srcLicence}>{src.licence} · badge “{src.badge}”</Text>
              <Text style={s.srcCredit} selectable>{src.attribution}</Text>
              <Pressable onPress={() => Linking.openURL(src.url)} hitSlop={6} accessibilityRole="link">
                <Text style={s.link}>{src.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</Text>
              </Pressable>
            </View>
          ))}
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
  intro: { fontFamily: Fonts?.body ?? 'system', fontSize: 13.5, color: C.inkSoft, lineHeight: 19 },
  eyebrow: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 12, fontWeight: '600', color: C.inkSoft, textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 8 },
  card: { backgroundColor: C.card, borderRadius: Radius.xl, padding: 16, gap: 6, ...Shadow.sm },
  badgeRow: { gap: 3, paddingVertical: 4 },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 10, marginTop: 4 },
  badgeName: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 14, fontWeight: '600', color: C.ink },
  badgeMeaning: { fontFamily: Fonts?.body ?? 'system', fontSize: 13, color: C.inkSoft, lineHeight: 18 },
  srcName: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 15, fontWeight: '600', color: C.ink },
  srcLicence: { fontFamily: Fonts?.body ?? 'system', fontSize: 12.5, color: C.inkSoft },
  srcCredit: { fontFamily: Fonts?.body ?? 'system', fontSize: 13, color: C.ink, lineHeight: 18 },
  link: { fontFamily: Fonts?.bodySemi ?? 'system', fontSize: 13, fontWeight: '600', color: C.green, marginTop: 2 },
});
