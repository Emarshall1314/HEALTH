import rubricJson from '../../rubric.json';
import type { BandId, EvidenceLevel, HistoryOfUse, Severity } from './types';

export interface FlagRule {
  id: string;
  authority: string;
  classification: string;
  endpoint: string;
  penalty: number;
  severity: Severity;
  label: string;
  meaning?: string;
  topical_only?: boolean;
  allergen?: boolean;
  blocks_bonus?: boolean;
}

type Thresholds = number[];

export interface Rubric {
  version: string;
  bands: { id: BandId; label: string; min: number; max: number }[];
  base: Record<HistoryOfUse, number>;
  novel_confidence_cap: number;
  bonus: { evidence_level: EvidenceLevel; value: number; max_score: number };
  confidence: { by_evidence_level: Record<EvidenceLevel, number>; provisional_multiplier: number };
  undisclosed_mixture: { score: number; confidence: number };
  flag_rules: FlagRule[];
  market_rules: {
    home_ban: { endpoint: string; score_cap: number; severity: Severity; label: string };
    elsewhere: { endpoint: string; penalty: number; severity: Severity; statuses: string[]; label: string };
    /** Banned for a different use than this product's (titanium dioxide in EU food, on a soap). */
    other_use: { endpoint: string; penalty: number; product_points: number; max_points: number; counts_for: Partial<Record<'food' | 'leave-on' | 'rinse-off', string[]>>; label: string };
    /** Scheduled bans are treated exactly like bans in force, in every market. */
    phase_out_counts_as_ban: boolean;
  };
  food_quality: {
    trait_penalties: Record<string, { penalty: number; endpoint: string; label: string; severity?: Severity; meaning?: string; source_url?: string; as_of?: string }>;
    kitchen: {
      unfamiliar_penalty: number; endpoint: string; label: string; points_per_unfamiliar: number; max_points: number;
      caps: { min_count: number; cap: number }[]; cap_label: string;
    };
    product_rules: {
      sugar_first: { cap: number; label: string };
      many_sugars: { min_count: number; cap: number; label: string };
      trans_fat: { cap: number; label: string };
      artificial_colours?: { cap: number; label: string };
    };
  };
  cosmetic_quality: {
    class_penalties: Record<string, { penalty: number; endpoint: string; label: string; severity?: Severity; meaning?: string; source_url?: string; as_of?: string }>;
    points_per_class: number; max_points: number;
    class_caps: { min_count: number; cap: number }[]; class_cap_label: string;
    allergen_caps: Partial<Record<'leave-on' | 'rinse-off', { min_count: number; cap: number }[]>>; allergen_cap_label: string;
    fragrance_cap: Partial<Record<'leave-on' | 'rinse-off', number>>; fragrance_label: string;
    formaldehyde_cap: number;
    home_restricted_cap: number; home_restricted_label: string;
    /** Only when it's this high in the list: limits are concentrations, and a pH adjuster at the end is far below them. */
    home_restricted_max_position: number;
  };
  severity_order: Severity[];
  severity_caps: Partial<Record<Severity, number>>;
  rinse_off: { topical_penalty_multiplier: number; severity_steps_down: number };
  product: { position_weight: 'inverse_sqrt'; incomplete_below_matched_share: number; top_concerns: number; stack_step?: number; stack_floor?: number; stack_applies_to?: string[] };
  matching: {
    fuzzy_threshold: number; fuzzy_candidate_floor: number;
    spell_min_word_length: number; spell_long_word_length: number; spell_max_edits_short: number; spell_max_edits_long: number;
    /** Spelling corrections tried per ingredient list; past it (OCR of the wrong text), unknown words stay unknown fast. */
    spell_budget_per_list: number;
  };
  nutrition: {
    grade_ranges: Record<string, [number, number]>;
    points_bounds: Record<string, Record<string, [number, number]>>;
    tables: {
      general: {
        energy_kj: Thresholds; sugars: Thresholds; saturated_fat: Thresholds; salt: Thresholds;
        protein: Thresholds; fibre: Thresholds; fvl_points: [number, number][];
        protein_excluded_from_negative: number; red_meat_protein_cap: number; grades: [string, number][];
      };
      fats: {
        energy_from_satfat_kj: Thresholds; satfat_ratio_pct: Thresholds; kj_per_g_satfat: number;
        protein_excluded_from_negative: number; grades: [string, number][];
      };
      drink: {
        energy_kj: Thresholds; sugars: Thresholds; protein: Thresholds; fvl_points: [number, number][];
        sweetener_points: number; grades: [string, number][];
      };
    };
  };
}

export const defaultRubric = rubricJson as unknown as Rubric;

export function bandFor(score: number, rubric: Rubric = defaultRubric): BandId {
  const s = Math.round(score);
  const band = rubric.bands.find((b) => s >= b.min && s <= b.max);
  return band ? band.id : 'avoid';
}

export function severityRank(sev: Severity, rubric: Rubric = defaultRubric): number {
  return rubric.severity_order.indexOf(sev);
}

export function maxSeverity(a: Severity, b: Severity, rubric: Rubric = defaultRubric): Severity {
  return severityRank(a, rubric) >= severityRank(b, rubric) ? a : b;
}

export function stepDown(sev: Severity, steps: number, rubric: Rubric = defaultRubric): Severity {
  const i = Math.max(0, severityRank(sev, rubric) - steps);
  return rubric.severity_order[i];
}
