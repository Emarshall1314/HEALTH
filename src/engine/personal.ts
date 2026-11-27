// Personal rules: things you want to avoid, whatever the score says. Pure.
// An avoid entry is an ingredient id, or a tag that covers a group of ingredients.
import type { Concern, Ingredient } from './types';

export interface AvoidTag {
  id: string;
  label: string;
  matches(ing: Ingredient, concerns: Concern[]): boolean;
}

const name = (i: Ingredient) => `${i.canonical_name} ${i.inci_name ?? ''}`.toLowerCase();
const hasConcern = (cs: Concern[], pred: (c: Concern) => boolean) => cs.some(pred);

export const AVOID_TAGS: AvoidTag[] = [
  { id: 'tag:fragrance', label: 'Fragrance and flavourings (undisclosed mixtures)', matches: (i) => !!i.undisclosed_mixture },
  { id: 'tag:fragrance-allergen', label: 'Fragrance allergens (EU-labelled)', matches: (_i, c) => hasConcern(c, (x) => x.ruleId === 'sensitizer' || x.ruleId === 'strong_sensitizer') },
  { id: 'tag:paraben', label: 'Parabens', matches: (i) => /paraben/.test(name(i)) },
  { id: 'tag:sulfate', label: 'Sulfate surfactants (SLS, SLES)', matches: (i) => /\b(lauryl|laureth|coco)[- ]?sul(f|ph)ate\b/.test(name(i)) },
  { id: 'tag:retinoid', label: 'Retinoids (vitamin A derivatives)', matches: (i) => /\bretin(ol|yl|al|oic)/.test(name(i)) },
  { id: 'tag:cancer', label: 'Anything flagged as a cancer hazard', matches: (_i, c) => hasConcern(c, (x) => x.endpoint === 'cancer') },
  { id: 'tag:reproductive', label: 'Anything flagged for reproductive harm', matches: (_i, c) => hasConcern(c, (x) => x.endpoint === 'reproductive') },
  { id: 'tag:endocrine', label: 'Known or suspected hormone disruptors', matches: (_i, c) => hasConcern(c, (x) => x.endpoint === 'endocrine') },
  { id: 'tag:sweetener', label: 'Non-sugar sweeteners', matches: (i) => { const n = Number((i.e_number ?? '').replace(/\D/g, '')); return n >= 950 && n <= 969; } },
  { id: 'tag:colour', label: 'Added colours', matches: (i) => /^colou?r/.test(i.category) || /^E1\d\d/.test(i.e_number ?? '') },
];

/** Sensitivities are named groups of tags. */
export const SENSITIVITIES: { id: string; label: string; tags: string[] }[] = [
  { id: 'fragrance-allergy', label: 'Fragrance allergy', tags: ['tag:fragrance', 'tag:fragrance-allergen'] },
  { id: 'pregnancy', label: 'Pregnancy', tags: ['tag:retinoid', 'tag:reproductive', 'tag:endocrine'] },
  { id: 'sensitive-skin', label: 'Sensitive skin', tags: ['tag:fragrance', 'tag:fragrance-allergen', 'tag:sulfate'] },
];

export interface PersonalRules {
  /** Ingredient ids and tag ids. */
  avoid: string[];
  /** Sensitivity ids. */
  sensitivities: string[];
}

/** Why this ingredient triggers an alert, or null. */
export function personalAlert(ing: Ingredient, concerns: Concern[], rules: PersonalRules): string | null {
  if (rules.avoid.includes(ing.id)) return `${ing.canonical_name} is on your avoid list`;
  for (const t of AVOID_TAGS) {
    if (rules.avoid.includes(t.id) && t.matches(ing, concerns)) return `${ing.canonical_name}: ${t.label.toLowerCase()} (on your avoid list)`;
  }
  for (const s of SENSITIVITIES) {
    if (!rules.sensitivities.includes(s.id)) continue;
    const t = AVOID_TAGS.find((x) => s.tags.includes(x.id) && x.matches(ing, concerns));
    if (t) return `${ing.canonical_name}: ${t.label.toLowerCase()} (${s.label.toLowerCase()})`;
  }
  return null;
}
