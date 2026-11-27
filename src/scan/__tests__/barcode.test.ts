import { isValidGtin, normalizeBarcode, upcEtoA } from '../barcode';

describe('barcodes', () => {
  it('validates check digits', () => {
    expect(isValidGtin('3017620422003')).toBe(true); // Nutella
    expect(isValidGtin('3017620422004')).toBe(false);
    expect(isValidGtin('96385074')).toBe(true); // EAN-8
  });
  it('normalizes UPC-A to 13 digits like Open Food Facts stores it', () => {
    expect(normalizeBarcode('036000291452', 'upc_a')).toBe('0036000291452');
  });
  it('expands UPC-E', () => {
    expect(upcEtoA('04252614')).toBe('042100005264');
    expect(normalizeBarcode('04252614', 'upc_e')).toBe('0042100005264');
  });
  it('rejects junk', () => {
    expect(normalizeBarcode('12345', 'ean13')).toBeNull();
    expect(normalizeBarcode('3017620422004', 'ean13')).toBeNull();
  });
});
