// Product score: position-weighted average with a worst-ingredient ceiling.
import { bandFor, defaultRubric, severityRank, type Rubric } from './rubric';
import { personalAlert } from './personal';
import { cosmeticClasses, cosmeticClassesFromName, isFragranceName } from './cosmetic';
import { kitchenClass, kitchenClassFromName, traitsFromName, traitsOf } from './traits';
import { bannedElsewhereNotes, scoreIngredient } from './scoreIngredient';
import type {
  BannedElsewhereNote, Concern, IngredientScore, IngredientStore, MatchResult, ProductItemResult,
  ProductScore, ScoringContext, Severity, UseType,
} from './types';

export interface PersonalPrefs {
  /** Ingredient ids, tag ids ("tag:paraben") and words ("text:peanut", matched against the label text). */
  avoid?: string[];
  /** Sensitivity ids ("fragrance-allergy", "pregnancy", ...). */
  sensitivities?: string[];
}

/** 1/sqrt(i) position weights, normalized to sum to `total`. */
export function positionWeights(n: number, total = 1): number[] {
  const raw = Array.from({ length: n }, (_, i) => 1 / Math.sqrt(i + 1));
  const sum = raw.reduce((a, b) => a + b, 0);
  return raw.map((w) => (w / sum) * total);
}

function anyMatched(ms: MatchResult[]): boolean {
  return ms.some((m) => !!m.ingredient || anyMatched(m.children));
}

/** Flatten to leaf items; children split their parent's weight by position. */
function flatten(matches: MatchResult[], total: number, out: ProductItemResult[]) {
  const weights = positionWeights(matches.length, total);
  matches.forEach((m, i) => {
    // Children are what get scored ("chocolate (sugar, cocoa butter)"), so a sub-ingredient like
    // potassium bromate inside "enriched flour (…)" is never hidden by the parent matching.
    // Only when no child is recognised does a matched parent stand in ("water (aqua)" either way).
    if (m.children.length > 0 && (anyMatched(m.children) || !m.ingredient)) {
      out.push({ name: m.item.name, weight: 0, match: m, isParent: true });
      flatten(m.children, weights[i], out);
    } else {
      out.push({ name: m.item.name, weight: weights[i], match: m, isParent: false });
    }
  });
}

export function scoreProduct(
  matches: MatchResult[],
  store: IngredientStore,
  ctx: ScoringContext,
  prefs: PersonalPrefs = {},
  rubric: Rubric = defaultRubric,
): ProductScore {
  const items: ProductItemResult[] = [];
  flatten(matches, 1, items);

  const leaves = items.filter((i) => !i.isParent);
  const unknowns: string[] = [];
  const uncertain: ProductScore['uncertain'] = [];
  const notes: BannedElsewhereNote[] = [];
  const alerts: string[] = [];
  const seenNotes = new Set<string>();

  let wSum = 0, sSum = 0, cSum = 0, totalW = 0;
  let worst: { score: IngredientScore; severity: Severity } | undefined;

  // Words you avoid are checked against the label text itself, so they alert even for unknown ingredients.
  const words = (prefs.avoid ?? []).filter((a) => a.startsWith('text:')).map((a) => a.slice(5).toLowerCase()).filter(Boolean);
  for (const leaf of leaves) {
    const text = `${leaf.match.item.raw} ${leaf.match.ingredient?.canonical_name ?? ''}`.toLowerCase();
    for (const w of words) {
      const msg = `"${w}" is on your avoid list (${leaf.match.item.name})`;
      if (text.includes(w) && !alerts.includes(msg)) alerts.push(msg);
    }
  }
  for (const leaf of leaves) {
    totalW += leaf.weight;
    const ing = leaf.match.ingredient;
    if (!ing) {
      if (leaf.match.uncertain) {
        uncertain.push({ text: leaf.name, candidate: leaf.match.uncertain.candidate.canonical_name, similarity: leaf.match.uncertain.similarity });
      }
      unknowns.push(leaf.name);
      continue;
    }
    const s = scoreIngredient(ing, store, ctx, rubric);
    leaf.score = s;
    wSum += leaf.weight;
    sSum += leaf.weight * s.score;
    cSum += leaf.weight * s.confidence;
    if (!worst || severityRank(s.severity, rubric) > severityRank(worst.severity, rubric)) {
      worst = { score: s, severity: s.severity };
    }
    for (const n of bannedElsewhereNotes(ing, store, ctx)) {
      const k = `${n.ingredientId}|${n.market}|${n.use}|${n.status}`;
      if (!seenNotes.has(k)) { seenNotes.add(k); notes.push(n); }
    }
    const alert = personalAlert(ing, s.concerns, { avoid: prefs.avoid ?? [], sensitivities: prefs.sensitivities ?? [] });
    if (alert && !alerts.includes(alert)) alerts.push(alert);
  }

  const matchedShare = totalW > 0 ? wSum / totalW : 0;
  const weightedAverage = wSum > 0 ? sSum / wSum : null;
  const confidence = wSum > 0 ? (cSum / wSum) * matchedShare : 0;

  let score = weightedAverage;
  // Foods: ingredients you'd cook with versus ones you've never heard of.
  let kitchen: ProductScore['kitchen'];
  if (ctx.useType === 'ingested') {
    kitchen = kitchenSummary(leaves);
    const k = rubric.food_quality.kitchen;
    if (score !== null && kitchen.unfamiliar.length) score = Math.max(0, score - Math.min(k.max_points, k.points_per_unfamiliar * kitchen.unfamiliar.length));
  }
  // Personal care: allergens, undisclosed fragrance, ingredient groups with known drawbacks, restrictions at home.
  let cosmetic: ProductScore['cosmetic'];
  if (ctx.useType !== 'ingested') {
    cosmetic = cosmeticSummary(leaves, rubric);
    const cq = rubric.cosmetic_quality;
    const points = Math.min(cq.max_points, cq.points_per_class * cosmetic.classed.length) * (ctx.useType === 'rinse-off' ? rubric.rinse_off.topical_penalty_multiplier : 1);
    if (score !== null && points) score = Math.max(0, score - points);
    const ou = rubric.market_rules.other_use;
    if (score !== null && ou && cosmetic.bannedOtherUse.length) score = Math.max(0, score - Math.min(ou.max_points, ou.product_points * cosmetic.bannedOtherUse.length));
  }
  // Ceilings: from the most serious ingredient flag, and (foods) from what the product is made of.
  const caps: NonNullable<ProductScore['cap']>[] = [];
  if (worst) {
    const capValue = rubric.severity_caps[worst.severity];
    if (capValue !== undefined) {
      // Only penalties that actually counted (largest per endpoint), so IARC 2B + Prop 65 reads once.
      const counted = new Set(worst.score.steps.filter((st) => st.counted || st.kind === 'cap').map((st) => st.ruleId));
      const reasons = dedupe(worst.score.concerns.filter((c) => c.severity !== 'none' && counted.has(c.ruleId)).map((c) => c.label));
      caps.push({ value: capValue, ingredient: worst.score.name, severity: worst.severity, reasons });
    }
  }
  if (ctx.useType === 'ingested') caps.push(...foodCaps(leaves, rubric));
  else if (cosmetic) caps.push(...cosmeticCaps(cosmetic, ctx.useType, rubric));
  // Everything that limits this product, most serious first (shown even when the score is already lower).
  const describe = (c: (typeof caps)[number]) => `${c.ingredient === PRODUCT ? '' : `${c.ingredient}: `}${c.reasons.join(', ')}`;
  const sortedCaps = [...caps].sort((a, b) => a.value - b.value);
  const issues = sortedCaps.map(describe);
  let cap: ProductScore['cap'];
  // Several problems together lower the ceiling further: a food that's bad in five ways isn't the same as one bad in one.
  const step = rubric.product.stack_step ?? 0;
  if (step && caps.length > 1 && (rubric.product.stack_applies_to ?? []).includes(ctx.useType)) {
    const lowest = sortedCaps[0];
    const stackedValue = Math.max(rubric.product.stack_floor ?? 0, lowest.value - step * (caps.length - 1));
    caps.push({ value: stackedValue, ingredient: PRODUCT, severity: lowest.severity, reasons: [`${caps.length} problems together`], stacked: caps.length });
  }
  if (score !== null) {
    const binding = caps.filter((c) => score! > c.value).sort((a, b) => a.value - b.value);
    if (binding.length) {
      // "Also" lists every other problem, not only ceilings reached: a trans-fat cap shouldn't hide "sugar first".
      cap = { ...binding[0], also: sortedCaps.filter((c) => c !== binding[0]).map(describe) };
      score = binding[0].value;
    }
  }

  const incomplete = matchedShare < rubric.product.incomplete_below_matched_share;
  const rounded = score === null ? null : Math.round(score);

  // Top concerns: by severity, then by ingredient weight.
  const all: { ingredient: string; concern: Concern; weight: number }[] = [];
  for (const leaf of leaves) {
    for (const c of leaf.score?.concerns ?? []) {
      if (c.severity === 'none') continue;
      all.push({ ingredient: leaf.score!.name, concern: c, weight: leaf.weight });
    }
  }
  all.sort((a, b) => severityRank(b.concern.severity, rubric) - severityRank(a.concern.severity, rubric) || b.weight - a.weight);
  const topConcerns: ProductScore['topConcerns'] = [];
  const seenIng = new Set<string>();
  for (const c of all) {
    if (seenIng.has(c.ingredient)) continue;
    seenIng.add(c.ingredient);
    topConcerns.push({ ingredient: c.ingredient, concern: c.concern });
    if (topConcerns.length >= rubric.product.top_concerns) break;
  }

  let headline: string;
  if (rounded === null) headline = 'No ingredients recognised';
  else if (cap?.stacked) headline = `${cap.stacked} problems together: ${issues.join('; ')}.`;
  else if (cap) headline = `${cap.ingredient === PRODUCT ? 'Capped' : `Capped by ${cap.ingredient}`}: ${cap.reasons.join(', ')}.${cap.also?.length ? ` Also: ${cap.also.join('; ')}.` : ''}`;
  else if (issues.length) headline = `Why it's low: ${issues.join('; ')}.`;
  else if (topConcerns.length) headline = `Main concern: ${topConcerns[0].ingredient} (${topConcerns[0].concern.label}).`;
  else if (cosmetic?.bannedOtherUse.length) headline = `Banned for another use: ${cosmetic.bannedOtherUse.join(', ')}. A small deduction; see the notes below.`;
  else headline = notes.length ? 'No flagged ingredients for this kind of product. See the notes on bans for other uses or countries.' : 'No flagged ingredients.';
  if (incomplete && rounded !== null) headline = `Incomplete: ${Math.round(matchedShare * 100)}% of ingredients recognised. ${headline}`;

  return {
    score: rounded,
    weightedAverage,
    band: rounded === null ? null : bandFor(rounded, rubric),
    confidence,
    matchedShare,
    incomplete,
    cap,
    headline,
    topConcerns,
    items,
    unknowns,
    uncertain,
    bannedElsewhere: notes,
    alerts,
    rubricVersion: rubric.version,
    ...(kitchen && { kitchen }),
    ...(cosmetic && { cosmetic }),
    issues,
  };
}

const PRODUCT = 'This product';

/** Personal care: who is a fragrance allergen, an undisclosed fragrance, in a group with known drawbacks, or restricted at home. */
function cosmeticSummary(leaves: ProductItemResult[], rubric: Rubric): NonNullable<ProductScore['cosmetic']> {
  const out: NonNullable<ProductScore['cosmetic']> = { allergens: [], fragrance: [], classed: [], formaldehyde: [], homeRestricted: [], bannedOtherUse: [] };
  for (const [pos, l] of leaves.entries()) {
    const name = l.score?.name ?? l.match.item.name;
    const concerns = l.score?.concerns ?? [];
    if (concerns.some((c) => c.ruleId === 'sensitizer' || c.ruleId === 'strong_sensitizer')) out.allergens.push(name);
    if ((l.match.ingredient?.undisclosed_mixture && isFragranceName(l.match.ingredient.inci_name ?? l.match.ingredient.canonical_name)) || isFragranceName(l.match.item.name)) out.fragrance.push(name);
    const classes = l.match.ingredient ? cosmeticClasses(l.match.ingredient) : cosmeticClassesFromName(l.match.item.name);
    if (classes.length) out.classed.push(name);
    if (classes.includes('formaldehyde-releaser')) out.formaldehyde.push(name);
    if (concerns.some((c) => c.ruleId === 'market_other_use')) out.bannedOtherUse.push(name);
    // "High in the list": the top third, and never below the rubric's position.
    const high = pos < Math.min(rubric.cosmetic_quality.home_restricted_max_position, Math.ceil(leaves.length / 3));
    if (high && concerns.some((c) => c.ruleId === 'home_restricted')) out.homeRestricted.push(name);
  }
  for (const k of Object.keys(out) as (keyof typeof out)[]) out[k] = dedupe(out[k]);
  return out;
}

function cosmeticCaps(c: NonNullable<ProductScore['cosmetic']>, useType: UseType, rubric: Rubric): NonNullable<ProductScore['cap']>[] {
  const cq = rubric.cosmetic_quality;
  const use = useType as 'leave-on' | 'rinse-off';
  const out: NonNullable<ProductScore['cap']>[] = [];
  const list = (xs: string[]) => (xs.length ? ` (${xs.slice(0, 4).join(', ')}${xs.length > 4 ? ', …' : ''})` : '');
  const ac = (cq.allergen_caps[use] ?? []).find((x) => c.allergens.length >= x.min_count);
  if (ac) out.push({ value: ac.cap, ingredient: PRODUCT, severity: 'low', reasons: [`${cq.allergen_cap_label.replace('{n}', String(c.allergens.length)).replace('{s}', c.allergens.length === 1 ? '' : 's')}${list(c.allergens)}`] });
  const fc = cq.fragrance_cap[use];
  if (fc !== undefined && c.fragrance.length) out.push({ value: fc, ingredient: c.fragrance[0], severity: 'low', reasons: [cq.fragrance_label] });
  if (c.formaldehyde.length) out.push({ value: cq.formaldehyde_cap, ingredient: c.formaldehyde[0], severity: 'moderate', reasons: [cq.class_penalties['formaldehyde-releaser']?.label ?? 'releases formaldehyde'] });
  const cc = cq.class_caps.find((x) => c.classed.length >= x.min_count);
  if (cc) out.push({ value: cc.cap, ingredient: PRODUCT, severity: 'low', reasons: [`${cq.class_cap_label.replace('{n}', String(c.classed.length))}${list(c.classed)}`] });
  if (c.homeRestricted.length) out.push({ value: cq.home_restricted_cap, ingredient: c.homeRestricted[0], severity: 'none', reasons: [`${cq.home_restricted_label}, high in the list`] });
  return out;
}

/** Which ingredients you'd find in a kitchen. Unknown names count as unfamiliar only when they plainly look industrial. */
function kitchenSummary(leaves: ProductItemResult[]): NonNullable<ProductScore['kitchen']> {
  const out: NonNullable<ProductScore['kitchen']> = { kitchen: [], unfamiliar: [], nutrients: [], unknown: [] };
  for (const l of leaves) {
    const name = l.score?.name ?? l.match.item.name;
    const c = l.match.ingredient ? kitchenClass(l.match.ingredient) : kitchenClassFromName(l.match.item.name);
    (c === 'kitchen' ? out.kitchen : c === 'unfamiliar' ? out.unfamiliar : c === 'nutrient' ? out.nutrients : out.unknown).push(name);
  }
  for (const k of Object.keys(out) as (keyof typeof out)[]) out[k] = dedupe(out[k]);
  return out;
}

/** Product-level ceilings for foods. Unrecognised ingredients count too when their name gives them away. */
function foodCaps(leaves: ProductItemResult[], rubric: Rubric): NonNullable<ProductScore['cap']>[] {
  const r = rubric.food_quality.product_rules;
  const traitsOfLeaf = (l: ProductItemResult) => (l.match.ingredient ? traitsOf(l.match.ingredient) : new Set(traitsFromName(l.match.item.name)));
  const named = (l: ProductItemResult) => l.score?.name ?? l.match.item.name;
  const out: NonNullable<ProductScore['cap']>[] = [];
  const byWeight = [...leaves].sort((a, b) => b.weight - a.weight);
  if (byWeight[0] && traitsOfLeaf(byWeight[0]).has('added-sugar')) out.push({ value: r.sugar_first.cap, ingredient: named(byWeight[0]), severity: 'high', reasons: [r.sugar_first.label] });
  const sugars = dedupe(leaves.filter((l) => traitsOfLeaf(l).has('added-sugar')).map(named));
  if (sugars.length >= r.many_sugars.min_count) out.push({ value: r.many_sugars.cap, ingredient: PRODUCT, severity: 'high', reasons: [r.many_sugars.label.replace('{n}', String(sugars.length))] });
  const k = rubric.food_quality.kitchen;
  const unfamiliar = kitchenSummary(leaves).unfamiliar;
  const kc = k.caps.find((c) => unfamiliar.length >= c.min_count);
  if (kc) out.push({ value: kc.cap, ingredient: PRODUCT, severity: 'moderate', reasons: [k.cap_label.replace('{n}', String(unfamiliar.length))] });
  const dyes = dedupe(leaves.filter((l) => traitsOfLeaf(l).has('artificial-colour')).map(named));
  if (dyes.length && r.artificial_colours) out.push({ value: r.artificial_colours.cap, ingredient: PRODUCT, severity: 'low', reasons: [r.artificial_colours.label.replace('{names}', dyes.join(', '))] });
  const trans = leaves.find((l) => traitsOfLeaf(l).has('trans-fat'));
  if (trans) out.push({ value: r.trans_fat.cap, ingredient: named(trans), severity: 'critical', reasons: [r.trans_fat.label] });
  return out;
}

function dedupe(xs: string[]): string[] {
  return [...new Set(xs)];
}
