import { type BarcodeScanningResult, CameraView, useCameraPermissions } from 'expo-camera';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Reanimated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { C, Fonts, Spacing } from '@/constants/theme';
import { RETAIL_BARCODE_TYPES, validRetailBarcode } from '@/lib/barcode';
import { fetchScan, formatDiag } from '@/lib/scan';
import { logSuccess } from '@/lib/feedback';
import { scanResultStore } from '@/lib/scan-result-store';

type ScanState = 'idle' | 'loading' | 'error';

// m17: per-scan diagnostics are for development. In a release build these
// printed every barcode a user scanned, and every request URL, to the device log.
const devLog: typeof console.log = __DEV__ ? console.log : () => {};
const devWarn: typeof console.warn = __DEV__ ? console.warn : () => {};

const OVERLAY_COLOR = 'rgba(0,0,0,0.55)';
const RETICLE_SIZE = 260;
// C2: how long the camera may sit live with zero decodes before we say something.
// Long enough not to nag while someone is still lining up the label.
const NO_DECODE_MS = 8000;
const CORNER = 24;
const CORNER_W = 3;

export default function ScanScreen() {
  const [permission, requestPermission] = useCameraPermissions();
  const [scanState, setScanState] = useState<ScanState>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const isBusy = useRef(false);
  // C2: has the decoder produced ANY event this session, and should we hint?
  const [noDecode, setNoDecode] = useState(false);
  const sawDecode = useRef(false);

  // Ask for camera access as soon as Scan opens. Fresh installs (e.g. after a
  // re-signed APK) land here with permission 'undetermined' and, without this,
  // nothing ever prompts — the screen just sits with no camera feed. If access
  // was permanently denied (canAskAgain=false) we skip the prompt and fall
  // through to the Settings deep-link in the denied state below.
  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) {
      requestPermission();
    }
  }, [permission, requestPermission]);

  // BARCODE motion: a sweep line runs down the reticle while scanning, and the
  // corners pulse while a scanned code is being looked up. Reduced-motion → still.
  const reduced = useReducedMotion();
  const sweep = useSharedValue(0);
  const pulse = useSharedValue(1);
  useEffect(() => {
    if (reduced) return;
    sweep.value = withRepeat(withTiming(1, { duration: 2000, easing: Easing.inOut(Easing.quad) }), -1, true);
  }, [reduced, sweep]);
  useEffect(() => {
    if (reduced) { pulse.value = 1; return; }
    pulse.value = scanState === 'loading'
      ? withRepeat(withTiming(0.35, { duration: 600, easing: Easing.inOut(Easing.quad) }), -1, true)
      : withTiming(1, { duration: 200 });
  }, [scanState, reduced, pulse]);
  const sweepStyle = useAnimatedStyle(() => ({ transform: [{ translateY: sweep.value * (RETICLE_SIZE - 3) }] }));
  const cornerPulseStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));

  // Reset state whenever this screen comes back into focus.
  useFocusEffect(
    useCallback(() => {
      isBusy.current = false;
      setScanState('idle');
      setErrorMsg(null);
      setNoDecode(false);
      sawDecode.current = false;
    }, []),
  );

  // ── C2: camera/decoder health ──────────────────────────────────────────────
  // "It didn't work" splits into two very different failures: the camera never
  // decoded anything, or the decode was fine and the lookup failed. Without this
  // they look identical from the user's side. If the camera has been live for
  // NO_DECODE_MS with zero decode events, we say so and log `no_decode` — which
  // tells a field report which half to look at.
  useEffect(() => {
    if (scanState !== 'idle') return;
    const t = setTimeout(() => {
      if (!sawDecode.current) {
        setNoDecode(true);
        devLog('[scan]', JSON.stringify({
          event: 'no_decode', after_ms: NO_DECODE_MS, phase: 'idle',
        }));
      }
    }, NO_DECODE_MS);
    return () => clearTimeout(t);
  }, [scanState]);

  const handleBarcode = useCallback(async (scan: BarcodeScanningResult) => {
    sawDecode.current = true;      // C2: the decoder is alive — clear the hint
    setNoDecode(false);
    if (isBusy.current) return;
    // Only a real retail barcode (right symbology, length and GS1 check digit)
    // goes to the server. A damaged read is dropped and the camera keeps going.
    const code = validRetailBarcode(scan.data, scan.type);
    if (!code) {
      devLog('[Scanner] dropped read:', scan.data, '| type:', scan.type);
      return;
    }
    isBusy.current = true;
    setScanState('loading');
    setErrorMsg(null);

    devLog('[Scanner] barcode detected:', scan.data, '| type:', scan.type);

    const apiUrl = process.env.EXPO_PUBLIC_API_URL;
    if (!apiUrl) {
      devWarn('[Scanner] EXPO_PUBLIC_API_URL is not set — set it in .env and restart to enable scanning');
      setErrorMsg("Scanning isn't available right now — please try again later.");
      setScanState('error');
      isBusy.current = false;
      return;
    }

    devLog('[Scanner] → GET', `${apiUrl}/scan/${code}`);

    try {
      const outcome = await fetchScan(code);
      // C1: ONE structured line per scan, always, whatever the outcome — in
      // release builds too (logcat tag ReactNativeJS), so a field report is one
      // `adb logcat | grep '\[scan\]'` away. Barcode, status, OFF status and
      // timing only: nothing about the user.
      console.info('[scan]', formatDiag(outcome.diag));
      // Every outcome carries its diag to the result screen — the screens that
      // need it most are the ones with no result to show.
      scanResultStore.setDiag(outcome.diag);

      if (outcome.kind === 'ok') {
        logSuccess();
        scanResultStore.set(outcome.data);
        router.push({ pathname: '/scanner/result', params: { outcome: 'ok' } });
      } else if (outcome.kind === 'not_found') {
        router.push({ pathname: '/scanner/result', params: { outcome: 'not_found' } });
      } else if (outcome.kind === 'unavailable') {
        // Reachability problem, not a missing product — keep the copy temporary.
        router.push({ pathname: '/scanner/result', params: { outcome: 'unavailable' } });
      } else if (outcome.kind === 'auth') {
        // The backend rejected the session after a refresh and retry. Say so —
        // "try the scan again" would be the wrong advice.
        router.push({ pathname: '/scanner/result', params: { outcome: 'auth' } });
      } else if (outcome.kind === 'upstream_error') {
        setErrorMsg('Server error — please try again.');
        setScanState('error');
        isBusy.current = false;
      } else {
        setErrorMsg('Barcode not recognised — try another.');
        setScanState('error');
        isBusy.current = false;
      }
    } catch (e) {
      console.error('[Scanner] fetch error:', e);
      setErrorMsg('Something went wrong — try again.');
      setScanState('error');
      isBusy.current = false;
    }
  }, []);

  const retry = useCallback(() => {
    setScanState('idle');
    setErrorMsg(null);
    isBusy.current = false;
  }, []);

  // ── Permission: still loading ──────────────────────────────────────────────
  if (!permission) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={C.green} />
      </View>
    );
  }

  // ── Permission: denied ─────────────────────────────────────────────────────
  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.center}>
        <Text style={styles.permTitle}>Calibreta needs camera access</Text>
        <Text style={styles.permBody}>
          {permission.canAskAgain
            ? 'Allow the camera so you can scan product barcodes.'
            : 'Camera access is turned off. Turn it on in Settings to scan barcodes.'}
        </Text>
        {permission.canAskAgain ? (
          <Pressable style={styles.permBtn} onPress={requestPermission}>
            <Text style={styles.permBtnText}>Allow camera</Text>
          </Pressable>
        ) : (
          <Pressable style={styles.permBtn} onPress={() => Linking.openSettings()}>
            <Text style={styles.permBtnText}>Open settings</Text>
          </Pressable>
        )}
      </SafeAreaView>
    );
  }

  // ── Camera ─────────────────────────────────────────────────────────────────
  return (
    <View style={StyleSheet.absoluteFill}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{
          barcodeTypes: [...RETAIL_BARCODE_TYPES],
        }}
        onBarcodeScanned={scanState === 'idle' ? handleBarcode : undefined}
      />

      {/* Semi-transparent overlay with rectangular cut-out for the reticle */}
      <View style={styles.overlay} pointerEvents="none">
        <View style={styles.topFade} />
        <View style={styles.middleRow}>
          <View style={styles.sideFade} />
          <View style={styles.reticle}>
            <Reanimated.View style={[StyleSheet.absoluteFill, cornerPulseStyle]}>
              <View style={[styles.corner, styles.tl]} />
              <View style={[styles.corner, styles.tr]} />
              <View style={[styles.corner, styles.bl]} />
              <View style={[styles.corner, styles.br]} />
            </Reanimated.View>
            {scanState !== 'error' && (
              <Reanimated.View style={[styles.scanLine, sweepStyle]} />
            )}
          </View>
          <View style={styles.sideFade} />
        </View>
        <View style={styles.bottomFade} />
      </View>

      {/* Status / feedback strip at the bottom */}
      <SafeAreaView style={styles.statusWrap} edges={['bottom']}>
        {scanState === 'idle' && (
          // C2: after NO_DECODE_MS with no decode event, swap the generic prompt
          // for an actionable one. It also distinguishes the two failure halves
          // in a field report: this hint means the camera never read anything.
          <Text style={styles.hint}>
            {noDecode
              ? 'Hold steady, fill the frame with the barcode'
              : 'Point at a barcode'}
          </Text>
        )}

        {scanState === 'loading' && (
          <View style={styles.row}>
            <ActivityIndicator color="#fff" size="small" />
            <Text style={styles.hint}>Looking up product…</Text>
          </View>
        )}

        {scanState === 'error' && errorMsg && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
            <Pressable onPress={retry} hitSlop={8}>
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        )}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.bg,
    gap: Spacing.three,
    paddingHorizontal: Spacing.four,
  },
  permTitle: {
    fontFamily: Fonts?.bodySemi ?? 'system',
    fontSize: 20,
    fontWeight: '600',
    color: C.ink,
    textAlign: 'center',
  },
  permBody: {
    fontFamily: Fonts?.body ?? 'system',
    fontSize: 15,
    color: C.inkSoft,
    textAlign: 'center',
    lineHeight: 22,
  },
  permBtn: {
    backgroundColor: C.green,
    borderRadius: 12,
    paddingHorizontal: Spacing.four,
    paddingVertical: 12,
    marginTop: Spacing.two,
  },
  permBtnText: {
    fontFamily: Fonts?.bodySemi ?? 'system',
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },

  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  topFade: { flex: 1, backgroundColor: OVERLAY_COLOR },
  middleRow: { flexDirection: 'row', height: RETICLE_SIZE },
  sideFade: { flex: 1, backgroundColor: OVERLAY_COLOR },
  bottomFade: { flex: 1.5, backgroundColor: OVERLAY_COLOR },
  reticle: { width: RETICLE_SIZE, height: RETICLE_SIZE },
  scanLine: {
    position: 'absolute',
    left: 6,
    right: 6,
    top: 0,
    height: 2,
    borderRadius: 2,
    backgroundColor: C.mint,
    opacity: 0.9,
  },

  corner: {
    position: 'absolute',
    width: CORNER,
    height: CORNER,
    borderColor: '#fff',
  },
  tl: { top: 0, left: 0, borderTopWidth: CORNER_W, borderLeftWidth: CORNER_W },
  tr: { top: 0, right: 0, borderTopWidth: CORNER_W, borderRightWidth: CORNER_W },
  bl: { bottom: 0, left: 0, borderBottomWidth: CORNER_W, borderLeftWidth: CORNER_W },
  br: { bottom: 0, right: 0, borderBottomWidth: CORNER_W, borderRightWidth: CORNER_W },

  statusWrap: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingBottom: Spacing.five,
    gap: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  hint: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '500',
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  errorBox: {
    backgroundColor: 'rgba(0,0,0,0.72)',
    borderRadius: 12,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    alignItems: 'center',
    gap: 4,
    marginHorizontal: Spacing.four,
  },
  errorText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '500',
    textAlign: 'center',
  },
  retryText: {
    color: '#4DA3FF',
    fontSize: 14,
    fontWeight: '600',
  },
});
