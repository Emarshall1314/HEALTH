import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { foodCategoryFor, lookupBarcode, parseOffResponse, guessUseType } from '../off';

const fixture = (code: string) => JSON.parse(readFileSync(join(__dirname, '../../../fixtures/off', `v3_${code}.json`), 'utf8'));

describe('Open Food Facts lookup', () => {
  it('reads a food product with nutriments (Nutella)', () => {
    const r = parseOffResponse(fixture('3017620422003'), '3017620422003');
    if (r.status !== 'found') throw new Error('expected found');
    expect(r.product).toMatchObject({ name: 'Nutella', productType: 'food', useType: 'ingested', foodCategory: 'general', novaGroup: 3, source: 'OFF' });
    expect(r.product.ingredientsText).toMatch(/^sugar, palm oil/i);
    expect(r.product.nutriments!.energy_kj).toBeGreaterThan(2000);
    expect(r.product.nutriments!.sugars).toBeGreaterThan(50);
  });

  it('a soft drink uses the drink rules (Coca-Cola)', () => {
    const r = parseOffResponse(fixture('5449000000996'), '5449000000996');
    if (r.status !== 'found') throw new Error('expected found');
    expect(r.product.foodCategory).toBe('drink');
  });

  it('beauty products come back via the OBF redirect; shampoo is rinse-off', () => {
    const r = parseOffResponse(fixture('3600551119816'), '3600551119816');
    if (r.status !== 'found') throw new Error('expected found');
    expect(r.product).toMatchObject({ productType: 'beauty', useType: 'rinse-off', useTypeGuessed: false, nutriments: null, source: 'OBF' });
  });

  it('a product with no ingredient list returns null text (goes to label photo)', () => {
    const r = parseOffResponse(fixture('9999999999994'), '9999999999994');
    if (r.status !== 'found') throw new Error('expected found');
    expect(r.product.ingredientsText).toBeNull();
  });

  it('not found and offline', async () => {
    expect(parseOffResponse({ status: 'failure', errors: [] }, '1')).toEqual({ status: 'not_found' });
    const failing = (() => Promise.reject(new Error('Network request failed'))) as unknown as typeof fetch;
    expect(await lookupBarcode('3017620422003', failing)).toEqual({ status: 'offline', error: 'Network request failed' });
  });

  it('sends a descriptive User-Agent', async () => {
    let headers: Record<string, string> = {};
    const spy = ((_u: string, init: { headers: Record<string, string> }) => { headers = init.headers; return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(fixture('3017620422003')) }); }) as unknown as typeof fetch;
    await lookupBarcode('3017620422003', spy);
    expect(headers['User-Agent']).toMatch(/^HealthinessScanner\/\S+ \(personal/);
  });

  it('category and use-type rules', () => {
    expect(foodCategoryFor(['en:beverages', 'en:alcoholic-beverages'])).toBeNull();
    expect(foodCategoryFor(['en:beverages', 'en:waters'])).toBe('water');
    expect(foodCategoryFor(['en:dairies', 'en:cheeses'])).toBe('cheese');
    expect(foodCategoryFor(['en:fats', 'en:vegetable-oils'])).toBe('fats');
    expect(guessUseType('beauty', ['en:body-lotions'])).toEqual({ useType: 'leave-on', guessed: true });
  });
});
