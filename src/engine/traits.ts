// Dietary traits of an ingredient ("dairy", "gluten", "added-sugar", ...), used by diet.ts.
// The seed pipeline stores traits from the Open Food Facts taxonomy; these name rules fill gaps
// (and cover ingredients identified later). Pure.
import type { Ingredient } from './types';

export const TRAITS = [
  'meat', 'red-meat', 'poultry', 'fish', 'seafood', 'animal-tissue', 'insect', 'dairy', 'egg', 'honey', 'maybe-animal',
  'gluten', 'maybe-gluten', 'grain', 'whole-grain', 'refined-grain', 'refined-starch', 'legume', 'soy', 'peanut', 'nut',
  'potato', 'corn', 'added-sugar', 'sweetener', 'sugar-alcohol', 'seed-oil', 'olive-oil', 'vegetable', 'fruit',
  'alcohol', 'additive', 'upf-marker', 'trans-fat', 'artificial-colour',
  // Explicit statuses from the Open Food Facts taxonomy.
  'not-vegan', 'not-vegetarian',
] as const;
export type Trait = (typeof TRAITS)[number];

const RULES: [RegExp, Trait[]][] = [
  [/\b(beef|veal|pork|ham|bacon|lamb|mutton|goat meat|venison|bison|salami|pepperoni|chorizo|prosciutto)\b/, ['meat', 'red-meat']],
  [/\b(chicken|turkey|duck|goose|poultry)\b/, ['meat', 'poultry']],
  [/\b(meat|sausage|lard|tallow|suet|bone broth|beef stock|chicken stock|collagen casing)\b/, ['meat']],
  [/\b(gelatine?|isinglass|collagen|bone phosphate|e542|animal rennet|rennet)\b/, ['animal-tissue']],
  [/\b(carmine|cochineal|e120|shellac|e904)\b/, ['insect']],
  [/\b(fish|anchov(y|ies)|tuna|salmon|cod|sardines?|mackerel|herring|tilapia|pollock|fish oil|fish sauce|omega-3 \(fish\))\b/, ['fish']],
  [/\b(shrimps?|prawns?|crab|lobster|oysters?|mussels?|clams?|scallops?|squid|octopus|krill|crustaceans?|shellfish)\b/, ['seafood']],
  [/\b(milk|cream|butter(?!nut)|buttermilk|cheese|whey|casein(ate)?|lactose|yog(h)?urt|kefir|ghee|curds?|skyr|quark|lactalbumin|milk ?fat)\b/, ['dairy']],
  [/\b(eggs?|egg yolks?|egg whites?|albumen|ovalbumin|lysozyme|mayonnaise)\b/, ['egg']],
  [/\b(honey|royal jelly|propolis|beeswax|cera alba|e901)\b/, ['honey']],
  [/\b(mono- ?and diglycerides|e471|e472[a-f]?|lanolin|vitamin d3|cholecalciferol|l-cysteine|e920|natural flavou?rs?|stearic acid|e570|glycerol monostearate)\b/, ['maybe-animal']],
  [/\b(wheat|barley|rye|spelt|kamut|triticale|semolina|durum|farro|bulgur|couscous|seitan|malt(?!o(dextrin|se)|itol)|graham|einkorn|emmer)\b/, ['gluten', 'grain']],
  [/\b(oats?|oatmeal)\b/, ['maybe-gluten', 'grain']],
  [/\b(buckwheat|quinoa|amaranth|millet|sorghum|teff|rice|corn|maize)\b/, ['grain']],
  [/\b(corn|maize)\b/, ['corn']],
  [/\b(whole ?grain|wholemeal|whole wheat|brown rice|whole oats?)\b/, ['whole-grain']],
  [/\b(enriched|refined|white rice|bleached)\b.*\bflour\b|\bwheat flour\b|\bwhite flour\b|\bsemolina\b/, ['refined-grain']],
  [/\b(starch|maltodextrin|dextrin|tapioca)\b/, ['refined-starch']],
  [/\b(beans?|lentils?|chickpeas?|peas|split peas|lupin|fava|legumes?|pulses?|soy|soya|tofu|edamame|tempeh)\b/, ['legume']],
  [/\b(soy|soya|tofu|edamame|tempeh|miso|tamari)\b/, ['soy']],
  [/\bpeanuts?\b/, ['peanut', 'legume']],
  [/\b(almonds?|hazelnuts?|walnuts?|cashews?|pecans?|pistachios?|macadamias?|brazil nuts?|pine nuts?|tree nuts?)\b/, ['nut']],
  [/\bpotato(es)?\b/, ['potato']],
  [/\b(sugar|syrup|dextrose|glucose|fructose|sucrose|invert sugar|molasses|treacle|caramel|maltose|agave|nectar|evaporated cane juice|fruit juice concentrate)\b/, ['added-sugar']],
  [/\b(aspartame|sucralose|acesulfame|saccharin|neotame|advantame|cyclamate|steviol|stevia|monk fruit|e95[0-9]|e96[0-9])\b/, ['sweetener']],
  [/\b(sorbitol|mannitol|xylitol|erythritol|maltitol|isomalt|lactitol)\b/, ['sugar-alcohol']],
  [/\b(sunflower|canola|rapeseed|soybean|soya|corn|cottonseed|safflower|grapeseed|rice bran|vegetable) oil\b|\bvegetable oils?\b|\bpalm (oil|olein|kernel)\b/, ['seed-oil']],
  [/\bolive oil\b/, ['olive-oil']],
  [/\b(wine|beer|rum|brandy|whisk(e)?y|vodka|liqueur|alcohol(?! denat)|ethanol)\b/, ['alcohol']],
  [/\bpartially[- ]hydrogenated\b/, ['trans-fat', 'upf-marker']],
  [/\b(allura red|red (no\.? ?)?(3|40)|fd&c|tartrazine|yellow (no\.? ?)?[56]|sunset yellow|brilliant blue|blue (no\.? ?)?[12]|green (no\.? ?)?3|ponceau|quinoline yellow|carmoisine|azorubine|erythrosine|e1(0[2-4]|1[0-1]|2[2-9]|3[1-3]|4[23]|5[1-5])[a-z]?)\b/, ['artificial-colour', 'upf-marker']],
  // Markers of ultra-processing (substances rarely used in home cooking).
  [/\b(polysorbates?|sodium stearoyl lactylate|calcium stearoyl lactylate|datem|tbhq|tert-?butylhydroquinone|bht|butylated hydroxytoluene|corn syrup solids|caramel colou?r|artificial flavou?rs?|sodium (acid )?pyrophosphate|propylene glycol|cellulose gum|xanthan gum|carboxymethyl ?cellulose|silicon dioxide)\b/, ['upf-marker']],
  [/\b(maltodextrin|dextrose|glucose syrup|glucose-fructose|high fructose|invert sugar|hydrogenated|interesterified|modified (corn |food |tapioca |potato )?starch|protein isolate|hydroly[sz]ed|soy protein|whey protein|flavou?r(ing)?s?|colou?rs?|emulsifiers?|thickeners?|stabili[sz]ers?|sweeteners?|flavou?r enhancers?|glazing agents?|carrageenan|monosodium glutamate|msg|e6[2-3][0-9])\b/, ['upf-marker']],
];

export function traitsFromName(name: string): Trait[] {
  const n = name.toLowerCase();
  const out = new Set<Trait>();
  for (const [re, ts] of RULES) if (re.test(n)) ts.forEach((t) => out.add(t));
  // Things that look like their neighbours but aren't.
  if (/\bbuckwheat\b/.test(n)) out.delete('gluten');
  if (/\b(coconut milk|almond milk|oat milk|soy milk|soya milk|rice milk|cocoa butter|shea butter|peanut butter|nut butter|apple butter|cream of tartar|milk thistle)\b/.test(n)) out.delete('dairy');
  if (/\b(peanut butter)\b/.test(n)) out.add('peanut');
  if (/\begg ?plant\b/.test(n)) out.delete('egg');
  if (/\bsugar alcohol|sugar-free\b/.test(n)) out.delete('added-sugar');
  if (out.has('meat') || out.has('fish') || out.has('seafood')) out.delete('maybe-animal');
  return [...out];
}

/** Stored traits (from the taxonomy) plus name rules; any E-number counts as an additive. */
export function traitsOf(ing: Pick<Ingredient, 'canonical_name' | 'inci_name' | 'e_number' | 'traits'>): Set<Trait> {
  const t = new Set<Trait>([...(ing.traits ?? []) as Trait[], ...traitsFromName(`${ing.canonical_name} ${ing.inci_name ?? ''}`)]);
  if (ing.e_number) t.add('additive');
  // A vitamin or mineral added for fortification isn't a marker of processing, even when the same substance
  // is also a listed additive (riboflavin is E101, a colour). Allergen and diet traits stay.
  if (NUTRIENT.test(ing.canonical_name.toLowerCase())) for (const x of ['upf-marker', 'additive', 'artificial-colour'] as Trait[]) t.delete(x);
  return t;
}

// ---- "Would you find it in a kitchen?" ----

/** Pantry staples people cook with, even when they aren't "traditional whole foods". */
const PANTRY = /^(water|salt|sea salt|kosher salt|iodi[sz]ed salt|sugar|cane sugar|brown sugar|icing sugar|powdered sugar|raw sugar|honey|maple syrup|molasses|treacle|golden syrup|(apple cider |white |wine |balsamic |rice |malt |distilled )?vinegar|baking soda|bicarbonate of soda|sodium bicarbonate|sodium hydrogen carbonate|sodium carbonates?|baking powder|yeast|dry yeast|cream of tartar|cocoa( powder)?|chocolate|dark chocolate|vanilla( extract| bean| pod)?|spices?|herbs?|garlic( powder)?|onion( powder)?|mustard( seeds?)?|black pepper|pepper|cinnamon|nutmeg|paprika|ginger|turmeric|cumin|oregano|basil|parsley|thyme|rosemary|lemon juice|lime juice|(extra virgin )?olive oil|vegetable oil|canola oil|rapeseed oil|sunflower oil|coconut oil|butter|lard|ghee|milk|whole milk|skim milk|cream|buttermilk|eggs?|whole eggs?|egg yolks?|egg whites?|(all[- ]purpose |plain |self[- ]raising |whole ?wheat |wholemeal |bread |wheat |rye |spelt |rice |corn |oat |almond )?flour|corn ?starch|cornflour|potato starch|tapioca( starch)?|arrowroot|rice|pasta|oats?|rolled oats|cheese|yogh?urt|tomato (paste|puree|purée)|soy sauce|tamari|stock|broth|gelatine?|agar|pectin|lemon zest|orange zest|raisins|nuts?|peanuts?|almonds?|seeds?)$/;

/** Vitamins and minerals added for fortification: neither kitchen nor industrial. */
const NUTRIENT = /\b(vitamins?( [a-k][0-9]*)?|niacin(amide)?|nicotinic acid|thiamin(e)?( mononitrate| hydrochloride)?|riboflavin|folic acid|folate|pyridoxine|cyanocobalamin|cholecalciferol|ergocalciferol|retinyl|tocopher(ol|yl)|ascorbic acid|reduced iron|ferrous (sulfate|sulphate|fumarate|gluconate)|iron|zinc (oxide|sulfate|sulphate)|calcium (carbonate|citrate|phosphate)|tricalcium phosphate|magnesium oxide|potassium iodide|sodium selenite|biotin|pantothen(ate|ic acid)|minerals)\b/;

/** Names that look like they came from a lab: chemical endings, numbers, salts. Used for unknown names. */
const CHEMICAL = /\b\w*(phosphates?|sulfates?|sulphates?|sulfites?|sulphites?|nitrates?|nitrites?|benzoates?|sorbates?|propionates?|citrates?|lactates?|glutamates?|inosinates?|guanylates?|stearates?|oleates?|palmitates?|silicates?|carbonates?|hydroxides?|dioxides?|oxides?|chlorides?|acetates?|tartrates?|gluconates?|alginates?|carrageenans?|lactylates?|glycerides?|dextrins?|caseinates?|polysorbates?|sucralose|aspartame|acesulfame)\b|\b(mono|di|tri|tetra|poly)[- ]?(and[- ])?\w+(ate|ide|ine|ol|yl)s?\b|\b(sodium|potassium|calcium|magnesium|ammonium|ferric|ferrous)\b|\b\w+ic acid\b|\be ?\d{3,4}[a-f]?\b|\b(hydroly[sz]ed|isolates?|modified|maltodextrin|gums?|glycol|esters?|sorbitan|lecithin|emulsifiers?|stabili[sz]ers?|thickeners?|preservatives?|antioxidants?|acidity regulators?|flavou?r enhancers?|colou?rs?|flavou?rings?)\b/;

export type KitchenClass = 'kitchen' | 'unfamiliar' | 'nutrient';

export function kitchenClass(ing: Pick<Ingredient, 'canonical_name' | 'inci_name' | 'e_number' | 'traits' | 'history_of_use' | 'undisclosed_mixture'>): KitchenClass {
  const name = ing.canonical_name.toLowerCase().trim();
  if (NUTRIENT.test(name)) return 'nutrient';
  if (PANTRY.test(name)) return 'kitchen';
  if (ing.undisclosed_mixture) return 'unfamiliar'; // "natural flavours": you can't cook with an unknown mixture
  const t = traitsOf(ing);
  if (ing.e_number || ['upf-marker', 'refined-starch', 'sweetener', 'sugar-alcohol', 'artificial-colour', 'trans-fat', 'additive'].some((x) => t.has(x as Trait))) return 'unfamiliar';
  if (ing.history_of_use === 'traditional') return 'kitchen';
  return CHEMICAL.test(name) ? 'unfamiliar' : 'kitchen';
}

/** For names the database doesn't know: only call it unfamiliar when it plainly looks industrial. */
export function kitchenClassFromName(raw: string): KitchenClass | null {
  const n = raw.toLowerCase().trim();
  if (NUTRIENT.test(n)) return 'nutrient';
  if (PANTRY.test(n)) return 'kitchen';
  if (CHEMICAL.test(n) || traitsFromName(n).some((t) => t === 'upf-marker' || t === 'artificial-colour' || t === 'trans-fat')) return 'unfamiliar';
  return null;
}
