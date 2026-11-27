// Product score: position-weighted average with a worst-ingredient ceiling.
import { bandFor, defaultRubric, severityRank, type Rubric } from './rubric';
import { personalAlert } from './personal';
import { bannedElsewhereNotes, scoreIngredient } from './scoreIngredient';
import type {
  BannedElsewhereNote, Concern, IngredientScore, IngredientStore, MatchResult, ProductItemResult,
  ProductScore, ScoringContext, Severity,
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
  let cap: ProductScore['cap'];
  if (worst && score !== null) {
    const capValue = rubric.severity_caps[worst.severity];
    if (capValue !== undefined && score > capValue) {
      // Reasons: the concerns that reach the capping severity, plus any other concern on that ingredient.
      // Only penalties that actually counted (largest per endpoint), so IARC 2B + Prop 65 reads once.
      const counted = new Set(worst.score.steps.filter((s) => s.counted || s.kind === 'cap').map((s) => s.ruleId));
      const reasons = dedupe(
        worst.score.concerns.filter((c) => c.severity !== 'none' && counted.has(c.ruleId)).map((c) => c.label),
      );
      cap = { value: capValue, ingredient: worst.score.name, severity: worst.severity, reasons };
      score = capValue;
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
  else if (cap) headline = `Capped by ${cap.ingredient}: ${cap.reasons.join(', ')}.`;
  else if (topConcerns.length) headline = `Main concern: ${topConcerns[0].ingredient} (${topConcerns[0].concern.label}).`;
  else headline = 'No flagged ingredients.';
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
  };
}

function dedupe(xs: string[]): string[] {
  return [...new Set(xs)];
}
