// How well a food fits a diet. Pure; every number comes from rubric.json "diets".
import type { Nutriments } from './nutrition';
import { defaultRubric, type Rubric } from './rubric';
import { kitchenClass, kitchenClassFromName, traitsOf, type Trait } from './traits';
import type { ProductScore } from './types';

type ForbidRule = string | { trait: string; except: string[] };

export interface DietDef {
  id: string;
  label: string;
  group: string;
  kind: 'strict' | 'pattern';
  forbid?: ForbidRule[];
  check?: string[];
  avoid?: Record<string, number>;
  favour?: string[];
  nutrition?: { field: keyof Nutriments | 'net_carbs'; label: string; good: number; ok: number; higher_is_better?: boolean }[];
  max_ingredients?: number;
  use_nova?: boolean;
  /** Strict diets with a pattern on top (whole-food plant-based). */
  pattern?: Omit<DietDef, 'id' | 'label' | 'group' | 'kind' | 'pattern'>;
}

export interface DietsConfig {
  share_points: number; presence_points: number; ok_points: number; poor_points: number; too_many_ingredients_points: number;
  favour_bonus: number; nova_points: Record<string, number>; bands: { id: string; label: string; min: number }[]; list: DietDef[];
}

export type Verdict = 'fits' | 'mostly' | 'partly' | 'poor' | 'doesnt' | 'check' | 'unknown';

export interface DietFit {
  dietId: string;
  label: string;
  verdict: Verdict;
  verdictLabel: string;
  /** Pattern diets only. */
  score?: number;
  reasons: string[];
  conflicts: { ingredient: string; why: string }[];
}

const TRAIT_WORDS: Record<string, string> = {
  meat: 'meat', 'red-meat': 'red meat', poultry: 'poultry', fish: 'fish', seafood: 'shellfish', 'animal-tissue': 'animal-derived (e.g. gelatin)',
  insect: 'insect-derived', dairy: 'dairy', egg: 'egg', honey: 'honey/bee product', 'maybe-animal': 'may be animal-derived', 'not-vegan': 'not vegan',
  'not-vegetarian': 'not vegetarian', gluten: 'gluten', 'maybe-gluten': 'may contain gluten (oats)', grain: 'grain', 'whole-grain': 'whole grain',
  'refined-grain': 'refined grain', 'refined-starch': 'refined starch', legume: 'legume', soy: 'soy', peanut: 'peanut', nut: 'nuts', potato: 'potato',
  corn: 'corn', 'added-sugar': 'added sugar', sweetener: 'sweetener', 'sugar-alcohol': 'sugar alcohol', 'seed-oil': 'seed/vegetable oil',
  'olive-oil': 'olive oil', vegetable: 'vegetables', fruit: 'fruit', alcohol: 'alcohol', additive: 'additive', 'upf-marker': 'ultra-processing marker',
};
const word = (t: string) => TRAIT_WORDS[t] ?? t;

export const dietsConfig = (rubric: Rubric = defaultRubric) => (rubric as unknown as { diets: DietsConfig }).diets;
export const dietList = (rubric: Rubric = defaultRubric) => dietsConfig(rubric).list;

interface Leaf { name: string; weight: number; traits: Set<Trait> | null; nutrient: boolean }

function leavesOf(s: ProductScore): Leaf[] {
  return s.items.filter((i) => !i.isParent).map((i) => ({
    name: i.score?.name ?? i.name,
    weight: i.weight,
    traits: i.match.ingredient ? traitsOf(i.match.ingredient) : null,
    nutrient: (i.match.ingredient ? kitchenClass(i.match.ingredient) : kitchenClassFromName(i.name)) === 'nutrient',
  }));
}

function forbidden(rule: ForbidRule, traits: Set<Trait>): string | null {
  if (typeof rule === 'string') return traits.has(rule as Trait) ? rule : null;
  return traits.has(rule.trait as Trait) && !rule.except.some((e) => traits.has(e as Trait)) ? rule.trait : null;
}

function nutrientValue(n: Nutriments, field: string): number | undefined {
  if (field === 'net_carbs') return n.carbs === undefined ? undefined : Math.max(0, n.carbs - (n.fibre ?? 0));
  const v = (n as unknown as Record<string, unknown>)[field];
  return typeof v === 'number' ? v : undefined;
}

function patternScore(def: Omit<DietDef, 'id' | 'label' | 'group' | 'kind' | 'pattern'>, leaves: Leaf[], ctx: { nutriments?: Nutriments | null; novaGroup?: number }, cfg: DietsConfig) {
  let score = 100;
  const reasons: { pts: number; text: string }[] = [];
  const conflicts: DietFit['conflicts'] = [];
  for (const [trait, w] of Object.entries(def.avoid ?? {})) {
    const hits = leaves.filter((l) => l.traits?.has(trait as Trait));
    if (!hits.length) continue;
    const share = hits.reduce((a, l) => a + l.weight, 0);
    const pts = Math.max(cfg.presence_points * w, cfg.share_points * share * w);
    score -= pts;
    reasons.push({ pts, text: `Contains ${word(trait)}: ${hits.slice(0, 3).map((h) => h.name).join(', ')}${hits.length > 3 ? '…' : ''}` });
    for (const h of hits) conflicts.push({ ingredient: h.name, why: word(trait) });
  }
  for (const rule of def.nutrition ?? []) {
    const v = ctx.nutriments ? nutrientValue(ctx.nutriments, rule.field) : undefined;
    if (v === undefined) { reasons.push({ pts: 0, text: `No ${rule.label} figure: add the nutrition panel for a full check` }); continue; }
    const good = rule.higher_is_better ? v >= rule.good : v <= rule.good;
    const ok = rule.higher_is_better ? v >= rule.ok : v <= rule.ok;
    const pts = good ? 0 : ok ? cfg.ok_points : cfg.poor_points;
    score -= pts;
    reasons.push({ pts, text: `${rule.label[0].toUpperCase()}${rule.label.slice(1)} ${Math.round(v * 10) / 10} g per 100 g (${good ? 'good' : ok ? 'moderate' : rule.higher_is_better ? 'low' : 'high'})` });
  }
  if (def.use_nova && ctx.novaGroup) {
    const pts = cfg.nova_points[String(ctx.novaGroup)] ?? 0;
    score -= pts;
    if (pts) reasons.push({ pts, text: `Processing level NOVA ${ctx.novaGroup} of 4` });
  }
  // Added vitamins and minerals don't make a food less whole: they aren't counted.
  const counted = leaves.filter((l) => !l.nutrient).length;
  if (def.max_ingredients && counted > def.max_ingredients) {
    score -= cfg.too_many_ingredients_points;
    reasons.push({ pts: cfg.too_many_ingredients_points, text: `${counted} ingredients${counted < leaves.length ? ' plus added vitamins and minerals' : ''} (whole foods usually have few)` });
  }
  const top = leaves.slice(0, 3).filter((l) => def.favour?.some((f) => l.traits?.has(f as Trait)));
  if (top.length) {
    score += cfg.favour_bonus;
    reasons.push({ pts: -cfg.favour_bonus, text: `Mainly ${[...new Set(top.flatMap((l) => def.favour!.filter((f) => l.traits?.has(f as Trait)).map(word)))].join(', ')}` });
  }
  score = Math.max(0, Math.min(100, Math.round(score)));
  return { score, reasons: reasons.sort((a, b) => b.pts - a.pts).map((r) => r.text), conflicts };
}

export function dietFit(
  diet: DietDef, s: ProductScore, ctx: { nutriments?: Nutriments | null; novaGroup?: number } = {}, rubric: Rubric = defaultRubric,
): DietFit {
  const cfg = dietsConfig(rubric);
  const leaves = leavesOf(s);
  const unknown = leaves.filter((l) => !l.traits);
  const band = (score: number) => cfg.bands.find((b) => score >= b.min) ?? cfg.bands[cfg.bands.length - 1];
  const base = { dietId: diet.id, label: diet.label };

  if (diet.kind === 'strict') {
    const conflicts: DietFit['conflicts'] = [];
    const checks: DietFit['conflicts'] = [];
    for (const l of leaves) {
      if (!l.traits) continue;
      for (const r of diet.forbid ?? []) { const t = forbidden(r, l.traits); if (t) { conflicts.push({ ingredient: l.name, why: word(t) }); break; } }
      for (const c of diet.check ?? []) if (l.traits.has(c as Trait) && !conflicts.some((x) => x.ingredient === l.name)) checks.push({ ingredient: l.name, why: word(c) });
    }
    if (conflicts.length) {
      return { ...base, verdict: 'doesnt', verdictLabel: "Doesn't fit", reasons: conflicts.slice(0, 4).map((c) => `${c.ingredient}: ${c.why}`), conflicts };
    }
    if (checks.length) {
      return { ...base, verdict: 'check', verdictLabel: 'Check', reasons: checks.slice(0, 4).map((c) => `${c.ingredient}: ${c.why}`), conflicts: checks };
    }
    if (unknown.length) {
      return { ...base, verdict: 'unknown', verdictLabel: "Can't confirm", reasons: [`${unknown.length} ingredient${unknown.length === 1 ? '' : 's'} not recognised: ${unknown.slice(0, 3).map((u) => u.name).join(', ')}`], conflicts: [] };
    }
    if (diet.pattern) {
      const p = patternScore(diet.pattern, leaves, ctx, cfg);
      const b = band(p.score);
      return { ...base, verdict: b.id as Verdict, verdictLabel: b.label, score: p.score, reasons: p.reasons.slice(0, 4), conflicts: p.conflicts };
    }
    return { ...base, verdict: 'fits', verdictLabel: 'Fits', reasons: ['No ingredients this diet excludes'], conflicts: [] };
  }

  const p = patternScore(diet, leaves, ctx, cfg);
  const b = band(p.score);
  const reasons = [...p.reasons];
  if (unknown.length) reasons.push(`${unknown.length} ingredient${unknown.length === 1 ? '' : 's'} not recognised, not counted`);
  return { ...base, verdict: b.id as Verdict, verdictLabel: b.label, score: p.score, reasons: reasons.slice(0, 5), conflicts: p.conflicts };
}
