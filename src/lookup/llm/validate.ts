// Every AI answer, from any provider, passes through here before anything is stored.
import type { Domain, EvidenceLevel, HistoryOfUse, Route } from '../../engine/types';
import { AUTHORITIES } from './prompt';
import type { Evidence, EvidenceFlag, ProviderAnswer } from './types';

/** Sites accepted as sources: regulators, international health bodies, and research indexes. */
const REPUTABLE_SUFFIXES = [
  '.gov', '.gc.ca', 'canada.ca', '.gov.uk', '.europa.eu', 'eur-lex.europa.eu', '.gouv.fr', '.bund.de', '.gov.au', '.govt.nz', '.go.jp',
  'who.int', 'fao.org', 'oecd.org', 'edlists.org', 'cir-safety.org',
  'nih.gov', 'doi.org', 'pubmed.ncbi.nlm.nih.gov',
];

export function hostOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function isReputable(url: string): boolean {
  const h = hostOf(url);
  return !!h && REPUTABLE_SUFFIXES.some((s) => (s.startsWith('.') ? h.endsWith(s) : h === s || h.endsWith(`.${s}`)));
}

const norm = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/[#?].*$/, '').replace(/\/+$/, '').toLowerCase();

const HISTORY: HistoryOfUse[] = ['traditional', 'long_commercial', 'novel'];
const EVIDENCE: EvidenceLevel[] = ['robust', 'moderate', 'limited', 'none'];
const DOMAINS: Domain[] = ['food', 'topical', 'both'];
const ROUTES: Route[] = ['oral', 'dermal', 'inhalation', 'any'];

export interface Validated {
  evidence: Evidence;
  /** Reputable URLs the answer relied on (cited flags, or retrieved pages). */
  sources: string[];
  dropped: { flag: unknown; why: string }[];
}

/** Throws when the shape is wrong; drops individual flags that fail the source rules. */
export function validateEvidence(answer: ProviderAnswer): Validated {
  const j = answer.json as Record<string, unknown>;
  if (!j || typeof j !== 'object') throw new Error('Answer is not an object');
  const pick = <T extends string>(v: unknown, allowed: T[], field: string): T => {
    if (typeof v !== 'string' || !allowed.includes(v as T)) throw new Error(`Invalid ${field}: ${String(v)}`);
    return v as T;
  };
  const summary = typeof j.summary === 'string' ? j.summary.trim().slice(0, 700) : '';
  if (!summary) throw new Error('Missing summary');
  let evidence_level = pick(j.evidence_level, EVIDENCE, 'evidence_level');
  const history_of_use = pick(j.history_of_use, HISTORY, 'history_of_use');
  const domains = pick(j.domains, DOMAINS, 'domains');
  if (!Array.isArray(j.flags)) throw new Error('flags must be an array');

  const seen = new Set(answer.seenUrls.map(norm));
  const seenHosts = new Set((answer.seenHosts ?? []).map((h) => h.toLowerCase().replace(/^www\./, '')));
  const wasSeen = (url: string) => seen.has(norm(url)) || (seenHosts.size > 0 && seenHosts.has(hostOf(url) ?? ''));

  const flags: EvidenceFlag[] = [];
  const dropped: Validated['dropped'] = [];
  for (const f of j.flags as Record<string, unknown>[]) {
    const url = typeof f?.source_url === 'string' ? f.source_url.trim() : '';
    let why = '';
    if (!AUTHORITIES.includes(f?.authority as string)) why = 'unknown authority';
    else if (typeof f.classification !== 'string' || !f.classification.trim()) why = 'no classification';
    else if (!ROUTES.includes(f.route as Route)) why = 'invalid route';
    else if (!hostOf(url)) why = 'no source URL';
    else if (!isReputable(url)) why = 'source is not a reputable site';
    else if (!wasSeen(url)) why = 'source was not among the pages actually retrieved';
    if (why) { dropped.push({ flag: f, why }); continue; }
    flags.push({ authority: f.authority as string, classification: (f.classification as string).trim(), route: f.route as Route, source_url: url });
  }

  const reputableSeen = [...answer.seenUrls.filter(isReputable), ...[...seenHosts].map((h) => `https://${h}`).filter(isReputable)];
  // No reputable source retrieved at all: there is no evidence, whatever the answer claims.
  if (reputableSeen.length === 0 && flags.length === 0) evidence_level = 'none';
  const sources = [...new Set([...flags.map((f) => f.source_url), ...reputableSeen])];
  return { evidence: { summary, history_of_use, evidence_level, domains, flags }, sources, dropped };
}
