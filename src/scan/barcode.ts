// Retail barcodes only: EAN-13, EAN-8, UPC-A, UPC-E. Pure functions.

export const RETAIL_TYPES = ['ean13', 'ean8', 'upc_a', 'upc_e'] as const;

/** GS1 check digit over all digits but the last. */
function checkDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const d = Number(body[body.length - 1 - i]);
    sum += i % 2 === 0 ? d * 3 : d;
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidGtin(code: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  return checkDigit(code.slice(0, -1)) === Number(code[code.length - 1]);
}

/** UPC-E (8 digits incl. number system and check digit) to UPC-A (12 digits). */
export function upcEtoA(upce: string): string | null {
  if (!/^[01]\d{7}$/.test(upce)) return null;
  const ns = upce[0];
  const d = upce.slice(1, 7);
  const check = upce[7];
  const last = d[5];
  let body: string;
  if ('012'.includes(last)) body = `${d[0]}${d[1]}${last}0000${d[2]}${d[3]}${d[4]}`;
  else if (last === '3') body = `${d[0]}${d[1]}${d[2]}00000${d[3]}${d[4]}`;
  else if (last === '4') body = `${d[0]}${d[1]}${d[2]}${d[3]}00000${d[4]}`;
  else body = `${d[0]}${d[1]}${d[2]}${d[3]}${d[4]}0000${last}`;
  return `${ns}${body}${check}`;
}

/**
 * Canonical lookup key: 13 digits for UPC-A/EAN-13 (Open Food Facts stores UPC-A with a leading 0),
 * 8 for EAN-8. Returns null for anything that isn't a valid retail code.
 */
export function normalizeBarcode(raw: string, type?: string): string | null {
  const code = raw.replace(/\D/g, '');
  if (type === 'upc_e' || (code.length === 8 && type !== 'ean8' && /^[01]/.test(code) && !isValidGtin(code))) {
    const a = upcEtoA(code);
    return a && isValidGtin(a) ? `0${a}` : null;
  }
  if (!isValidGtin(code)) return null;
  if (code.length === 12) return `0${code}`;
  if (code.length === 14) return code.startsWith('0') ? code.slice(1) : null;
  return code;
}
