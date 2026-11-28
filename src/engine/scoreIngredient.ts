// Deterministic ingredient scoring. Reads only flags, market_status and history_of_use.
import { defaultRubric, maxSeverity, stepDown, type FlagRule, type Rubric } from './rubric';
import { kitchenClass, traitsOf } from './traits';
import type {
  BannedElsewhereNote, Concern, Flag, Ingredient, IngredientScore, IngredientStore, Market,
  MarketStatus, MarketUse, Route, ScoreStep, ScoringContext, Severity, UseType,
} from './types';

export function routeFor(useType: UseType): Route {
  return useType === 'ingested' ? 'oral' : 'dermal';
}

export function marketUseFor(useType: UseType): MarketUse {
  return useType === 'ingested' ? 'food' : useType;
}

function flagApplies(flag: Flag, route: Route): boolean {
  return flag.route === 'any' || flag.route === route;
}

export function ruleFor(flag: Flag, rubric: Rubric): FlagRule | undefined {
  return rubric.flag_rules.find(
    (r) => r.authority.toLowerCase() === flag.authority.toLowerCase() &&
      r.classification.toLowerCase() === flag.classification.toLowerCase(),
  );
}

/** "US-CA" is inside "US": a US federal ban applies to a California user too. */
function isHomeMarket(m: Market, home: Market): boolean {
  return m === home || (home === 'US-CA' && m === 'US');
}

function coversUse(statusUse: MarketUse, productUse: MarketUse): boolean {
  return statusUse === 'any' || statusUse === productUse;
}

function isInEffect(ms: MarketStatus, today: string, rubric: Rubric): boolean {
  if (rubric.market_rules.phase_out_counts_as_ban && (ms.status === 'banned' || ms.status === 'phasing out')) return true;
  if (ms.status === 'banned') return !ms.effective_date || ms.effective_date <= today;
  if (ms.status === 'phasing out') return !!ms.effective_date && ms.effective_date <= today;
  return false;
}

export function scoreIngredient(
  ingredient: Ingredient,
  store: Pick<IngredientStore, 'flagsFor' | 'marketStatusFor'>,
  ctx: ScoringContext,
  rubric: Rubric = defaultRubric,
): IngredientScore {
  const route = routeFor(ctx.useType);
  const productUse = marketUseFor(ctx.useType);
  const rinseOff = ctx.useType === 'rinse-off';
  const evConf = rubric.confidence.by_evidence_level[ingredient.evidence_level];
  const provMult = ingredient.status === 'provisional' ? rubric.confidence.provisional_multiplier : 1;

  if (ingredient.undisclosed_mixture) {
    return {
      ingredientId: ingredient.id, name: ingredient.canonical_name, route,
      score: rubric.undisclosed_mixture.score,
      confidence: rubric.undisclosed_mixture.confidence,
      steps: [{ kind: 'fixed', value: rubric.undisclosed_mixture.score, reason: 'Undisclosed mixture: contents unknown' }],
      concerns: [], severity: 'none',
    };
  }

  const steps: ScoreStep[] = [];
  const concerns: Concern[] = [];
  const base = rubric.base[ingredient.history_of_use];
  steps.push({ kind: 'base', value: base, reason: `History of use: ${ingredient.history_of_use.replace('_', ' ')}` });

  // ---- collect penalties from flags ----
  type Pen = ScoreStep & { severity: Severity; blocksBonus: boolean };
  const pens: Pen[] = [];
  for (const flag of store.flagsFor(ingredient.id)) {
    if (!flagApplies(flag, route)) continue;
    const rule = ruleFor(flag, rubric);
    if (!rule) continue;
    if (rule.topical_only && route !== 'dermal') continue;
    let value = rule.penalty;
    if (rinseOff && !rule.allergen) value *= rubric.rinse_off.topical_penalty_multiplier;
    pens.push({
      kind: 'penalty', value: -value, endpoint: rule.endpoint, reason: rule.label,
      source_url: flag.source_url, as_of: flag.as_of, ruleId: rule.id,
      severity: rule.severity, blocksBonus: rule.blocks_bonus !== false,
    });
    concerns.push({
      ruleId: rule.id, label: rule.label, meaning: rule.meaning, severity: rule.severity,
      endpoint: rule.endpoint, source_url: flag.source_url, as_of: flag.as_of,
    });
  }

  // ---- market status ----
  let homeBan: MarketStatus | undefined;
  let marketSeverity: Severity = 'none';
  const markets = store.marketStatusFor(ingredient.id);
  const homeAllowsOrSilent = !markets.some(
    (m) => isHomeMarket(m.market, ctx.homeMarket) && coversUse(m.use, productUse) && m.status !== 'allowed',
  );
  for (const ms of markets) {
    if (!coversUse(ms.use, productUse)) continue;
    if (isHomeMarket(ms.market, ctx.homeMarket)) {
      if (isInEffect(ms, ctx.today, rubric)) homeBan = ms;
      continue;
    }
    if (rubric.market_rules.elsewhere.statuses.includes(ms.status) && homeAllowsOrSilent) {
      marketSeverity = maxSeverity(marketSeverity, rubric.market_rules.elsewhere.severity, rubric);
      const r = rubric.market_rules.elsewhere;
      pens.push({
        kind: 'penalty', value: -r.penalty, endpoint: r.endpoint,
        reason: `${ms.status === 'banned' ? 'Banned' : `Being phased out${ms.effective_date ? ` by ${ms.effective_date}` : ''}`} in ${ms.market} (${ms.use})`,
        source_url: ms.source_url, as_of: ms.as_of, ruleId: 'market_elsewhere',
        severity: 'none', blocksBonus: true,
      });
      concerns.push({
        ruleId: 'market_elsewhere', label: `${ms.status === 'banned' ? 'banned' : 'being phased out'} in ${ms.market}`,
        severity: r.severity, endpoint: r.endpoint, source_url: ms.source_url, as_of: ms.as_of,
      });
    }
  }

  // ---- what the ingredient is (foods only): added sugar, refined starch, industrial additives, dyes, trans fat ----
  if (ctx.useType === 'ingested') {
    const traits = traitsOf(ingredient);
    for (const [trait, rule] of Object.entries(rubric.food_quality.trait_penalties)) {
      if (!traits.has(trait as never)) continue;
      const ruleId = `quality:${trait}`;
      pens.push({
        kind: 'penalty', value: -rule.penalty, endpoint: rule.endpoint, reason: rule.label, ruleId,
        ...(rule.source_url && { source_url: rule.source_url, as_of: rule.as_of }),
        severity: rule.severity ?? 'none', blocksBonus: true,
      });
      concerns.push({ ruleId, label: rule.label, meaning: rule.meaning, severity: rule.severity ?? 'none', endpoint: rule.endpoint, ...(rule.source_url && { source_url: rule.source_url, as_of: rule.as_of }) });
    }
    const k = rubric.food_quality.kitchen;
    if (kitchenClass(ingredient) === 'unfamiliar') {
      pens.push({ kind: 'penalty', value: -k.unfamiliar_penalty, endpoint: k.endpoint, reason: k.label, ruleId: 'quality:unfamiliar', severity: 'none', blocksBonus: true });
      concerns.push({ ruleId: 'quality:unfamiliar', label: k.label, severity: 'none', endpoint: k.endpoint });
    }
  }

  // ---- bonus ----
  const anyBlocking = pens.some((p) => p.blocksBonus) || !!homeBan;
  if (ingredient.evidence_level === rubric.bonus.evidence_level && !anyBlocking) {
    steps.push({ kind: 'bonus', value: rubric.bonus.value, reason: 'Well studied, no blocking flags' });
  }

  // ---- only the largest penalty per endpoint counts ----
  const largest = new Map<string, Pen>();
  for (const p of pens) {
    const cur = largest.get(p.endpoint!);
    if (!cur || p.value < cur.value) largest.set(p.endpoint!, p);
  }
  for (const p of pens) {
    const { severity: _s, blocksBonus: _b, ...step } = p;
    steps.push({ ...step, counted: largest.get(p.endpoint!) === p });
  }

  const bonusTotal = steps.filter((s) => s.kind === 'bonus').reduce((a, s) => a + s.value, 0);
  let score = Math.min(rubric.bonus.max_score, base + bonusTotal);
  for (const p of largest.values()) score += p.value;
  score = Math.max(0, score);

  // ---- severity ----
  // Flag severities step down for rinse-off; bans (here or elsewhere) never do.
  let severity: Severity = 'none';
  for (const p of pens) severity = maxSeverity(severity, p.severity, rubric);
  if (rinseOff) severity = stepDown(severity, rubric.rinse_off.severity_steps_down, rubric);
  severity = maxSeverity(severity, marketSeverity, rubric);

  if (homeBan) {
    const hb = rubric.market_rules.home_ban;
    score = Math.min(score, hb.score_cap);
    steps.push({
      kind: 'cap', value: hb.score_cap, endpoint: hb.endpoint,
      reason: `${hb.label} (${homeBan.market}, ${homeBan.use}${homeBan.status === 'phasing out' && homeBan.effective_date ? `, from ${homeBan.effective_date}` : ''}): ${homeBan.reason}`,
      source_url: homeBan.source_url, as_of: homeBan.as_of, ruleId: 'home_ban',
    });
    concerns.push({
      ruleId: 'home_ban', label: `banned in ${homeBan.market} for ${homeBan.use}`, severity: hb.severity,
      endpoint: hb.endpoint, source_url: homeBan.source_url, as_of: homeBan.as_of,
    });
    severity = hb.severity; // bans never step down
  }

  let confidence = evConf;
  if (ingredient.history_of_use === 'novel') confidence = Math.min(confidence, rubric.novel_confidence_cap);
  confidence *= provMult;

  return { ingredientId: ingredient.id, name: ingredient.canonical_name, route, score, confidence, steps, concerns, severity };
}

/** Every ban / restriction / phase-out in a non-home market, whether or not it covers this use. */
export function bannedElsewhereNotes(
  ingredient: Ingredient,
  store: Pick<IngredientStore, 'marketStatusFor'>,
  ctx: ScoringContext,
): BannedElsewhereNote[] {
  const productUse = marketUseFor(ctx.useType);
  const all = store.marketStatusFor(ingredient.id);
  const home = all.filter((m) => isHomeMarket(m.market, ctx.homeMarket));
  const notes: BannedElsewhereNote[] = [];
  for (const ms of all) {
    if (ms.status === 'allowed') continue;
    if (isHomeMarket(ms.market, ctx.homeMarket)) continue; // a ban where you live is a critical flag, not a note
    const covers = coversUse(ms.use, productUse);
    const what = ms.status === 'phasing out'
      ? `being phased out in ${ms.market} ${describeUse(ms.use)}${ms.effective_date ? ` by ${ms.effective_date}` : ''}`
      : `${ms.status === 'banned' ? 'Banned' : 'Restricted'} in ${ms.market} ${describeUse(ms.use)}`;
    let text = `${ingredient.canonical_name}: ${what.charAt(0).toUpperCase()}${what.slice(1)}`;
    if (!covers) {
      const allowedHere = all.find((m) => m.market === ms.market && coversUse(m.use, productUse) && m.status !== 'banned');
      if (allowedHere) text += `; ${allowedHere.status === 'restricted' ? 'allowed with limits' : 'allowed'} ${describeUse(allowedHere.use)}`;
    }
    const homeOk = home.every((h) => h.status === 'allowed');
    if (!isHomeMarket(ms.market, ctx.homeMarket) && homeOk) text += '. Allowed where you are';
    text += '.';
    notes.push({
      ingredientId: ingredient.id, ingredientName: ingredient.canonical_name, market: ms.market, use: ms.use,
      status: ms.status, effective_date: ms.effective_date, reason: ms.reason, source_url: ms.source_url,
      as_of: ms.as_of, coversThisUse: covers, text,
    });
  }
  return notes;
}

function describeUse(u: MarketUse): string {
  return u === 'food' ? 'food' : u === 'any' ? 'all uses' : `${u} products`;
}
