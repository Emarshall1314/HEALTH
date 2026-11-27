import { defaultRubric } from '../../engine/rubric';
import type { EvidenceRequest } from './types';

export const AUTHORITIES = [...new Set(defaultRubric.flag_rules.map((r) => r.authority))];

export const SYSTEM_PROMPT = `You gather evidence about one food or personal-care ingredient for a personal decision aid.
Look for regulatory and hazard information (IARC, EU CosIng annexes, EFSA, FDA, Health Canada, California Prop 65, EU endocrine-disruptor lists) and for how long it has been used.
Rules:
- You gather evidence; you never score or rate the ingredient.
- Every flag must cite a URL from a reputable source you actually retrieved: a government regulator, WHO/IARC, EFSA/ECHA, NIH/PubChem/PubMed, or a peer-reviewed paper. If you cannot cite one, leave the flag out.
- If you find no real safety evidence, use evidence_level "none". Do not guess.
- history_of_use: "traditional" = eaten or used for centuries (oats, salt, olive oil); "long_commercial" = decades of approved commercial use; "novel" = recent or little studied.
- evidence_level is how much study exists, not whether it is safe: robust = many studies and regulatory reviews; moderate = some reviews; limited = few studies; none = no real data.
- authority must be one of: ${AUTHORITIES.join(', ')}.
- classification uses the authority's own wording, e.g. IARC "Group 2B", Prop 65 "cancer" or "reproductive", EU ED list "identified" or "under assessment", EU Annex III-VI "allowed with limits", EU fragrance allergen "allergen".
- summary: 2 or 3 plain sentences: what it is, why it is used, what the evidence says. No advice.`;

/** JSON schema for the answer; strict-mode compatible (all fields required, no extras). */
export const EVIDENCE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'history_of_use', 'evidence_level', 'domains', 'flags'],
  properties: {
    summary: { type: 'string' },
    history_of_use: { type: 'string', enum: ['traditional', 'long_commercial', 'novel'] },
    evidence_level: { type: 'string', enum: ['robust', 'moderate', 'limited', 'none'] },
    domains: { type: 'string', enum: ['food', 'topical', 'both'] },
    flags: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['authority', 'classification', 'route', 'source_url'],
        properties: {
          authority: { type: 'string', enum: AUTHORITIES },
          classification: { type: 'string' },
          route: { type: 'string', enum: ['oral', 'dermal', 'inhalation', 'any'] },
          source_url: { type: 'string' },
        },
      },
    },
  },
} as const;

export function userMessage(req: EvidenceRequest, jsonInText = false): string {
  const ids = [req.inci && `INCI ${req.inci}`, req.eNumber, req.cas && `CAS ${req.cas}`].filter(Boolean).join(', ');
  let msg = `Ingredient: ${req.name}${ids ? ` (${ids})` : ''}.`;
  if (req.context?.length) {
    msg += '\n\nReference pages (cite only these URLs):\n' + req.context.map((c) => `<page url="${c.url}">\n${c.text.slice(0, 6000)}\n</page>`).join('\n');
  }
  if (jsonInText) {
    msg += `\n\nAnswer with only a JSON object with keys summary, history_of_use, evidence_level, domains, flags (each flag: authority, classification, route, source_url).`;
  }
  return msg;
}

/** Pull the first JSON object out of a text answer (some providers wrap it in prose or ```json fences). */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('No JSON object in the answer');
  return JSON.parse(body.slice(start, end + 1));
}
