// Read OCR text of a nutrition panel into the fixed per-100 g form. Pure function.
// Handles Canadian/US "Nutrition Facts / Valeur nutritive" panels (per serving, sodium in mg, kcal)
// and EU panels (per 100 g, kJ + kcal, salt in g). Everything it returns is shown in an
// editable form before use, so it reports what it could not find rather than guessing.

export type PanelField = 'energy_kj' | 'fat' | 'saturated_fat' | 'carbs' | 'sugars' | 'fibre' | 'protein' | 'salt';

export interface PanelResult {
  /** Basis the label states, e.g. 250 ml for "Per 1 cup (250 mL)". */
  basis: { amount: number; unit: 'g' | 'ml' } | null;
  /** Values scaled to per 100 g / ml. Missing fields are absent. */
  per100: Partial<Record<PanelField, number>>;
  missing: PanelField[];
  notes: string[];
}

const FIELDS: PanelField[] = ['energy_kj', 'fat', 'saturated_fat', 'carbs', 'sugars', 'fibre', 'protein', 'salt'];

function clean(text: string): string {
  return text
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/(\d),(\d)/g, '$1.$2') // 0,5 g -> 0.5 g
    .replace(/\b[oO](?=\s?g\b)/g, '0') // OCR: "O g" -> "0 g"
    .replace(/[ \t]+/g, ' ');
}

/** First "number unit" after the keyword, skipping % daily values. */
function valueAfter(line: string, keyword: RegExp): { value: number; unit: string } | null {
  const m = keyword.exec(line);
  if (!m) return null;
  const rest = line.slice(m.index + m[0].length);
  // A % sign that starts a "% Daily Value" column header is not this number's unit.
  for (const v of rest.matchAll(/(<\s*)?(\d+(?:\.\d+)?)\s*(kj|kcal|cal|mg|g|%(?!\s*(?:daily|valeur|dv|vq)))?/g)) {
    if (v[3] === '%') continue;
    // "less than 0.5 g" style values count as the number given
    return { value: Number(v[2]), unit: v[3] ?? '' };
  }
  return null;
}

export function parseNutritionPanel(ocrText: string): PanelResult {
  const text = clean(ocrText);
  const lines = text.split(/\n+/);
  const notes: string[] = [];

  // ---- basis ----
  let basis: PanelResult['basis'] = null;
  const per100 = /\b(?:per|pour|par|pro|je)\s*100\s*(g|ml)\b/.exec(text);
  const serving =
    /\b(?:per|pour|serving size|portion)\b[^\n(]*\(\s*(\d+(?:\.\d+)?)\s*(g|ml)\s*\)/.exec(text) ??
    /\b(?:serving size|portion)\b[^\n\d]*(\d+(?:\.\d+)?)\s*(g|ml)\b/.exec(text);
  if (per100) basis = { amount: 100, unit: per100[1] as 'g' | 'ml' };
  else if (serving) basis = { amount: Number(serving[1]), unit: serving[2] as 'g' | 'ml' };
  else notes.push('Could not find the serving size: check the values are per 100 g.');
  const scale = basis ? 100 / basis.amount : 1;

  // ---- values ----
  const raw: Partial<Record<PanelField, number>> = {};
  let sodiumMg: number | undefined;
  const take = (field: PanelField, v: number) => { if (raw[field] === undefined) raw[field] = v; };

  for (const line of lines) {
    const sat = valueAfter(line, /\b(saturated|saturates|satures|gesattigte|saturi)\w*/);
    if (sat) take('saturated_fat', sat.value);
    const fat = sat ? null : valueAfter(line, /\b(total fat|fat|lipides|matieres grasses|graisses|fett|grassi)\b/);
    if (fat) take('fat', fat.value);
    // Skip "added sugars" lines (US panels list them under total sugars).
    const sug = /added|ajoutes|includes/.test(line) ? null : valueAfter(line, /\b(sugars?|sucres?|zucker|zuccheri)\b/);
    if (sug) take('sugars', sug.value);
    const carb = /of which|dont|davon|di cui/.test(line) ? null : valueAfter(line, /\b(total carbohydrates?|carbohydrates?|glucides|kohlenhydrate|carboidrati|hidratos de carbono)\b/);
    if (carb) take('carbs', carb.value);
    const fib = valueAfter(line, /\b(fibre|fiber|fibres|ballaststoffe|fibra)\b/);
    if (fib) take('fibre', fib.value);
    const pro = valueAfter(line, /\b(protein|proteins|proteines|eiweiss|proteine)\b/);
    if (pro) take('protein', pro.value);
    const salt = valueAfter(line, /\b(salt|sel|salz|sale)\b/);
    if (salt) take('salt', salt.unit === 'mg' ? salt.value / 1000 : salt.value);
    const sod = valueAfter(line, /\bsodium\b/);
    if (sod && sodiumMg === undefined) sodiumMg = sod.unit === 'g' ? sod.value * 1000 : sod.value;
    // Energy: prefer kJ; otherwise Calories/kcal.
    const kj = /(\d+(?:\.\d+)?)\s*kj\b/.exec(line);
    if (kj) take('energy_kj', Number(kj[1]));
    else {
      const cal = valueAfter(line, /\b(calories|energy|energie|energia|brennwert)\b/);
      if (cal && (cal.unit === '' || cal.unit === 'kcal' || cal.unit === 'cal')) take('energy_kj', cal.value * 4.184);
    }
  }
  if (raw.salt === undefined && sodiumMg !== undefined) {
    raw.salt = (sodiumMg / 1000) * 2.5;
    notes.push('Salt worked out from sodium (salt = sodium x 2.5).');
  }

  const per100Out: Partial<Record<PanelField, number>> = {};
  for (const f of FIELDS) {
    if (raw[f] !== undefined) per100Out[f] = Math.round(raw[f]! * scale * 100) / 100;
  }
  return { basis, per100: per100Out, missing: FIELDS.filter((f) => per100Out[f] === undefined), notes };
}

export interface EntryUnits { servingG?: number; energy: 'kcal' | 'kJ'; salt: 'sodium' | 'salt' }

/** A typed label value -> per 100 g in the engine's units (kJ, salt in g). `servingG` unset means already per 100 g. */
export function toPer100(field: PanelField, value: number, u: EntryUnits): number {
  let v = value * (u.servingG ? 100 / u.servingG : 1);
  if (field === 'energy_kj' && u.energy === 'kcal') v *= 4.184;
  if (field === 'salt' && u.salt === 'sodium') v = (v / 1000) * 2.5;
  return v;
}
