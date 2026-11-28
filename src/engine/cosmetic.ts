// Personal care: which ingredient groups have known drawbacks, from the name on the label (or the INCI name).
// Used for leave-on and rinse-off products; the penalties and caps are in rubric.json "cosmetic_quality".
import type { Ingredient } from './types';

export type CosmeticClass = 'formaldehyde-releaser' | 'ethoxylated' | 'petroleum' | 'silicone' | 'synthetic-polymer' | 'quaternary-ammonium';

const RULES: [CosmeticClass, RegExp][] = [
  ['formaldehyde-releaser', /\b(dmdm hydantoin|imidazolidinyl urea|diazolidinyl urea|quaternium-15|bronopol|2-bromo-2-nitropropane-1,3-diol|sodium hydroxymethylglycinate|methenamine|polyoxymethylene urea|benzylhemiformal|5-bromo-5-nitro-1,3-dioxane|glyoxal)\b/],
  // PEG-/PPG- compounds and -eth- ethoxylates (laureth-7, ceteareth-20, isoceteth-20, polysorbate 20...).
  ['ethoxylated', /\b(peg|ppg)[- ]?\d|\b\w*(eth|oleth|steareth|ceteth|laureth|pareth|isoceteth|ceteareth|trideceth|beheneth|oleth)[- ]\d+|\bpolysorbate\b|\bsodium laureth sulfate\b|\bammonium laureth sulfate\b|\bsodium (laureth|pareth|trideceth)\b/],
  ['petroleum', /\b(mineral oil|paraffinum liquidum|paraffin(um)?|petrolatum|petroleum jelly|white petrolatum|cera microcristallina|microcrystalline wax|ceresin|ozokerite|isoparaffin|c\d+-\d+ isoparaffin|hydrogenated polyisobutene|polyisobutene|polybutene|isohexadecane)\b/],
  ['silicone', /\b\w*(siloxane|silsesquioxane|methicone|dimethicone|dimethiconol|cone crosspolymer)\b|\bcyclo(penta|hexa|tetra)siloxane\b/],
  ['synthetic-polymer', /\b(acrylates?\b[\w/ -]*(copolymer|crosspolymer)|\w*acrylate copolymer|carbomer|polyacrylamide|polyethylene|polypropylene|nylon-\d+|polymethyl methacrylate|polyurethane-\d+|vp\/\w+ copolymer|pvp|polyquaternium-\d+|polystyrene|ethylene\/va copolymer|styrene\/\w+ copolymer)\b/],
  ['quaternary-ammonium', /\b\w*(trimonium|dimonium|quaternium(?!-15)|benzalkonium|benzethonium|cetrimonium|behentrimonium|steartrimonium|cetrimide)\b/],
];

/** Groups a name belongs to (normally zero or one). */
export function cosmeticClassesFromName(name: string): CosmeticClass[] {
  const n = name.toLowerCase();
  const out = RULES.filter(([, re]) => re.test(n)).map(([c]) => c);
  // A polyquaternium is a polymer; counting it twice would double the penalty.
  if (out.includes('synthetic-polymer') && out.includes('quaternary-ammonium')) out.splice(out.indexOf('quaternary-ammonium'), 1);
  return out;
}

export function cosmeticClasses(ing: Pick<Ingredient, 'canonical_name' | 'inci_name'>): CosmeticClass[] {
  return [...new Set([...cosmeticClassesFromName(ing.canonical_name), ...cosmeticClassesFromName(ing.inci_name ?? '')])];
}

/** "Fragrance", "parfum", "perfume", "aroma": an undisclosed scent mixture. */
export const isFragranceName = (name: string) => /^(fragrance|parfum|perfume|aroma|fragrance \(parfum\)|parfum \(fragrance\)|parfum\/fragrance|fragrance\/parfum|flavou?r(ing)?|flavou?r \(aroma\)|aroma \(flavou?r\))$/i.test(name.trim());

/** INCI names in title case, keeping the abbreviations upper case ("PEG-150 Distearate", "Tetrasodium EDTA"). */
export function inciDisplay(inci: string): string {
  const KEEP = /^(peg|ppg|edta|bht|bha|dmdm|mea|dea|tea|mipa|ci|pvp|va|hdi|sd|ph|uv|pca|ahp|dna|rna)(-?\d.*)?$/i;
  return inci.toLowerCase().split(/(\s+|\/|\(|\)|,)/).map((w) => {
    if (!w.trim()) return w;
    const m = KEEP.exec(w);
    if (m) return m[1].toUpperCase() + (m[2] ?? '');
    return w.charAt(0).toUpperCase() + w.slice(1);
  }).join('');
}
