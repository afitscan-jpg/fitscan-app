// src/lib/sheet-snap.ts
// Snap heights for a bottom sheet whose content varies (the photo "Ready to log"
// sheet: 1 to 6+ items plus a TOTAL). Pure, so it can be checked offline.
//
// WHY A DEFINITE HEIGHT. The sheet used to be `maxHeight: 82%` with a
// `flexShrink: 1, minHeight: 0` scroll region. That is the textbook answer and it
// held on most phones — but on the audit-fix-2 device build, three items plus
// the TOTAL left the ScrollView at its full content height, the sheet taller
// than its cap, and the TOTAL hidden under the pinned "Log all" with nothing to
// scroll. Yoga's max-constraint-with-auto-height shrink is exactly the case that
// has to be trusted blind. A measured, definite `height` is not: with it, the
// scroll region is `flex: 1`, which always resolves to a real box.

/** Fractions of the window height the sheet may occupy, smallest first. */
export const SHEET_SNAPS = [0.5, 0.7, 0.88] as const;

/**
 * Pick the sheet height in px.
 *   neededPx  everything the sheet wants to show without scrolling: top chrome +
 *             list + TOTAL + pinned footer + paddings. 0 = not measured yet.
 *   windowPx  window height.
 *   itemCount used only before measurement, so the first frame is already about
 *             the right size and the sheet does not visibly jump on open.
 * Returns the smallest snap that fits, or the largest snap (the list scrolls).
 */
export function pickSheetHeight(neededPx: number, windowPx: number, itemCount: number): number {
  const snaps = SHEET_SNAPS.map((f) => Math.round(f * windowPx));
  if (neededPx <= 0) {
    // Pre-measurement estimate by item count: one item fits the small snap,
    // two or three the middle, more needs the tall one and scrolls.
    return itemCount <= 1 ? snaps[0] : itemCount <= 3 ? snaps[1] : snaps[2];
  }
  return snaps.find((h) => h >= neededPx) ?? snaps[snaps.length - 1];
}

/** Space kept between a revealed field and the edge it would otherwise touch. */
export const REVEAL_GAP = 16;

/**
 * Where a sheet's list should scroll so a focused field is visible, or null when
 * it already is. All values are in the list's content coordinates (px):
 *   fieldY, fieldH  the field's top and height inside the scroll content
 *   offsetY         current scroll offset
 *   viewportH       the scroll view's visible height (already shrunk by the keyboard)
 *   footerOverlap   how much of the bottom of that frame a pinned footer covers
 * Scrolls the least that shows the whole field with REVEAL_GAP to spare: down
 * if it is below the visible band (above the footer), up if it is above it.
 */
export function revealOffset(p: {
  fieldY: number; fieldH: number; offsetY: number; viewportH: number; footerOverlap: number;
}): number | null {
  const visibleH = p.viewportH - p.footerOverlap;
  if (visibleH <= 0) return null;
  const top = p.offsetY;
  const bottom = p.offsetY + visibleH;
  if (p.fieldY + p.fieldH + REVEAL_GAP > bottom) {
    // Below (or partly under the footer): bring its bottom up — but never so
    // far that a field taller than the band loses its own top.
    return Math.max(0, Math.min(p.fieldY - REVEAL_GAP, p.fieldY + p.fieldH + REVEAL_GAP - visibleH));
  }
  if (p.fieldY - REVEAL_GAP < top) return Math.max(0, p.fieldY - REVEAL_GAP);
  return null;
}
