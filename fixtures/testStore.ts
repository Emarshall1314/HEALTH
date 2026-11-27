// Small hand-built ingredient set for engine tests. Not the seed database.
// Flags here are illustrative test data; the real ones come from the /tools pipeline (Phase 2).
import type { StoreData } from '../src/engine/memoryStore';
import type { Flag, Ingredient, MarketStatus, Synonym } from '../src/engine/types';

const IARC = 'https://monographs.iarc.who.int/list-of-classifications';
const P65 = 'https://oehha.ca.gov/proposition-65/proposition-65-list';
const COSING = 'https://ec.europa.eu/growth/tools-databases/cosing/';
const EU_ED = 'https://edlists.org/';

function ing(p: Partial<Ingredient> & Pick<Ingredient, 'id' | 'canonical_name'>): Ingredient {
  return {
    category: 'other', domains: 'both', evidence_level: 'moderate', history_of_use: 'long_commercial',
    status: 'curated', origin: 'seed', ...p,
  };
}

export const ingredients: Ingredient[] = [
  ing({ id: 'water', canonical_name: 'Water', inci_name: 'Aqua', cas_number: '7732-18-5', category: 'solvent', history_of_use: 'traditional', evidence_level: 'robust' }),
  ing({ id: 'glycerin', canonical_name: 'Glycerin', inci_name: 'Glycerin', e_number: 'E422', cas_number: '56-81-5', category: 'humectant', evidence_level: 'robust' }),
  ing({ id: 'cetearyl_alcohol', canonical_name: 'Cetearyl alcohol', inci_name: 'Cetearyl Alcohol', category: 'emulsifier', domains: 'topical' }),
  ing({ id: 'fragrance', canonical_name: 'Fragrance', inci_name: 'Parfum', category: 'fragrance', domains: 'topical', evidence_level: 'none', undisclosed_mixture: true }),
  ing({ id: 'natural_flavors', canonical_name: 'Natural flavors', category: 'flavouring', domains: 'food', evidence_level: 'none', undisclosed_mixture: true }),
  ing({ id: 'phenoxyethanol', canonical_name: 'Phenoxyethanol', inci_name: 'Phenoxyethanol', cas_number: '122-99-6', category: 'preservative', domains: 'topical', evidence_level: 'robust' }),
  ing({ id: 'bha', canonical_name: 'BHA', inci_name: 'BHA', e_number: 'E320', cas_number: '25013-16-5', category: 'antioxidant' }),
  ing({ id: 'sugar', canonical_name: 'Sugar', category: 'sweetener', domains: 'food', history_of_use: 'traditional', evidence_level: 'robust' }),
  ing({ id: 'salt', canonical_name: 'Salt', category: 'seasoning', domains: 'food', history_of_use: 'traditional', evidence_level: 'robust' }),
  ing({ id: 'wheat_flour', canonical_name: 'Wheat flour', category: 'whole food', domains: 'food', history_of_use: 'traditional', evidence_level: 'robust' }),
  ing({ id: 'cocoa_butter', canonical_name: 'Cocoa butter', category: 'fat', domains: 'both', history_of_use: 'traditional', evidence_level: 'robust' }),
  ing({ id: 'cocoa_mass', canonical_name: 'Cocoa mass', category: 'whole food', domains: 'food', history_of_use: 'traditional', evidence_level: 'robust' }),
  ing({ id: 'soy_lecithin', canonical_name: 'Soy lecithin', e_number: 'E322', category: 'emulsifier', domains: 'food', evidence_level: 'robust' }),
  ing({ id: 'citric_acid', canonical_name: 'Citric acid', e_number: 'E330', cas_number: '77-92-9', category: 'acidity regulator', evidence_level: 'robust' }),
  ing({ id: 'titanium_dioxide', canonical_name: 'Titanium dioxide', inci_name: 'Titanium Dioxide', e_number: 'E171', cas_number: '13463-67-7', category: 'colorant' }),
  ing({ id: 'red3', canonical_name: 'Red No. 3', e_number: 'E127', category: 'colorant', domains: 'food' }),
  ing({ id: 'potassium_bromate', canonical_name: 'Potassium bromate', e_number: 'E924', cas_number: '7758-01-2', category: 'flour treatment', domains: 'food' }),
  ing({ id: 'mit', canonical_name: 'Methylisothiazolinone', inci_name: 'Methylisothiazolinone', cas_number: '2682-20-4', category: 'preservative', domains: 'topical', evidence_level: 'robust' }),
  ing({ id: 'ethanol', canonical_name: 'Ethanol', inci_name: 'Alcohol', cas_number: '64-17-5', category: 'solvent', evidence_level: 'robust' }),
  ing({ id: 'novel_peptide', canonical_name: 'Palmitoyl tripeptide-38', inci_name: 'Palmitoyl Tripeptide-38', category: 'active', domains: 'topical', history_of_use: 'novel', evidence_level: 'limited' }),
  ing({ id: 'sodium_benzoate', canonical_name: 'Sodium benzoate', e_number: 'E211', cas_number: '532-32-1', category: 'preservative', evidence_level: 'robust' }),
  ing({ id: 'linalool', canonical_name: 'Linalool', inci_name: 'Linalool', cas_number: '78-70-6', category: 'fragrance', domains: 'topical' }),
  ing({ id: 'zinc_oxide', canonical_name: 'Zinc oxide', inci_name: 'Zinc Oxide', cas_number: '1314-13-2', category: 'UV filter', domains: 'topical', evidence_level: 'robust' }),
  ing({ id: 'iron_oxides', canonical_name: 'Iron oxides', inci_name: 'Iron Oxides', category: 'colorant', domains: 'topical', evidence_level: 'robust' }),
  ing({ id: 'skim_milk', canonical_name: 'Skimmed milk powder', category: 'whole food', domains: 'food', history_of_use: 'traditional', evidence_level: 'robust' }),
  ing({ id: 'palm_oil', canonical_name: 'Palm oil', category: 'fat', domains: 'both', history_of_use: 'traditional', evidence_level: 'robust' }),
  ing({ id: 'carrageenan', canonical_name: 'Carrageenan', e_number: 'E407', category: 'thickener', domains: 'food' }),
  ing({ id: 'sodium_laureth_sulfate', canonical_name: 'Sodium laureth sulfate', inci_name: 'Sodium Laureth Sulfate', category: 'surfactant', domains: 'topical', evidence_level: 'robust' }),
];

export const synonyms: Synonym[] = [
  { text_normalized: 'aqua', ingredient_id: 'water', type: 'INCI' },
  { text_normalized: 'eau', ingredient_id: 'water', type: 'other-language', lang: 'fr' },
  { text_normalized: 'aqua/water/eau', ingredient_id: 'water', type: 'INCI' },
  { text_normalized: 'water/aqua', ingredient_id: 'water', type: 'INCI' },
  { text_normalized: 'glycerine', ingredient_id: 'glycerin', type: 'common' },
  { text_normalized: 'glycerol', ingredient_id: 'glycerin', type: 'common' },
  { text_normalized: 'butylated hydroxyanisole', ingredient_id: 'bha', type: 'common' },
  { text_normalized: 'cane sugar', ingredient_id: 'sugar', type: 'common' },
  { text_normalized: 'sucrose', ingredient_id: 'sugar', type: 'common' },
  { text_normalized: 'sea salt', ingredient_id: 'salt', type: 'common' },
  { text_normalized: 'enriched wheat flour', ingredient_id: 'wheat_flour', type: 'common' },
  { text_normalized: 'cocoa liquor', ingredient_id: 'cocoa_mass', type: 'common' },
  { text_normalized: 'chocolate liquor', ingredient_id: 'cocoa_mass', type: 'common' },
  { text_normalized: 'soya lecithin', ingredient_id: 'soy_lecithin', type: 'common' },
  { text_normalized: 'lecithin', ingredient_id: 'soy_lecithin', type: 'common' },
  { text_normalized: 'fd&c red no. 3', ingredient_id: 'red3', type: 'common' },
  { text_normalized: 'red 3', ingredient_id: 'red3', type: 'common' },
  { text_normalized: 'erythrosine', ingredient_id: 'red3', type: 'common' },
  { text_normalized: 'alcohol denat', ingredient_id: 'ethanol', type: 'INCI' },
  { text_normalized: 'ci 77891', ingredient_id: 'titanium_dioxide', type: 'CI' },
  { text_normalized: 'ci 77491', ingredient_id: 'iron_oxides', type: 'CI' },
  { text_normalized: 'ci 77492', ingredient_id: 'iron_oxides', type: 'CI' },
  { text_normalized: 'ci 77499', ingredient_id: 'iron_oxides', type: 'CI' },
  { text_normalized: 'skim milk powder', ingredient_id: 'skim_milk', type: 'common' },
  { text_normalized: 'sodium lauryl ether sulfate', ingredient_id: 'sodium_laureth_sulfate', type: 'common' },
];

export const flags: Flag[] = [
  { ingredient_id: 'phenoxyethanol', authority: 'EU Annex III-VI', classification: 'allowed with limits', route: 'dermal', detail: 'Annex V/29: max 1%', as_of: '2026-01-01', source_url: COSING },
  { ingredient_id: 'bha', authority: 'IARC', classification: 'Group 2B', route: 'any', as_of: '2026-01-01', source_url: IARC },
  { ingredient_id: 'bha', authority: 'Prop 65', classification: 'cancer', route: 'any', as_of: '2026-01-01', source_url: P65 },
  { ingredient_id: 'bha', authority: 'EU ED list', classification: 'under assessment', route: 'any', as_of: '2026-01-01', source_url: EU_ED },
  { ingredient_id: 'titanium_dioxide', authority: 'IARC', classification: 'Group 2B', route: 'inhalation', detail: 'Inhaled dust', as_of: '2026-01-01', source_url: IARC },
  { ingredient_id: 'potassium_bromate', authority: 'IARC', classification: 'Group 2B', route: 'any', as_of: '2026-01-01', source_url: IARC },
  { ingredient_id: 'ethanol', authority: 'IARC', classification: 'Group 1', route: 'oral', detail: 'In alcoholic beverages', as_of: '2026-01-01', source_url: IARC },
  { ingredient_id: 'mit', authority: 'EU SCCS', classification: 'strong sensitizer', route: 'dermal', as_of: '2026-01-01', source_url: COSING },
  { ingredient_id: 'linalool', authority: 'EU fragrance allergen', classification: 'allergen', route: 'dermal', as_of: '2026-01-01', source_url: COSING },
  { ingredient_id: 'carrageenan', authority: 'IARC', classification: 'Group 2B', route: 'oral', detail: 'Degraded carrageenan (poligeenan) only', as_of: '2026-01-01', source_url: IARC },
];

const FDA_RED3 = 'https://www.fda.gov/food/food-additives-petitions/fdc-red-no-3';
const EU_E171 = 'https://eur-lex.europa.eu/eli/reg/2022/63/oj';

export const marketStatus: MarketStatus[] = [
  { ingredient_id: 'titanium_dioxide', market: 'EU', use: 'food', status: 'banned', effective_date: '2022-08-07', reason: 'Genotoxicity concerns could not be ruled out (EFSA 2021)', source_url: EU_E171, as_of: '2026-01-01' },
  { ingredient_id: 'titanium_dioxide', market: 'US', use: 'food', status: 'allowed', reason: 'Approved color additive', source_url: 'https://www.ecfr.gov/current/title-21/section-73.575', as_of: '2026-01-01' },
  { ingredient_id: 'red3', market: 'US', use: 'food', status: 'phasing out', effective_date: '2027-01-15', reason: 'Color additive listing revoked for food', source_url: FDA_RED3, as_of: '2026-11-01' },
  { ingredient_id: 'red3', market: 'EU', use: 'food', status: 'restricted', reason: 'Only in cocktail and candied cherries', source_url: 'https://eur-lex.europa.eu/eli/reg/2008/1333/oj', as_of: '2026-01-01' },
  { ingredient_id: 'potassium_bromate', market: 'EU', use: 'food', status: 'banned', reason: 'Not authorised as a food additive', source_url: 'https://eur-lex.europa.eu/eli/reg/2008/1333/oj', as_of: '2026-01-01' },
  { ingredient_id: 'potassium_bromate', market: 'UK', use: 'food', status: 'banned', reason: 'Not authorised', source_url: 'https://www.food.gov.uk/', as_of: '2026-01-01' },
  { ingredient_id: 'potassium_bromate', market: 'US-CA', use: 'food', status: 'phasing out', effective_date: '2027-01-01', reason: 'California Food Safety Act (AB 418)', source_url: 'https://leginfo.legislature.ca.gov/', as_of: '2026-01-01' },
  { ingredient_id: 'mit', market: 'EU', use: 'leave-on', status: 'banned', effective_date: '2017-02-12', reason: 'Contact allergy epidemic', source_url: 'https://eur-lex.europa.eu/eli/reg/2016/1198/oj', as_of: '2026-01-01' },
  { ingredient_id: 'mit', market: 'EU', use: 'rinse-off', status: 'restricted', reason: 'Max 0.0015% in rinse-off', source_url: 'https://eur-lex.europa.eu/eli/reg/2017/1224/oj', as_of: '2026-01-01' },
];

export const testStoreData: StoreData = { ingredients, synonyms, flags, marketStatus };
