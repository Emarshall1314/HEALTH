// "How was this calculated": plain-language breakdowns of a product score and a nutrition score.
// Pure functions over the engine's own outputs, so the explanation can never drift from the maths.
import type { NutritionScore } from './nutrition';
import { bandFor, defaultRubric, type Rubric } from './rubric';
import type { ProductScore } from './types';

export interface ExplainLine {
  label: string;
  value: string;
  detail?: string;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const bandName = (score: number, rubric: Rubric) => rubric.bands.find((b) => b.id === bandFor(score, rubric))!.label;

export function explainProduct(s: ProductScore, rubric: Rubric = defaultRubric): ExplainLine[] {
  const leaves = s.items.filter((i) => !i.isParent);
  const matched = leaves.filter((i) => i.score).length;
  const lines: ExplainLine[] = [
    {
      label: 'Recognised',
      value: `${matched} of ${leaves.length} ingredients`,
      detail: `${pct(s.matchedShare)} of the list by weight. Unrecognised ingredients are left out of the score and lower the confidence; they are never treated as safe.`,
    },
  ];
  if (s.weightedAverage === null) {
    lines.push({ label: 'Score', value: 'None', detail: 'No ingredient was recognised, so there is nothing to score.' });
    return lines;
  }
  if (s.kitchen) {
    const k = rubric.food_quality.kitchen;
    const known = s.kitchen.kitchen.length + s.kitchen.unfamiliar.length;
    lines.push({
      label: 'Kitchen ingredients',
      value: `${s.kitchen.kitchen.length} of ${known}`,
      detail: s.kitchen.unfamiliar.length
        ? `Not something you'd cook with: ${s.kitchen.unfamiliar.join(', ')}. Each costs ${k.points_per_unfamiliar} points (up to ${k.max_points}), and the score is capped as their number grows.${s.kitchen.nutrients.length ? ` Added vitamins and minerals (${s.kitchen.nutrients.join(', ')}) are not counted either way.` : ''}`
        : 'Everything here is something you could cook with.',
    });
  }
  if (s.cosmetic) {
    const cq = rubric.cosmetic_quality;
    const c = s.cosmetic;
    lines.push({
      label: 'Personal-care rules',
      value: `${c.allergens.length} allergen${c.allergens.length === 1 ? '' : 's'} · ${c.classed.length} with drawbacks`,
      detail: [
        c.allergens.length ? `Fragrance allergens: ${c.allergens.join(', ')}. Counted, not averaged away: the more there are, the lower the ceiling.` : 'No EU-labelled fragrance allergens.',
        c.fragrance.length ? 'Undisclosed fragrance: its contents are unknown, and fragrance is the most common cause of cosmetic allergy.' : '',
        c.classed.length ? `Ingredients with known drawbacks (PEG/ethoxylated, petroleum, silicone, synthetic polymer, quaternary ammonium, formaldehyde releaser): ${c.classed.join(', ')}. Each costs ${cq.points_per_class} points (up to ${cq.max_points}), and the ceiling drops as their number grows.` : '',
        c.homeRestricted.length ? `Restricted where you live and high in the list: ${c.homeRestricted.join(', ')}.` : '',
        c.bannedOtherUse.length ? `Banned for another use (food, or leave-on products): ${c.bannedOtherUse.join(', ')}. ${rubric.market_rules.other_use.penalty} points off the ingredient and ${rubric.market_rules.other_use.product_points} off the product for each (up to ${rubric.market_rules.other_use.max_points}).` : '',
      ].filter(Boolean).join(' '),
    });
  }
  lines.push({
    label: 'Weighted average',
    value: String(Math.round(s.weightedAverage)),
    detail: 'Labels list ingredients from most to least, so earlier ones count more: ingredient number i has weight 1/√i. Ingredients inside brackets share their parent\'s weight.',
  });
  if (s.cap?.stacked) {
    lines.push({
      label: 'Ceiling',
      value: `capped at ${s.cap.value}`,
      detail: `${s.cap.stacked} problems together: ${s.cap.also?.join('; ')}. Each problem sets a ceiling; with several, the lowest drops by ${rubric.product.stack_step ?? 0} for each one beyond the first, so a food that's bad in many ways can't score like one that's bad in one.`,
    });
  } else if (s.cap) {
    lines.push({
      label: 'Ceiling',
      value: `capped at ${s.cap.value}`,
      detail: `${s.cap.ingredient}: ${s.cap.reasons.join(', ')}.${s.cap.also?.length ? ` Also: ${s.cap.also.join('; ')}.` : ''} The most serious problem sets a ceiling, so one bad ingredient can't be averaged away.`,
    });
  } else if (s.issues.length) {
    lines.push({ label: 'Problems', value: `${s.issues.length}`, detail: `${s.issues.join('; ')}. The score is already below the ceilings these would set.` });
  } else {
    lines.push({ label: 'Ceiling', value: 'none', detail: 'No ingredient has a flag serious enough to cap the score.' });
  }
  lines.push({ label: 'Score', value: `${s.score} (${bandName(s.score!, rubric)})`, detail: rubric.bands.map((b) => `${b.min}–${b.max} ${b.label}`).join(' · ') });
  const avgConf = s.matchedShare > 0 ? s.confidence / s.matchedShare : 0;
  lines.push({
    label: 'Confidence',
    value: pct(s.confidence),
    detail: `Average ingredient confidence ${pct(avgConf)} × ${pct(s.matchedShare)} recognised. Ingredient confidence comes from how well studied it is (robust 90%, moderate 70%, limited 50%, none 20%), × 0.8 while an entry is unreviewed.${s.incomplete ? ` Below ${pct(rubric.product.incomplete_below_matched_share)} recognised, the score is marked Incomplete.` : ''}`,
  });
  lines.push({ label: 'Rules', value: `rubric ${s.rubricVersion}` });
  return lines;
}

const NUTRIENT_NAMES: Record<string, string> = {
  energy: 'Energy', energy_from_satfat: 'Energy from saturated fat', sugars: 'Sugars', saturated_fat: 'Saturated fat',
  satfat_ratio: 'Saturated fat share of fat', salt: 'Salt', sweeteners: 'Sweeteners', protein: 'Protein', fibre: 'Fibre',
  fvl: 'Fruit, vegetables & legumes',
};
const CATEGORY_NAMES: Record<string, string> = {
  general: 'general foods', cheese: 'cheese', red_meat: 'red meat', fats: 'fats, oils, nuts and seeds', drink: 'drinks', water: 'water',
};

export function explainNutrition(n: NutritionScore, rubric: Rubric = defaultRubric): ExplainLine[] {
  if (n.category === 'water') return [{ label: 'Nutri-Score', value: 'A', detail: 'Plain water is the only drink that gets an A.' }];
  const neg = Object.entries(n.negative).filter(([, v]) => v > 0);
  const pos = Object.entries(n.positive).filter(([, v]) => v > 0);
  const [lo, hi] = rubric.nutrition.grade_ranges[n.grade];
  return [
    { label: 'Rules', value: `Nutri-Score 2023, ${CATEGORY_NAMES[n.category]}` },
    { label: 'Points against', value: `+${neg.reduce((a, [, v]) => a + v, 0)}`, detail: neg.length ? neg.map(([k, v]) => `${NUTRIENT_NAMES[k] ?? k} ${v}`).join(', ') : 'none' },
    {
      label: 'Points for', value: `−${pos.reduce((a, [, v]) => a + v, 0)}`,
      detail: (pos.length ? pos.map(([k, v]) => `${NUTRIENT_NAMES[k] ?? k} ${v}`).join(', ') : 'none') + (n.proteinCounted ? '' : '. Protein is not counted when the points against are this high.'),
    },
    { label: 'Total', value: `${n.points} points → ${n.grade}`, detail: 'Fewer points is better.' },
    { label: 'Score', value: String(n.score), detail: `Grade ${n.grade} covers ${lo}–${hi} on the 0–100 scale; the exact points place it within that range.` },
    { label: 'Note', value: 'per 100 g', detail: 'Nutri-Score compares similar products (two cereals), not different kinds of food (cereal against cheese). It is separate from the ingredient score and never combined with it.' },
  ];
}
