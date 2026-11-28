// Shared types for the scoring engine. Pure data, no React, no network.

export type EvidenceLevel = 'robust' | 'moderate' | 'limited' | 'none';
export type HistoryOfUse = 'traditional' | 'long_commercial' | 'novel';
export type EntryStatus = 'curated' | 'provisional' | 'rejected';
export type Origin = 'seed' | 'OFF' | 'LLM' | 'user';
export type Domain = 'food' | 'topical' | 'both';
export type Route = 'oral' | 'dermal' | 'inhalation' | 'any';
export type UseType = 'ingested' | 'leave-on' | 'rinse-off';
export type MarketUse = 'food' | 'leave-on' | 'rinse-off' | 'any';
export type Market = 'EU' | 'UK' | 'US' | 'US-CA' | 'CA' | 'AU/NZ' | 'JP';
export type MarketStatusValue = 'allowed' | 'restricted' | 'phasing out' | 'banned';
export type Severity = 'none' | 'low' | 'moderate' | 'high' | 'critical';

export interface Ingredient {
  id: string;
  canonical_name: string;
  inci_name?: string;
  e_number?: string;
  cas_number?: string;
  category: string;
  domains: Domain;
  evidence_level: EvidenceLevel;
  history_of_use: HistoryOfUse;
  summary?: string;
  /** Where the summary came from (OFF, PubChem...). */
  summary_source?: string;
  /** JSON [{text, url}]: the reviews or listings the evidence level rests on. */
  evidence_basis?: string;
  status: EntryStatus;
  origin: Origin;
  /** Label conventions like "fragrance" / "natural flavors": contents unknown. */
  undisclosed_mixture?: boolean;
  /** Dietary traits ("dairy", "gluten", ...) from the taxonomy; see traits.ts. */
  traits?: string[];
  rubric_version?: string;
  last_reviewed?: string;
}

export interface Flag {
  ingredient_id: string;
  authority: string;
  classification: string;
  route: Route;
  detail?: string;
  as_of: string;
  source_url: string;
}

export interface MarketStatus {
  ingredient_id: string;
  market: Market;
  use: MarketUse;
  status: MarketStatusValue;
  effective_date?: string;
  reason: string;
  source_url: string;
  as_of: string;
}

export type SynonymType = 'common' | 'INCI' | 'E-number' | 'CAS' | 'CI' | 'other-language' | 'OCR-misspelling';

export interface Synonym {
  text_normalized: string;
  ingredient_id: string;
  type: SynonymType;
  lang?: string;
}

/** Read-only view of the ingredient database. SQLite implements this in the app; tests use an in-memory one. */
export interface IngredientStore {
  getIngredient(id: string): Ingredient | undefined;
  findExact(normalized: string): Ingredient | undefined;
  findByENumber(eNumber: string): Ingredient | undefined;
  findByCI(ci: string): Ingredient | undefined;
  findByCas(cas: string): Ingredient | undefined;
  /** Candidate synonyms for fuzzy matching (SQLite narrows via FTS5 trigram first). */
  fuzzyCandidates(normalized: string): Synonym[];
  /** Every word that appears in any known name, for spelling correction. */
  vocabulary(): Set<string>;
  flagsFor(ingredientId: string): Flag[];
  marketStatusFor(ingredientId: string): MarketStatus[];
}

// ---------- parsing ----------

export interface ParsedItem {
  /** Text as it appeared after normalization, before cleanup. */
  raw: string;
  /** Cleaned name used for matching. */
  name: string;
  percent?: number;
  /** Listed after "contains 2% or less of". */
  minor?: boolean;
  /** Makeup: listed after "+/-" / "may contain (+/-)": in some shades only. Scored like any ingredient. */
  shade?: boolean;
  children: ParsedItem[];
}

export interface ParseResult {
  items: ParsedItem[];
  mayContain: string[];
  /** Sentences that aren't part of the list ("Contains cocoa solids 30% minimum"). */
  notes: string[];
}

// ---------- matching ----------

/** 'variant' = exact match after dropping plurals, form words or slash alternatives; 'corrected' = after fixing OCR slips or spelling (tier 1). */
export type MatchMethod = 'exact' | 'e-number' | 'ci-number' | 'cas' | 'variant' | 'corrected' | 'fuzzy';

export interface MatchResult {
  item: ParsedItem;
  ingredient?: Ingredient;
  method?: MatchMethod;
  similarity?: number;
  /** For variant/fuzzy matches: the name it was matched as, shown as "matched as …". */
  matchedAs?: string;
  /** Fuzzy below threshold: shown to the user to confirm. Not scored. */
  uncertain?: { candidate: Ingredient; similarity: number };
  children: MatchResult[];
}

// ---------- scoring ----------

export interface ScoringContext {
  useType: UseType;
  homeMarket: Market;
  /** ISO date used to decide whether a phase-out has taken effect. */
  today: string;
}

export type StepKind = 'base' | 'bonus' | 'penalty' | 'cap' | 'fixed';

export interface ScoreStep {
  kind: StepKind;
  value: number;
  reason: string;
  endpoint?: string;
  /** False when a larger penalty in the same endpoint wins. */
  counted?: boolean;
  source_url?: string;
  as_of?: string;
  ruleId?: string;
}

export interface Concern {
  ruleId: string;
  label: string;
  meaning?: string;
  severity: Severity;
  endpoint: string;
  source_url?: string;
  as_of?: string;
}

export interface IngredientScore {
  ingredientId: string;
  name: string;
  route: Route;
  score: number;
  confidence: number;
  steps: ScoreStep[];
  concerns: Concern[];
  /** Most severe concern after escalation / rinse-off adjustment. */
  severity: Severity;
}

export interface BannedElsewhereNote {
  ingredientId: string;
  ingredientName: string;
  market: Market;
  use: MarketUse;
  status: MarketStatusValue;
  effective_date?: string;
  reason: string;
  source_url: string;
  as_of: string;
  coversThisUse: boolean;
  text: string;
}

export type BandId = 'great' | 'good' | 'caution' | 'avoid';

export interface ProductItemResult {
  name: string;
  weight: number;
  match: MatchResult;
  score?: IngredientScore;
  /** Parent items are not scored: their children are. */
  isParent: boolean;
}

export interface ProductScore {
  score: number | null;
  weightedAverage: number | null;
  band: BandId | null;
  confidence: number;
  matchedShare: number;
  incomplete: boolean;
  /** The lowest ceiling that applied; `also` lists other ceilings that were reached. */
  cap?: { value: number; ingredient: string; severity: Severity; reasons: string[]; also?: string[]; stacked?: number };
  headline: string;
  topConcerns: { ingredient: string; concern: Concern }[];
  items: ProductItemResult[];
  unknowns: string[];
  uncertain: { text: string; candidate: string; similarity: number }[];
  bannedElsewhere: BannedElsewhereNote[];
  alerts: string[];
  rubricVersion: string;
  /** Every ceiling-level problem, most serious first, whether or not it was the binding one. */
  issues: string[];
  /** Foods: ingredient names by whether you'd cook with them. */
  kitchen?: { kitchen: string[]; unfamiliar: string[]; nutrients: string[]; unknown: string[] };
  /** Personal care: fragrance allergens, undisclosed fragrance, ingredients in groups with known drawbacks, formaldehyde
   * releasers, and ingredients restricted where you live for this kind of product. */
  cosmetic?: { allergens: string[]; fragrance: string[]; classed: string[]; formaldehyde: string[]; homeRestricted: string[]; bannedOtherUse: string[] };
}
