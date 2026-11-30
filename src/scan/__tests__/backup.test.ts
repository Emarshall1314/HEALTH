import { transcribeImage } from '../../lookup/llm/transcribe';
import { looksWeak } from '../reread';
import { googleVisionRead } from '../vision';

const reply = (body: unknown, status = 200) => jest.fn(async (_url: string, _init?: RequestInit) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) })) as unknown as jest.Mock & typeof fetch;
const sent = (f: jest.Mock) => ({ url: f.mock.calls[0][0] as string, init: f.mock.calls[0][1] as RequestInit, body: JSON.parse((f.mock.calls[0][1] as RequestInit).body as string) });

// A Vision answer with one block of two lines.
const sym = (t: string, x: number, y: number, br?: string) => ({ text: t, boundingBox: { vertices: [{ x, y }, { x: x + 10, y }, { x: x + 10, y: y + 20 }, { x, y: y + 20 }] }, ...(br && { property: { detectedBreak: { type: br } } }) });
const word = (w: string, x: number, y: number, br: string) => ({ symbols: [...w].map((c, i) => sym(c, x + i * 10, y, i === w.length - 1 ? br : undefined)) });
const VISION = { responses: [{ fullTextAnnotation: { text: 'Ingredients: Water,\nGlycerin.', pages: [{ width: 400, height: 200, blocks: [{ paragraphs: [{ words: [
  word('Ingredients:', 0, 10, 'SPACE'), word('Water,', 130, 10, 'EOL_SURE_SPACE'), word('Glycerin.', 0, 40, 'LINE_BREAK'),
] }] }] }] } }] };

describe('Google Cloud Vision as the backup reader', () => {
  it('sends the photo with the key in a header and reads the answer into lines', async () => {
    const f = reply(VISION);
    const r = await googleVisionRead('QUJD', 'k123', f);
    const { url, init, body } = sent(f);
    expect(url).toBe('https://vision.googleapis.com/v1/images:annotate');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('k123');
    expect(body.requests[0]).toEqual({ image: { content: 'QUJD' }, features: [{ type: 'DOCUMENT_TEXT_DETECTION' }] });
    expect(r!.blocks[0].lines.map((l) => l.text)).toEqual(['Ingredients: Water,', 'Glycerin.']);
  });

  it("reports Google's error (bad key, API not enabled)", async () => {
    await expect(googleVisionRead('QUJD', 'bad', reply({ error: { message: 'API key not valid.' } }, 400))).rejects.toThrow('API key not valid.');
    await expect(googleVisionRead('QUJD', 'k', reply({ responses: [{ error: { message: 'Bad image data.' } }] }))).rejects.toThrow('Bad image data.');
  });
});

describe('the AI as the backup reader', () => {
  const cfg = (provider: 'anthropic' | 'openai' | 'gemini' | 'openai-compatible') => ({ provider, model: 'm1', apiKey: 'key', baseUrl: 'https://llm.example/v1' });

  it('Anthropic: image block first, then the instruction; reads the text blocks', async () => {
    const f = reply({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Ingredients: Water, Glycerin.' }] });
    expect(await transcribeImage(cfg('anthropic'), 'QUJD', 'label', f)).toBe('Ingredients: Water, Glycerin.');
    const { url, body } = sent(f);
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(body.model).toBe('m1');
    expect(body.messages[0].content[0]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } });
    expect(body.messages[0].content[1].text).toMatch(/exactly as printed/);
    expect(body.tools).toBeUndefined(); // reading only: no web search
  });

  it('OpenAI, Gemini and OpenAI-compatible services get the image in their own format', async () => {
    const o = reply({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'Water, Salt' }] }] });
    expect(await transcribeImage(cfg('openai'), 'QUJD', 'label', o)).toBe('Water, Salt');
    expect(sent(o).body.input[0].content[0]).toEqual({ type: 'input_image', image_url: 'data:image/jpeg;base64,QUJD' });
    const g = reply({ candidates: [{ content: { parts: [{ text: 'Water, Salt' }] } }] });
    expect(await transcribeImage(cfg('gemini'), 'QUJD', 'label', g)).toBe('Water, Salt');
    expect(sent(g).body.contents[0].parts[0]).toEqual({ inlineData: { mimeType: 'image/jpeg', data: 'QUJD' } });
    const c = reply({ choices: [{ message: { content: '```\nWater, Salt\n```' } }] });
    expect(await transcribeImage(cfg('openai-compatible'), 'QUJD', 'label', c)).toBe('Water, Salt');
    expect(sent(c).url).toBe('https://llm.example/v1/chat/completions');
  });

  it('"NONE" means no list; a refusal is an error', async () => {
    expect(await transcribeImage(cfg('anthropic'), 'QUJD', 'label', reply({ content: [{ type: 'text', text: 'NONE' }] }))).toBe('');
    await expect(transcribeImage(cfg('anthropic'), 'QUJD', 'label', reply({ stop_reason: 'refusal', content: [] }))).rejects.toThrow(/declined/);
  });
});

describe('when to call a backup reader', () => {
  const known = new Set(['water', 'glycerin', 'cetearyl alcohol', 'phenoxyethanol', 'parfum']);
  const isKnown = (n: string) => known.has(n.toLowerCase().trim());
  it('a list the phone read well is left alone; a garbled or short one is not', () => {
    expect(looksWeak('Ingredients: Water, Glycerin, Cetearyl Alcohol, Phenoxyethanol, Parfum.', 'label', isKnown)).toBe(false);
    expect(looksWeak('Ingred1ents: Wter, Glyc3rin, Cetaryl Alc0hol, Phenoxyethanol, Parfum.', 'label', isKnown)).toBe(true);
    expect(looksWeak('Water, Glycerin', 'label', isKnown)).toBe(true);
    expect(looksWeak('Energy 1500 kJ\nFat 12 g\nSugars 30 g\nSalt 0.5 g', 'nutrition', isKnown)).toBe(false);
    expect(looksWeak('Enrgy l5OO kJ', 'nutrition', isKnown)).toBe(true);
  });
});
