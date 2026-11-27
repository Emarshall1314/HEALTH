import { isReputable, validateEvidence } from '../validate';

const base = { summary: 'A humectant.', history_of_use: 'long_commercial', evidence_level: 'robust', domains: 'both' };

describe('AI answer validation', () => {
  it('knows reputable sources', () => {
    for (const u of ['https://monographs.iarc.who.int/list', 'https://www.fda.gov/x', 'https://pubchem.ncbi.nlm.nih.gov/compound/1', 'https://www.canada.ca/en/x', 'https://efsa.onlinelibrary.wiley.com.evil.com', 'https://eur-lex.europa.eu/x'])
      expect([u, isReputable(u)]).toEqual([u, !u.includes('evil')]);
    expect(isReputable('https://some-blog.com/glycerin')).toBe(false);
    expect(isReputable('javascript:alert(1)')).toBe(false);
  });

  it('keeps flags citing a reputable page it actually retrieved; drops the rest with a reason', () => {
    const v = validateEvidence({
      json: { ...base, flags: [
        { authority: 'IARC', classification: 'Group 2B', route: 'any', source_url: 'https://monographs.iarc.who.int/list-of-classifications' },
        { authority: 'IARC', classification: 'Group 1', route: 'any', source_url: 'https://monographs.iarc.who.int/made-up-page' },
        { authority: 'Prop 65', classification: 'cancer', route: 'any', source_url: 'https://wellness-blog.com/p65' },
        { authority: 'Some Blog', classification: 'bad', route: 'any', source_url: 'https://www.fda.gov/x' },
      ] },
      seenUrls: ['https://monographs.iarc.who.int/list-of-classifications/', 'https://wellness-blog.com/p65'],
    });
    expect(v.evidence.flags).toHaveLength(1);
    expect(v.dropped.map((d) => d.why)).toEqual(['source was not among the pages actually retrieved', 'source is not a reputable site', 'unknown authority']);
  });

  it('no reputable source retrieved means no evidence, whatever the answer claims', () => {
    const v = validateEvidence({ json: { ...base, flags: [] }, seenUrls: ['https://random.example.com'] });
    expect(v.evidence.evidence_level).toBe('none');
  });

  it('Gemini-style: domains searched count when the links are redirects', () => {
    const v = validateEvidence({ json: { ...base, flags: [{ authority: 'IARC', classification: 'Group 2B', route: 'any', source_url: 'https://monographs.iarc.who.int/x' }] }, seenUrls: ['https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc'], seenHosts: ['monographs.iarc.who.int'] });
    expect(v.evidence.flags).toHaveLength(1);
  });

  it('rejects malformed answers', () => {
    expect(() => validateEvidence({ json: { ...base, evidence_level: 'great' , flags: [] }, seenUrls: [] })).toThrow(/evidence_level/);
    expect(() => validateEvidence({ json: { ...base, summary: '', flags: [] }, seenUrls: [] })).toThrow(/summary/);
    expect(() => validateEvidence({ json: 'nope', seenUrls: [] })).toThrow();
  });
});
