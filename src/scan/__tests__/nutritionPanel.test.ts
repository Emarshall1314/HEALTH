import { parseNutritionPanel, toPer100 } from '../nutritionPanel';

describe('nutrition panel OCR', () => {
  it('Canadian bilingual panel, per serving, sodium in mg', () => {
    const r = parseNutritionPanel(`Nutrition Facts
Valeur nutritive
Per 1 cup (250 mL) / pour 1 tasse (250 mL)
Calories 110  % Daily Value*
Fat / Lipides 2.5 g 3 %
Saturated / saturés 1.5 g
+ Trans / trans O g 8 %
Carbohydrate / Glucides 12 g
Fibre / Fibres 0 g 0 %
Sugars / Sucres 12 g 12 %
Protein / Protéines 9 g
Cholesterol / Cholestérol 10 mg
Sodium 120 mg 5 %`);
    expect(r.basis).toEqual({ amount: 250, unit: 'ml' });
    expect(r.per100).toEqual({ energy_kj: 184.1, fat: 1, saturated_fat: 0.6, carbs: 4.8, sugars: 4.8, fibre: 0, protein: 3.6, salt: 0.12 });
    expect(r.missing).toEqual([]);
    expect(r.notes).toContain('Salt worked out from sodium (salt = sodium x 2.5).');
  });

  it('EU panel per 100 g with kJ and "of which" lines', () => {
    const r = parseNutritionPanel(`Nutrition declaration per 100 g
Energy 2252 kJ / 539 kcal
Fat 30,9 g
of which saturates 10,6 g
Carbohydrate 57,5 g
of which sugars 56,3 g
Protein 6,3 g
Salt 0,107 g`);
    expect(r.basis).toEqual({ amount: 100, unit: 'g' });
    expect(r.per100).toEqual({ energy_kj: 2252, fat: 30.9, saturated_fat: 10.6, carbs: 57.5, sugars: 56.3, protein: 6.3, salt: 0.11 });
    expect(r.missing).toEqual(['fibre']);
  });

  it('US panel: added sugars do not replace total sugars', () => {
    const r = parseNutritionPanel(`Serving size 2 cookies (30g)
Calories 140
Total Fat 7g 9%
Saturated Fat 2.5g 13%
Sodium 95mg 4%
Total Sugars 11g
Includes 10g Added Sugars 20%
Protein 2g`);
    expect(r.basis).toEqual({ amount: 30, unit: 'g' });
    expect(r.per100.sugars).toBeCloseTo(36.67, 1);
    expect(r.per100.fat).toBeCloseTo(23.33, 1);
  });

  it('says so when it cannot find the serving size', () => {
    const r = parseNutritionPanel('Sugars 5 g');
    expect(r.basis).toBeNull();
    expect(r.notes[0]).toMatch(/serving size/);
  });
});

describe('typed values from a Canadian label', () => {
  const ca = { servingG: 40, energy: 'kcal', salt: 'sodium' } as const;
  it('converts per serving, Calories and sodium mg to per 100 g, kJ and salt g', () => {
    expect(toPer100('energy_kj', 160, ca)).toBeCloseTo(1673.6);
    expect(toPer100('salt', 200, ca)).toBeCloseTo(1.25);
    expect(toPer100('sugars', 12, ca)).toBeCloseTo(30);
  });
  it('per 100 g in kJ and salt is left as typed', () => {
    expect(toPer100('energy_kj', 1500, { energy: 'kJ', salt: 'salt' })).toBe(1500);
    expect(toPer100('salt', 0.8, { energy: 'kJ', salt: 'salt' })).toBe(0.8);
  });
});
