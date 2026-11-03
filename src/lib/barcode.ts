// src/lib/barcode.ts
// Which camera reads are real retail barcodes. ML Kit checks the symbology, but a
// partial or glare-damaged frame can still hand us digits that are not a GTIN —
// and the server would ask Open Food Facts about a product that cannot exist and
// show "not in the database". A read that fails the GS1 check digit is dropped
// and the camera keeps looking; the next frame almost always reads cleanly.

/** The only symbologies retail food packs carry (and the only ones we scan for). */
export const RETAIL_BARCODE_TYPES = ['ean13', 'ean8', 'upc_a', 'upc_e'] as const;
export type RetailBarcodeType = (typeof RETAIL_BARCODE_TYPES)[number];

/** GS1 mod-10: weights 3,1,3,… from the digit left of the check digit. */
export function gs1CheckDigitOk(digits: string): boolean {
  if (!/^\d{8,14}$/.test(digits)) return false;
  let sum = 0;
  for (let i = digits.length - 2, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += Number(digits[i]) * w;
  return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1]);
}

/** UPC-E (8 digits: number system, 6 data, check) → its UPC-A, whose check digit
 *  the UPC-E shares. Null when it is not a valid UPC-E shape. */
export function upcEToUpcA(upce: string): string | null {
  if (!/^[01]\d{7}$/.test(upce)) return null;
  const [ns, d1, d2, d3, d4, d5, d6, check] = upce.split('');
  let body: string;
  if (d6 === '0' || d6 === '1' || d6 === '2') body = `${d1}${d2}${d6}0000${d3}${d4}${d5}`;
  else if (d6 === '3') body = `${d1}${d2}${d3}00000${d4}${d5}`;
  else if (d6 === '4') body = `${d1}${d2}${d3}${d4}00000${d5}`;
  else body = `${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  return `${ns}${body}${check}`;
}

/** Any retail GTIN as printed: EAN-8/13 or UPC-A by its check digit, or a UPC-E
 *  through its UPC-A expansion. For codes whose symbology is no longer known
 *  (a barcode passed between screens). */
export function isRetailGtin(code: string): boolean {
  if (gs1CheckDigitOk(code)) return true;
  const a = upcEToUpcA(code);
  return a !== null && gs1CheckDigitOk(a);
}

const LENGTH: Record<RetailBarcodeType, number[]> = {
  ean13: [13],
  ean8: [8],
  // Some decoders hand UPC-A over in its EAN-13 form (a leading 0); both are fine.
  upc_a: [12, 13],
  upc_e: [8],
};

/**
 * The digits to send to /scan, or null when this read is not a valid retail
 * barcode (wrong symbology, wrong length, or a failed check digit). The digits
 * are sent exactly as printed — no padding or conversion — so the server's log
 * line matches the pack.
 */
export function validRetailBarcode(data: string, type: string): string | null {
  const digits = (data ?? '').trim();
  const t = String(type ?? '').toLowerCase() as RetailBarcodeType;
  if (!RETAIL_BARCODE_TYPES.includes(t) || !/^\d+$/.test(digits)) return null;
  if (!LENGTH[t].includes(digits.length)) return null;
  if (t === 'upc_e') {
    const a = upcEToUpcA(digits);
    return a && gs1CheckDigitOk(a) ? digits : null;
  }
  return gs1CheckDigitOk(digits) ? digits : null;
}
