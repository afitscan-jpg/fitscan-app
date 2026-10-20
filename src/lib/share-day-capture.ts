// src/lib/share-day-capture.ts
// Capture the offscreen ShareDayCard to a 1080×1350 PNG and hand it to the OS
// share sheet. No backend, no permission: expo-sharing shares a file we wrote
// to the app's cache. The one-time "shares only what's on the card" note is
// tracked here so Home can show it under the first share.

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Sharing from 'expo-sharing';
import type { RefObject } from 'react';
import { captureRef } from 'react-native-view-shot';

import { CARD_H, CARD_W } from './share-day';

const FIRST_SHARE_KEY = 'share.firstDone.v1';

export class ShareUnavailableError extends Error {
  constructor() { super('Sharing is not available on this device.'); this.name = 'ShareUnavailableError'; }
}

/** Render → PNG → share sheet. Resolves when the sheet closes (shared or not).
 *  Returns true when this was the user's first share (caller shows the note). */
export async function shareDayCard(cardRef: RefObject<unknown>): Promise<boolean> {
  if (!(await Sharing.isAvailableAsync())) throw new ShareUnavailableError();
  const uri = await captureRef(cardRef as RefObject<number>, {
    format: 'png',
    quality: 1,
    width: CARD_W,
    height: CARD_H,
    result: 'tmpfile',
  });
  await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Share my day', UTI: 'public.png' });
  let first = false;
  try {
    first = (await AsyncStorage.getItem(FIRST_SHARE_KEY)) !== '1';
    if (first) await AsyncStorage.setItem(FIRST_SHARE_KEY, '1');
  } catch {
    first = false;
  }
  return first;
}
