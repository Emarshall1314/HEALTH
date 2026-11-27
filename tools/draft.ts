// Step 3: draft summary, history_of_use and evidence_level with Claude + web search.
// The model gathers evidence; it never produces a score. Output lands in tools/data/drafts.jsonl
// as provisional data, which build-seed applies to non-curated entries only.
//
//   ANTHROPIC_API_KEY=... npm run seed:draft -- --limit 200
//
// Costs money: each ingredient is one request with a few web searches. Start with --limit.
// Drafts are cached by normalized name + rubric version, so re-runs only do new entries.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import Anthropic from '@anthropic-ai/sdk';

import { normalizeName } from '../src/engine/normalize';
import { defaultRubric } from '../src/engine/rubric';
import { validateEvidence } from '../src/lookup/llm/validate';

const MODEL = process.env.DRAFT_MODEL ?? 'claude-opus-5-5'; // kept in config, per the spec
const DRAFTS = join(__dirname, 'data', 'drafts.jsonl');
const SEED = join(__dirname, 'out', 'seed.db');

const limitArg = process.argv.indexOf('--limit');
const LIMIT = limitArg > 0 ? Number(process.argv[limitArg + 1]) : 50;

const RECORD_TOOL: Anthropic.Beta.BetaTool = {
  name: 'record_evidence',
  description: 'Record the evidence you found for this ingredient. Call exactly once, after searching.',
  strict: true,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'history_of_use', 'evidence_level', 'domains', 'flags'],
    properties: {
      summary: { type: 'string', description: '2-3 plain sentences: what it is, why it is used, what the evidence says. No advice.' },
      history_of_use: { type: 'string', enum: ['traditional', 'long_commercial', 'novel'] },
      evidence_level: { type: 'string', enum: ['robust', 'moderate', 'limited', 'none'] },
      domains: { type: 'string', enum: ['food', 'topical', 'both'] },
      flags: {
        type: 'array',
        description: 'Only regulatory or hazard classifications you found a source for. Empty if none.',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['authority', 'classification', 'route', 'source_url'],
          properties: {
            authority: { type: 'string', enum: defaultRubric.flag_rules.map((r) => r.authority).filter((a, i, xs) => xs.indexOf(a) === i) },
            classification: { type: 'string' },
            route: { type: 'string', enum: ['oral', 'dermal', 'inhalation', 'any'] },
            source_url: { type: 'string' },
          },
        },
      },
    },
  },
};

const SYSTEM = `You gather evidence about one food or personal-care ingredient for a personal decision aid.
Search for regulatory and hazard information (IARC, EU CosIng annexes, EFSA, FDA, Health Canada, California Prop 65, EU endocrine-disruptor lists) and for how long it has been used.
Rules:
- You gather evidence; you never score or rate the ingredient.
- Every flag must cite a URL that appeared in your search results. If you cannot cite it, leave it out.
- If you find no real safety evidence, use evidence_level "none". Do not guess.
- history_of_use: "traditional" = eaten or used for centuries (oats, salt, olive oil); "long_commercial" = decades of approved commercial use; "novel" = recent or little-studied.
- evidence_level describes how much study exists, not whether it is safe: robust = many studies and regulatory reviews; moderate = some reviews; limited = few studies; none = no real data.
- Flag classification must use the authority's own wording, e.g. IARC "Group 2B", Prop 65 "cancer" or "reproductive", EU ED list "identified" or "under assessment".
When done, call record_evidence once.`;

interface Row { id: string; canonical_name: string; inci_name: string | null; e_number: string | null; cas_number: string | null; category: string; domains: string }

function cacheKey(name: string) { return `${normalizeName(name)}|${defaultRubric.version}`; }

function done(): Set<string> {
  if (!existsSync(DRAFTS)) return new Set();
  return new Set(readFileSync(DRAFTS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).key as string));
}

/** URLs the model actually saw in web search results. Flags must cite one of these. */
function searchedUrls(content: Anthropic.Beta.BetaContentBlock[]): Set<string> {
  const urls = new Set<string>();
  for (const b of content) {
    if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
      for (const r of b.content) if (r.type === 'web_search_result') urls.add(r.url);
    }
  }
  return urls;
}

async function draftOne(client: Anthropic, row: Row) {
  const messages: Anthropic.Beta.BetaMessageParam[] = [{
    role: 'user',
    content: `Ingredient: ${row.canonical_name}${row.inci_name ? ` (INCI ${row.inci_name})` : ''}${row.e_number ? `, ${row.e_number}` : ''}${row.cas_number ? `, CAS ${row.cas_number}` : ''}. Category: ${row.category}. Used in: ${row.domains}.`,
  }];
  const seen = new Set<string>();
  // pause_turn means the server-side search loop wants another round; resend to continue.
  for (let round = 0; round < 4; round++) {
    const res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium' },
      system: SYSTEM,
      tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 5 }, RECORD_TOOL],
      tool_choice: { type: 'auto' },
      messages,
    });
    for (const u of searchedUrls(res.content)) seen.add(u);
    if (res.stop_reason === 'refusal') throw new Error(`refused (${res.stop_details?.category ?? 'no category'})`);
    const call = res.content.find((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use' && b.name === 'record_evidence');
    if (call) return { input: call.input as Record<string, unknown>, seen };
    if (res.stop_reason !== 'pause_turn') {
      messages.push({ role: 'assistant', content: res.content });
      messages.push({ role: 'user', content: 'Call record_evidence now with what you found.' });
    } else {
      messages.push({ role: 'assistant', content: res.content });
    }
  }
  throw new Error('no record_evidence call');
}

async function main() {
  const client = new Anthropic();
  const db = new DatabaseSync(SEED, { readOnly: true });
  // Most-used first (build-seed inserts in that order); skip entries you already curated.
  const rows = db.prepare("SELECT id, canonical_name, inci_name, e_number, cas_number, category, domains FROM ingredients WHERE status = 'provisional' AND undisclosed_mixture = 0 ORDER BY rowid").all() as unknown as Row[];
  const have = done();
  const todo = rows.filter((r) => !have.has(cacheKey(r.canonical_name))).slice(0, LIMIT);
  console.log(`Drafting ${todo.length} ingredients with ${MODEL} (${have.size} cached)`);
  let ok = 0;
  for (const row of todo) {
    try {
      const { input, seen } = await draftOne(client, row);
      // Same rules as the app: reputable, actually-retrieved sources only (src/lookup/llm/validate.ts).
      const v = validateEvidence({ json: input, seenUrls: [...seen] });
      const e = v.evidence;
      appendFileSync(DRAFTS, JSON.stringify({
        key: cacheKey(row.canonical_name), id: row.id, rubric_version: defaultRubric.version, model: MODEL,
        summary: e.summary, history_of_use: e.history_of_use, evidence_level: e.evidence_level,
        domains: e.domains, flags: e.flags, drafted_at: new Date().toISOString(),
      }) + '\n');
      ok++;
      console.log(`  ✓ ${row.canonical_name}: ${e.history_of_use}, ${e.evidence_level}, ${e.flags.length} flags${v.dropped.length ? ` (${v.dropped.length} dropped: ${v.dropped.map((d) => d.why).join('; ')})` : ''}`);
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) throw e;
      if (e instanceof Anthropic.RateLimitError) { console.warn('  rate limited; stopping. Re-run to continue.'); break; }
      console.warn(`  ✗ ${row.canonical_name}: ${(e as Error).message}`);
    }
  }
  console.log(`Done: ${ok} drafted. Rebuild with npm run seed.`);
}

main().catch((e) => { console.error(e instanceof Anthropic.AuthenticationError ? 'No valid Anthropic credentials: set ANTHROPIC_API_KEY.' : e); process.exit(1); });
