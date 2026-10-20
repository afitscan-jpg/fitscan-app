// src/components/keyboard-sheet.tsx
// The one way a bottom sheet with a text field is shown in this app.
//
// Wraps a Modal and lifts everything inside it by the keyboard's height, so the
// focused field and the sheet's Save button stay on screen. Sheets that size
// themselves (sheet-snap.ts) get the room that is actually left — `maxHeight`
// — through the render prop, so the list inside keeps scrolling rather than
// the sheet growing off the top. See lib/keyboard.ts for why the app-level
// keyboard mode cannot do this for a Modal.
//
//   <KeyboardSheet visible={open} onClose={close} onShown={() => nameRef.current?.focus()}>
//     {({ maxHeight, onFooterLayout, footerHeight, contentPaddingBottom }) => (
//       <Pressable style={s.overlay} onPress={close}>
//         <Pressable style={[s.sheet, { height: Math.min(snapH, maxHeight) }]}>
//           …header…
//           <ScrollView contentContainerStyle={{ paddingBottom: contentPaddingBottom }}>…</ScrollView>
//           <View style={s.pinnedFooter} onLayout={onFooterLayout}>…</View>
//         </Pressable>
//       </Pressable>
//     )}
//   </KeyboardSheet>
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
// The child still draws its own backdrop and sheet (every sheet in the app
// already does), so adopting this is a wrapper change, not a rewrite.

import { type ReactNode, useCallback, useState } from 'react';
import { type LayoutChangeEvent, Modal, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useKeyboardHeight } from '@/lib/keyboard';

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
      <View style={[styles.lift, { paddingBottom: keyboardHeight }]}>
        {children({ maxHeight, keyboardHeight, onFooterLayout, footerHeight, contentPaddingBottom })}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // The backdrop colour comes from the child's own overlay; this only lifts.
  lift: { flex: 1 },
});
