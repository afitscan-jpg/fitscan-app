// src/components/keyboard-sheet.tsx
// The one way a bottom sheet with a text field is shown in this app.
//
// Wraps a Modal, draws the dimmed backdrop, and lifts the sheet by the
// keyboard's height, so the focused field and the sheet's Save button stay on
// screen. Sheets that size themselves (sheet-snap.ts) get the room that is
// actually left — `maxHeight` — through the render prop, so the list inside
// keeps scrolling rather than the sheet growing off the top. See lib/keyboard.ts
// for why the app-level keyboard mode cannot do this for a Modal.
//
//   <KeyboardSheet visible={open} onClose={close} onShown={() => nameRef.current?.focus()}>
//     {({ maxHeight, onFooterLayout, contentPaddingBottom }) => (
//       <View style={[s.sheet, { height: Math.min(snapH, maxHeight) }]}>
//         …header…
//         <ScrollView keyboardShouldPersistTaps="handled"
//                     contentContainerStyle={{ paddingBottom: contentPaddingBottom }}>…</ScrollView>
//         <View style={s.pinnedFooter} onLayout={onFooterLayout}>…</View>
//       </View>
//     )}
//   </KeyboardSheet>
//
// THE SHEET IS A PLAIN VIEW. The backdrop's tap-to-close layer sits BESIDE the
// sheet (behind it), never around it. Every sheet used to be
// <Pressable backdrop><Pressable sheet onPress={() => undefined}>…</Pressable>,
// the inner Pressable only there to stop taps reaching the backdrop. That put
// every sheet's list inside two touch responders: the Pressable claims the
// touch on finger-down and the list has to win it back on move. On the
// 2026-11-26 closed-test build the photo "Ready to log" list (5 foods, rows
// covered in −/+/×/inputs/"Report this estimate") would not scroll at all and
// items 4–5 were unreachable. A touch inside the sheet now bubbles up the
// sheet's own ancestors only (the backdrop is a sibling, not an ancestor), so
// blank space inside the sheet does not close it, a tap outside does, and the
// list owns its drag. The handle bar is decoration: there is no drag gesture.
//
// PINNED FOOTERS. A sheet's primary action is pinned over the bottom of its
// list (absolute, opaque), so the list must pad by the footer or its last row
// (the TOTAL) renders underneath it. c512b68 (2026-10-11) first fixed that in
// the photo "Ready to log" sheet by measuring the footer there; each sheet then
// re-did the same measurement and the first paint had nothing to pad by (the
// footer measures after the list lays out), which came back as the TOTAL under
// "Log all" on the 5693b8e device check. So the wrapper owns it now: pass
// `onFooterLayout` to the footer and `contentPaddingBottom` to the scroll
// content, and every sheet gets footer height + bottom safe-area inset + gap,
// with a sensible estimate before the footer has measured.
//
// FOCUSED FIELDS. useRevealFocusedField (below) keeps a focused text field in a
// sheet's list above the keyboard and the pinned footer — the last row's grams
// field in particular, which the keyboard used to cover.

import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import {
  type LayoutChangeEvent,
  Modal,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  type ScrollView,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useKeyboardHeight } from '@/lib/keyboard';
import { revealOffset } from '@/lib/sheet-snap';

export interface SheetFrame {
  /** Height a sheet may take right now: the window minus the keyboard, the
   *  top inset and a small gap. Cap a snap height with it. */
  maxHeight: number;
  keyboardHeight: number;
  /** Put on the pinned footer's `onLayout`. */
  onFooterLayout: (e: LayoutChangeEvent) => void;
  /** The footer's measured height (0 until it has laid out). */
  footerHeight: number;
  /** `paddingBottom` for the scroll content that sits under a pinned footer:
   *  footer height (an estimate before it has measured) + bottom safe-area
   *  inset + a gap, so the last row always clears the footer. */
  contentPaddingBottom: number;
}

type Props = {
  visible: boolean;
  onClose: () => void;
  /** Fires after the open animation — the right moment to focus a field. */
  onShown?: () => void;
  animationType?: 'slide' | 'fade' | 'none';
  /** The sheet itself: a plain View (never a Pressable around a list). */
  children: (frame: SheetFrame) => ReactNode;
};

const TOP_GAP = 8;
// Before the footer has measured: a 50 px button plus the footers' own paddings
// (10 above, 28–32 below). Over-estimating costs a little scroll room; under-
// estimating is the bug this exists to prevent.
const FOOTER_ESTIMATE = 92;
const FOOTER_GAP = 12;

export function KeyboardSheet({ visible, onClose, onShown, animationType = 'slide', children }: Props) {
  const keyboardHeight = useKeyboardHeight();
  const { height: winH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const maxHeight = Math.max(200, winH - keyboardHeight - insets.top - TOP_GAP);
  const [footerHeight, setFooterHeight] = useState(0);
  const onFooterLayout = useCallback((e: LayoutChangeEvent) => {
    setFooterHeight(Math.round(e.nativeEvent.layout.height));
  }, []);
  const contentPaddingBottom = (footerHeight || FOOTER_ESTIMATE) + insets.bottom + FOOTER_GAP;
  return (
    <Modal visible={visible} transparent animationType={animationType} onRequestClose={onClose} onShow={onShown}>
      <View style={[styles.backdrop, { paddingBottom: keyboardHeight }]}>
        {/* Tap-to-close: behind the sheet, beside it — never wrapping it. */}
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        {children({ maxHeight, keyboardHeight, onFooterLayout, footerHeight, contentPaddingBottom })}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // The dim every sheet used to draw for itself; the sheet sits at the bottom.
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
});

// ── Keep a focused field visible ─────────────────────────────────────────────
// Android scrolls a focused input into a ScrollView's frame, but before the
// keyboard has shrunk the sheet, and with no idea that the pinned footer covers
// the bottom of the frame — so the last row's field ended up under the
// keyboard or under "Log all". This measures the focused field against the
// list's content once the keyboard has resized the sheet (and when a field
// reports its own focus, for moving between fields with the keyboard up), and
// scrolls just enough to show it above the footer. A field outside this list
// fails the measurement and is left alone.
//
//   const reveal = useRevealFocusedField();          // in the screen, not the render prop
//   <ScrollView {...reveal.scrollProps} keyboardShouldPersistTaps="handled" …>
//     <TextInput ref={gramsRef} onFocus={() => reveal.onFieldFocus(gramsRef)} … />   // optional
//   <View style={s.footer} onLayout={(e) => { onFooterLayout(e); reveal.onFooterLayout(e); }}>

type Measurable = { measureLayout: View['measureLayout'] };

// The keyboard animates in and the sheet re-lays out after it; measure after both.
const SETTLE_MS = 120;
const FOCUS_SETTLE_MS = 320;

export function useRevealFocusedField() {
  const keyboardHeight = useKeyboardHeight();
  const scrollRef = useRef<ScrollView>(null);
  const innerViewRef = useRef<View>(null);
  const viewportH = useRef(0);
  const offsetY = useRef(0);
  const footerH = useRef(0);
  const focused = useRef<RefObject<Measurable | null> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reveal = useCallback(() => {
    const field = (TextInput.State.currentlyFocusedInput() as unknown as Measurable | null) ?? focused.current?.current;
    const inner = innerViewRef.current;
    if (!field || !inner) return;
    field.measureLayout(inner, (_x, y, _w, h) => {
      const target = revealOffset({
        fieldY: y, fieldH: h, offsetY: offsetY.current,
        viewportH: viewportH.current, footerOverlap: footerH.current,
      });
      if (target != null) scrollRef.current?.scrollTo({ y: target, animated: true });
    }, () => undefined);
  }, []);

  const schedule = useCallback((ms: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(reveal, ms);
  }, [reveal]);

  // The keyboard opening (or changing height) shrinks the sheet: re-check.
  useEffect(() => {
    if (keyboardHeight > 0) schedule(SETTLE_MS);
  }, [keyboardHeight, schedule]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const onFieldFocus = useCallback((ref: RefObject<Measurable | null>) => {
    focused.current = ref;
    schedule(FOCUS_SETTLE_MS);
  }, [schedule]);

  const onFooterLayout = useCallback((e: LayoutChangeEvent) => {
    footerH.current = e.nativeEvent.layout.height;
  }, []);

  const scrollProps = {
    ref: scrollRef,
    // RN types this prop as RefObject<View>; React's refs start null.
    innerViewRef: innerViewRef as RefObject<View>,
    onLayout: (e: LayoutChangeEvent) => { viewportH.current = e.nativeEvent.layout.height; },
    onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => { offsetY.current = e.nativeEvent.contentOffset.y; },
    scrollEventThrottle: 16,
  };
  return { scrollProps, onFieldFocus, onFooterLayout };
}
