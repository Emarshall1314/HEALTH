// The real app (app/ routes, root layout, the shipped database) driven the way a person would use it.
// Native modules are stand-ins (setup.tsx); the network is offline unless a test routes it.
import { router } from 'expo-router';
import { render } from '@testing-library/react-native';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Alert, type AlertButton } from 'react-native';

import { Loading } from '../ui/kit';

jest.setTimeout(30000);

type R = Awaited<ReturnType<typeof renderRouter>>;
const start = async (initialUrl = '/') => {
  const r = await renderRouter('./app', { initialUrl });
  await waitFor(() => expect(screen.toJSON()).toBeTruthy(), { timeout: 10000 });
  await waitFor(() => expect(screen.queryByTestId('loading')).toBeNull(), { timeout: 10000 }); // start-up finished
  if (initialUrl === '/') await screen.findByText('Type it', {}, { timeout: 10000 });
  return r;
};
const press = async (text: string | RegExp) => fireEvent.press(await screen.findByText(text));
/** Screen names in the app's stack (inside the router's own root route). */
const stack = (r: R) => {
  type S = { routes: { name: string; state?: S }[] };
  let st = r.getRouterState() as S | undefined;
  while (st && st.routes.length === 1 && st.routes[0].state) st = st.routes[0].state;
  return st?.routes.map((x) => x.name);
};
const back = () => act(async () => { router.back(); });
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
/** Answer fetches by URL pattern; anything else fails like being offline. */
function routeFetch(routes: [RegExp, unknown][]) {
  global.fetch = jest.fn(async (url: string) => {
    const hit = routes.find(([re]) => re.test(String(url)));
    if (!hit) throw new Error(`offline: ${url}`);
    return typeof hit[1] === 'function' ? (hit[1] as (u: string) => unknown)(String(url)) : json(hit[1]);
  }) as unknown as typeof fetch;
}
const alerts = () => (Alert.alert as jest.Mock).mock.calls as [string, string, AlertButton[]][];

beforeEach(() => { jest.spyOn(Alert, 'alert').mockImplementation(() => {}); });
afterEach(() => { (Alert.alert as jest.Mock).mockRestore(); });

async function typeAndScore(r: R, text: string, kind: 'Food' | 'Leave-on' | 'Rinse-off') {
  await press('Type it');
  await fireEvent.changeText(await screen.findByPlaceholderText(/Paste or type the ingredient list/), text);
  await press(kind);
  await press('Score it');
  await waitFor(() => expect(r.getPathname()).toBe('/result'));
}

describe('scoring', () => {
  it('Type it -> Score it shows a result with Scan below it; back returns to Scan', async () => {
    const r = await start();
    await typeAndScore(r, 'Rolled oats, sea salt', 'Food');
    expect(await screen.findByLabelText(/^Ingredient score \d+/)).toBeTruthy();
    expect(stack(r)).toEqual(['index', 'result']);
    await back();
    await waitFor(() => expect(r.getPathname()).toBe('/'));
    expect(alerts()).toEqual([]); // nothing to discard: the list was used
  });

  it('a fortified cereal says its added vitamins and minerals are not counted as ingredients', async () => {
    const r = await start();
    await typeAndScore(r, 'Whole wheat, sugar, invert sugar syrup, barley malt extract, salt, molasses, nicotinic acid, iron, pantothenic acid, folic acid, vitamin B6, riboflavin from Bacillus subtilis', 'Food');
    expect(await screen.findByText(/5 of 6 ingredients are things you'd cook with.*The 6 added vitamins and minerals aren't counted either way/)).toBeTruthy();
  });

  it('an antiperspirant shows its fragrance allergens and ingredients with known drawbacks', async () => {
    const r = await start();
    await typeAndScore(r, 'Aqua, Aluminum Chlorohydrate, Isoceteth-20, Paraffinum Liquidum, Butylene Glycol, PEG-150 Distearate, Parfum, Linalool, Citronellol, Benzyl Alcohol, Limonene, Alpha-Isomethyl Ionone', 'Leave-on');
    expect(await screen.findByText(/^5 fragrance allergens \(EU-labelled\)/)).toBeTruthy();
    expect(screen.getByText(/^Ingredients with known drawbacks: .*PEG-150 Distearate/)).toBeTruthy();
    const ring = await screen.findByLabelText(/^Ingredient score \d+/);
    expect(Number(/(\d+)/.exec(ring.props.accessibilityLabel)![1])).toBeLessThanOrEqual(59);
  });

  it('a junk-food list scores low and explains why', async () => {
    const r = await start();
    await typeAndScore(r, 'Sugar, enriched wheat flour, palm oil, high fructose corn syrup, partially hydrogenated soybean oil, Red 40, Yellow 5, TBHQ', 'Food');
    expect(await screen.findByText(/Why it's low|Capped by|problems together/)).toBeTruthy();
    const ring = await screen.findByLabelText(/^Ingredient score \d+/);
    expect(Number(/(\d+)/.exec(ring.props.accessibilityLabel)![1])).toBeLessThan(50);
  });

  it('makeup with "+/-" shade colorants scores them and marks them ±', async () => {
    const r = await start();
    await typeAndScore(r, 'Isododecane, Cera Alba, Paraffin, Tocopherol [+/- CI 77499, CI 77491]', 'Leave-on');
    expect((await screen.findAllByText(/± /)).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/only in some shades/)).toBeTruthy();
  });

  it('Edit text returns to the same result, not a second one', async () => {
    const r = await start();
    await typeAndScore(r, 'Water, glycerin', 'Leave-on');
    await press('Edit text or product type');
    await waitFor(() => expect(r.getPathname()).toBe('/review'));
    await fireEvent.changeText(screen.getByPlaceholderText(/Paste or type the ingredient list/), 'Water, glycerin, phenoxyethanol');
    await press('Score it');
    await waitFor(() => expect(r.getPathname()).toBe('/result'));
    expect(stack(r)).toEqual(['index', 'result']);
    expect(await screen.findByText(/Phenoxyethanol/i)).toBeTruthy();
  });

  it('How? opens the explanation', async () => {
    const r = await start();
    await typeAndScore(r, 'Oats', 'Food');
    await press('How? ›');
    await waitFor(() => expect(r.getPathname()).toBe('/explain'));
    expect(await screen.findByText('Ingredient score')).toBeTruthy();
    expect(screen.getByText('Weighted average')).toBeTruthy();
  });

  it('Scan another goes back to Scan with nothing above it', async () => {
    const r = await start();
    await typeAndScore(r, 'Oats', 'Food');
    await press('Scan another');
    await waitFor(() => expect(r.getPathname()).toBe('/'));
    expect(stack(r)).toEqual(['index']);
  });
});

describe('unsaved typing and the back button', () => {
  it('back from a typed list asks first; Keep editing stays, Discard leaves', async () => {
    const r = await start();
    await press('Type it');
    await fireEvent.changeText(await screen.findByPlaceholderText(/Paste or type the ingredient list/), 'Water, salt');
    await back();
    await waitFor(() => expect(alerts().length).toBe(1));
    const [title, , buttons] = alerts()[0];
    expect(title).toBe('Discard your changes?');
    expect(r.getPathname()).toBe('/review');
    await act(async () => { buttons.find((b) => b.text === 'Discard')!.onPress!(); });
    await waitFor(() => expect(r.getPathname()).toBe('/'));
    expect(alerts().length).toBe(1); // asked once, no loop
  });

  it('back with nothing typed just goes back', async () => {
    const r = await start();
    await press('Type it');
    await screen.findByPlaceholderText(/Paste or type the ingredient list/);
    await back();
    await waitFor(() => expect(r.getPathname()).toBe('/'));
    expect(alerts()).toEqual([]);
  });
});

describe('nutrition', () => {
  it('typed per serving in Calories and sodium mg, returns to the same result with a Nutri-Score', async () => {
    const r = await start();
    await typeAndScore(r, 'Rolled oats', 'Food');
    await press(/or type the values/);
    await waitFor(() => expect(r.getPathname()).toBe('/nutrition'));
    await fireEvent.changeText(screen.getByPlaceholderText('e.g. 30'), '40');
    const [energy, fat, sat, carbs, fibre, sugars, protein, salt] = screen.getAllByPlaceholderText('—');
    for (const [input, v] of [[energy, '150'], [fat, '3'], [sat, '0.5'], [carbs, '27'], [fibre, '4'], [sugars, '1'], [protein, '5'], [salt, '0']] as const) await fireEvent.changeText(input, v);
    await press('Use these values');
    await waitFor(() => expect(r.getPathname()).toBe('/result'));
    expect(stack(r)).toEqual(['index', 'result']);
    expect(await screen.findByLabelText(/^Nutri-Score [A-E]$/)).toBeTruthy();
    expect(alerts()).toEqual([]);
  });

  it('the button says what is missing', async () => {
    const r = await start();
    await typeAndScore(r, 'Rolled oats', 'Food');
    await press(/or type the values/);
    await waitFor(() => expect(r.getPathname()).toBe('/nutrition'));
    expect(screen.getByText('Enter the serving size')).toBeTruthy();
    await press('Per 100 g / ml');
    expect(screen.getByText(/^Fill in calories, sugars, saturated fat, sodium$/)).toBeTruthy();
  });
});

describe('history', () => {
  it('lists past scans, re-opens one, and filters', async () => {
    const r = await start();
    await typeAndScore(r, 'Oats', 'Food');
    await press('Scan another');
    await waitFor(() => expect(r.getPathname()).toBe('/'));
    await fireEvent.press(screen.getByLabelText('History'));
    await waitFor(() => expect(r.getPathname()).toBe('/history'));
    expect((await screen.findAllByText(/^Oats$/)).length).toBeGreaterThan(0);
    await press('Personal care');
    expect(screen.queryAllByText(/^Oats$/)).toEqual([]); // a food isn't under personal care
    await press('Food');
    await fireEvent.changeText(screen.getByPlaceholderText(/Search name, brand or ingredient/), 'zzqx');
    expect(await screen.findByText('Nothing matches')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Clear'));
    await fireEvent.press((await screen.findAllByText(/^Oats$/))[0]);
    await waitFor(() => expect(r.getPathname()).toBe('/result'));
    expect(stack(r)).toEqual(['index', 'history', 'result']);
  });
});

describe('barcode lookup', () => {
  const PRODUCT = {
    status: 'success',
    product: { product_name: 'Crunchy Oat Bar', brands: 'Acme', product_type: 'food', ingredients_text_en: 'Whole grain oats, sugar, canola oil, salt', categories_tags: [], nutriments: {} },
  };

  it('a product with a list goes straight to its result', async () => {
    routeFetch([[/api\/v3\/product\/0064100000001/, PRODUCT]]);
    const r = await start('/lookup?code=0064100000001');
    await waitFor(() => expect(r.getPathname()).toBe('/result'), { timeout: 10000 });
    expect(await screen.findByText('Crunchy Oat Bar')).toBeTruthy();
    expect(screen.getByText(/Open Food Facts/)).toBeTruthy();
  });

  it('no list anywhere and AI off: says what was tried and offers photo, web search, typing', async () => {
    routeFetch([
      [/api\/v3\/product\/3600530000002/, { status: 'success', product: { product_name: 'Velvet Lipstick', brands: 'Acme', product_type: 'beauty', categories_tags: [] } }],
      [/cgi\/search\.pl/, { products: [] }],
    ]);
    const r = await start('/lookup?code=3600530000002');
    expect(await screen.findByText(/none was found online/, {}, { timeout: 10000 })).toBeTruthy();
    expect(screen.getByText(/AI look-ups are off/)).toBeTruthy();
    expect(screen.getByText('Photograph the list')).toBeTruthy();
    expect(screen.getByText('Search the web yourself')).toBeTruthy();
    await press('Type or paste the list');
    await waitFor(() => expect(r.getPathname()).toBe('/review'));
  });

  it('no list, but the same product under another barcode has one: uses it, labelled "found online"', async () => {
    routeFetch([
      [/api\/v3\/product\/3600530000003/, { status: 'success', product: { product_name: 'Lash Sensational Mascara', brands: 'Maybelline', product_type: 'beauty', categories_tags: [] } }],
      [/openbeautyfacts\.org\/cgi\/search\.pl/, { products: [{ code: '3600539999999', product_name: 'Lash Sensational Mascara Very Black', brands: 'Maybelline', ingredients_text: 'Aqua, Paraffin, Cera Alba, Glyceryl Stearate, Stearic Acid, Phenoxyethanol [+/- CI 77499]' }] }],
      [/openfoodfacts\.org\/cgi\/search\.pl/, { products: [] }],
    ]);
    const r = await start('/lookup?code=3600530000003');
    await waitFor(() => expect(r.getPathname()).toBe('/result'), { timeout: 10000 });
    expect((await screen.findAllByText(/found online/i)).length).toBeGreaterThan(0);
  });

  it('an unknown barcode offers search by name', async () => {
    routeFetch([[/api\/v3\/product\//, (u: string) => json({ status: 'failure' }, 404)]]);
    const r = await start('/lookup?code=0000000000017');
    await press('Search by name');
    await waitFor(() => expect(r.getPathname()).toBe('/search'));
    expect(await screen.findByText(/wasn't found/)).toBeTruthy();
  });
});

describe('search by name', () => {
  it('finds products and opens one', async () => {
    routeFetch([
      [/openbeautyfacts\.org\/cgi\/search\.pl/, { products: [{ code: '3600531469498', product_name: 'Superstay Matte Ink', brands: 'Maybelline', ingredients_text: 'Dimethicone, Isododecane, Nylon-611, Silica' }] }],
      [/openfoodfacts\.org\/cgi\/search\.pl/, { products: [] }],
      [/api\/v3\/product\/3600531469498/, { status: 'success', product: { product_name: 'Superstay Matte Ink', brands: 'Maybelline', product_type: 'beauty', ingredients_text: 'Dimethicone, Isododecane, Nylon-611, Silica', categories_tags: [] } }],
    ]);
    const r = await start('/search');
    await fireEvent.changeText(screen.getByPlaceholderText(/Brand and product/), 'superstay matte ink');
    await press('Search');
    expect(await screen.findByText('Has list')).toBeTruthy();
    await press('Superstay Matte Ink');
    await waitFor(() => expect(r.getPathname()).toMatch(/\/(result|review)/), { timeout: 10000 });
  });

  it('offline says so', async () => {
    await start('/search');
    await fireEvent.changeText(screen.getByPlaceholderText(/Brand and product/), 'anything at all');
    await press('Search');
    expect(await screen.findByText(/Couldn't reach/)).toBeTruthy();
  });
});

describe('ingredient details', () => {
  it('corn starch: what it is, sourced evidence, and no US ban', async () => {
    await start('/ingredient?id=corn-starch');
    expect(await screen.findByText(/Corn starch or maize starch/)).toBeTruthy();
    expect(screen.getByText(/Generally recognised as safe by FDA/)).toBeTruthy();
    expect(screen.queryByText(/banned/)).toBeNull();
  });

  it('a group entry explains what it covers', async () => {
    await start('/ingredient?id=parabens');
    expect(await screen.findByText(/^Covers \d+ kinds/)).toBeTruthy();
  });
});

describe('settings', () => {
  it('opens, and leaving with an unsaved AI key asks first', async () => {
    const r = await start();
    await fireEvent.press(screen.getByLabelText('Settings'));
    await waitFor(() => expect(r.getPathname()).toBe('/settings'));
    await fireEvent.changeText(await screen.findByPlaceholderText('Paste your key'), 'sk-test');
    await back();
    await waitFor(() => expect(alerts().length).toBe(1));
    expect(alerts()[0][0]).toBe('Save the AI settings?');
    await act(async () => { alerts()[0][2].find((b) => b.text === 'Discard')!.onPress!(); });
    await waitFor(() => expect(r.getPathname()).toBe('/'));
  });

  it('AI-assessed list: empty state, then Don\'t use / Use again', async () => {
    const db = jest.requireMock('expo-sqlite').__testDb();
    await start('/ai-entries');
    expect(await screen.findByText('None yet')).toBeTruthy();
    db.runSync(`INSERT INTO ingredients (id, canonical_name, category, domains, evidence_level, history_of_use, undisclosed_mixture, status, origin, summary, assessed_at)
      VALUES ('u-testium', 'Testium', 'identified online', 'topical', 'limited', 'long_commercial', 0, 'provisional', 'LLM', 'A test substance.', '2026-11-01T00:00:00Z')`);
  });

  it('AI-assessed list with an entry', async () => {
    await start('/ai-entries');
    expect(await screen.findByText('Testium')).toBeTruthy();
    await press("Don't use");
    expect(await screen.findByText('Not used 1')).toBeTruthy();
    await press('Not used 1');
    await press('Use again');
    expect(await screen.findByText('In use 1')).toBeTruthy();
  });
});

describe('label photo', () => {
  it('photo -> crop finds the list -> review -> result', async () => {
    const ocr = jest.requireMock('@infinitered/react-native-mlkit-text-recognition').recognizeText as jest.Mock;
    const line = (text: string, top: number) => ({ text, frame: { left: 100, top, right: 900, bottom: top + 40 } });
    const lines = [line('Ingredients: Water, Glycerin,', 300), line('Cetearyl Alcohol, Phenoxyethanol.', 345)];
    ocr.mockResolvedValue({ text: lines.map((l) => l.text).join('\n'), blocks: [{ text: lines.map((l) => l.text).join('\n'), frame: { left: 100, top: 300, right: 900, bottom: 385 }, lines }] });
    const r = await start();
    await press('Label photo');
    await fireEvent.press(screen.getByLabelText('Take photo'));
    await waitFor(() => expect(r.getPathname()).toBe('/crop'));
    await fireEvent(screen.getByTestId('crop-stage'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 560 } } });
    await press('Use this text');
    await waitFor(() => expect(r.getPathname()).toBe('/review'), { timeout: 10000 });
    expect((screen.getByPlaceholderText(/Paste or type the ingredient list/).props.value as string)).toMatch(/Glycerin/);
    expect(stack(r)).toEqual(['index', 'review']); // crop was replaced: back skips it
    await press('Leave-on');
    await press('Score it');
    await waitFor(() => expect(r.getPathname()).toBe('/result'));
    expect(screen.getByText(/From your label photo/)).toBeTruthy();
  });

  it('photos are taken silently, and a closer read of the box wins when the whole-photo read was garbled', async () => {
    const ocr = jest.requireMock('@infinitered/react-native-mlkit-text-recognition').recognizeText as jest.Mock;
    const line = (text: string, top: number) => ({ text, frame: { left: 100, top, right: 900, bottom: top + 12 } });
    const lines = [line('Ingred1ents: Wter, Glyc3r1n,', 300), line('Cetaryl Alc0hol, Phen0xyethan0l.', 314)];
    const whole = { text: lines.map((l) => l.text).join('\n'), blocks: [{ text: lines.map((l) => l.text).join('\n'), frame: { left: 100, top: 300, right: 900, bottom: 326 }, lines }] };
    ocr.mockReset();
    ocr.mockResolvedValueOnce(whole).mockResolvedValueOnce({ text: 'Ingredients: Water, Glycerin,\nCetearyl Alcohol, Phenoxyethanol.', blocks: [] });
    const r = await start();
    await press('Label photo');
    await fireEvent.press(screen.getByLabelText('Take photo'));
    expect(jest.requireMock('expo-camera').__takePicture).toHaveBeenLastCalledWith(expect.objectContaining({ shutterSound: false }));
    await waitFor(() => expect(r.getPathname()).toBe('/crop'));
    await fireEvent(screen.getByTestId('crop-stage'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 560 } } });
    await press('Use this text');
    await waitFor(() => expect(r.getPathname()).toBe('/review'), { timeout: 10000 });
    expect(ocr).toHaveBeenLastCalledWith('file:///crop.jpg');
    expect(screen.getByPlaceholderText(/Paste or type the ingredient list/).props.value).toBe('Ingredients: Water, Glycerin,\nCetearyl Alcohol, Phenoxyethanol.');
    ocr.mockReset();
    ocr.mockResolvedValue({ text: '', blocks: [] });
  });
});

describe('backup label reader', () => {
  it('a garbled reading is read again by your AI when it is set up, and the review screen says so', async () => {
    const db = jest.requireMock('expo-sqlite').__testDb();
    const set = (k: string, v: string) => db.runSync('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', k, v);
    set('llm_enabled', '1'); set('llm_provider', 'anthropic'); set('llm_model_anthropic', 'm1');
    await jest.requireMock('expo-secure-store').setItemAsync('llm_api_key_anthropic', 'k123');
    const ocr = jest.requireMock('@infinitered/react-native-mlkit-text-recognition').recognizeText as jest.Mock;
    const line = (text: string, top: number) => ({ text, frame: { left: 100, top, right: 900, bottom: top + 40 } });
    const lines = [line('Ingred1ents: Wter, Glyc3r1n,', 300), line('Cetaryl Alc0hol, Phen0xyethan0l.', 345)];
    ocr.mockReset();
    ocr.mockResolvedValueOnce({ text: lines.map((l) => l.text).join('\n'), blocks: [{ text: lines.map((l) => l.text).join('\n'), frame: { left: 100, top: 300, right: 900, bottom: 385 }, lines }] })
      .mockResolvedValue({ text: '', blocks: [] });
    const answer = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Ingredients: Water, Glycerin, Cetearyl Alcohol, Phenoxyethanol.' }] };
    const realFetch = global.fetch;
    const f = jest.fn(async (url: string) => (String(url).startsWith('https://api.anthropic.com/') ? { ok: true, status: 200, text: async () => JSON.stringify(answer) } : Promise.reject(new Error('Network request failed'))));
    global.fetch = f as unknown as typeof fetch;
    try {
      const r = await start();
      await press('Label photo');
      await fireEvent.press(screen.getByLabelText('Take photo'));
      await waitFor(() => expect(r.getPathname()).toBe('/crop'));
      await fireEvent(screen.getByTestId('crop-stage'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 560 } } });
      await press('Use this text');
      await waitFor(() => expect(r.getPathname()).toBe('/review'), { timeout: 10000 });
      expect(f).toHaveBeenCalledWith('https://api.anthropic.com/v1/messages', expect.anything());
      expect(screen.getByPlaceholderText(/Paste or type the ingredient list/).props.value).toBe('Ingredients: Water, Glycerin, Cetearyl Alcohol, Phenoxyethanol.');
      expect(screen.getByText(/Read by your AI/)).toBeTruthy();
    } finally {
      global.fetch = realFetch;
      set('llm_enabled', '0');
      await jest.requireMock('expo-secure-store').deleteItemAsync('llm_api_key_anthropic');
      ocr.mockReset();
      ocr.mockResolvedValue({ text: '', blocks: [] });
    }
  });

  it('with no backup reader set up, nothing is sent anywhere', async () => {
    const ocr = jest.requireMock('@infinitered/react-native-mlkit-text-recognition').recognizeText as jest.Mock;
    const line = (text: string, top: number) => ({ text, frame: { left: 100, top, right: 900, bottom: top + 40 } });
    const lines = [line('Ingred1ents: Wter, Glyc3r1n,', 300)];
    ocr.mockReset();
    ocr.mockResolvedValueOnce({ text: lines[0].text, blocks: [{ text: lines[0].text, frame: { left: 100, top: 300, right: 900, bottom: 340 }, lines }] }).mockResolvedValue({ text: '', blocks: [] });
    const f = global.fetch as jest.Mock;
    f.mockClear();
    const r = await start();
    await press('Label photo');
    await fireEvent.press(screen.getByLabelText('Take photo'));
    await waitFor(() => expect(r.getPathname()).toBe('/crop'));
    await fireEvent(screen.getByTestId('crop-stage'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 560 } } });
    await press('Use this text');
    await waitFor(() => expect(r.getPathname()).toBe('/review'), { timeout: 10000 });
    expect(f.mock.calls.filter(([u]) => /anthropic|openai|generativelanguage/.test(String(u)))).toEqual([]);
    expect(screen.queryByText(/Read by/)).toBeNull();
    ocr.mockReset();
    ocr.mockResolvedValue({ text: '', blocks: [] });
  });
});

describe('more of the result screen', () => {
  it('tapping an ingredient opens its sheet, and Full details opens the ingredient page', async () => {
    const r = await start();
    await typeAndScore(r, 'Corn starch, salt', 'Food');
    await fireEvent.press((await screen.findAllByText('Corn starch'))[0]);
    await press('Full details and sources');
    await waitFor(() => expect(r.getPathname()).toBe('/ingredient'));
    expect(await screen.findByText(/Generally recognised as safe by FDA/)).toBeTruthy();
    await back();
    await waitFor(() => expect(r.getPathname()).toBe('/result'));
  });

  it('Check against the label opens a camera step; back returns to the same result', async () => {
    routeFetch([[/api\/v3\/product\/0064100000002/, { status: 'success', product: { product_name: 'Granola', brands: 'Acme', product_type: 'food', ingredients_text_en: 'Oats, honey, almonds', categories_tags: [] } }]]);
    const r = await start('/lookup?code=0064100000002');
    await waitFor(() => expect(r.getPathname()).toBe('/result'), { timeout: 10000 });
    await press('Check against the label');
    await waitFor(() => expect(r.getPathname()).toBe('/camera'));
    expect(screen.queryByText('Type it')).toBeNull(); // a step, not a new scan
    await back();
    await waitFor(() => expect(r.getPathname()).toBe('/result'));
    expect(await screen.findByText('Granola')).toBeTruthy(); // the product wasn't cleared
  });

  it('a diet picked in Settings shows on food results', async () => {
    const r = await start();
    await fireEvent.press(screen.getByLabelText('Settings'));
    await waitFor(() => expect(r.getPathname()).toBe('/settings'));
    await press('Vegan');
    await back();
    await waitFor(() => expect(r.getPathname()).toBe('/'));
    await typeAndScore(r, 'Oats, milk, sugar', 'Food');
    expect((await screen.findAllByText(/Vegan/)).length).toBeGreaterThan(0);
    expect(await screen.findByText('milk: dairy')).toBeTruthy();
  });

  it('export from Settings hands a CSV to the share sheet', async () => {
    const r = await start();
    await fireEvent.press(screen.getByLabelText('Settings'));
    await waitFor(() => expect(r.getPathname()).toBe('/settings'));
    await press('My scans');
    const share = jest.requireMock('expo-sharing').shareAsync as jest.Mock;
    await waitFor(() => expect(share).toHaveBeenCalled());
  });
});

describe('rounded bottle: two photos joined', () => {
  it('photo, then "Add a photo of the other side", returns to the same check screen with both readings joined', async () => {
    const ocr = jest.requireMock('@infinitered/react-native-mlkit-text-recognition').recognizeText as jest.Mock;
    const reading = (lines: string[]) => {
      const ls = lines.map((text, k) => ({ text, frame: { left: 100, top: 300 + k * 45, right: 900, bottom: 340 + k * 45 } }));
      return { text: lines.join('\n'), blocks: [{ text: lines.join('\n'), frame: { left: 100, top: 300, right: 900, bottom: 340 + lines.length * 45 }, lines: ls }] };
    };
    const nothing = { text: '', blocks: [] }; // the closer read of each box finds nothing better
    ocr.mockResolvedValueOnce(reading(['Pleiende håndkrem. Ingredi', 'ua, Coco-Caprylate/Caprate, Mangifera ndica Seed &', 'Bcerin, Glyceryl Stearate, Parfum, Rosa Ca', 'Bed Oil, Tocopherol, Limonene, Ger', 'tonellol, Citral.']))
      .mockResolvedValueOnce(nothing)
      .mockResolvedValueOnce(reading(['håndkrem. Ingredients:', 'Caprylate/Caprate, Mangifera Indica Seed Butter,', 'Stearate, Parfum, Rosa Canina Fruit Oil,', 'Tocopherol, Limonene, Geraniol, Citronellol,', 'Citral.']))
      .mockResolvedValueOnce(nothing);
    const r = await start();
    await press('Label photo');
    await fireEvent.press(screen.getByLabelText('Take photo'));
    await waitFor(() => expect(r.getPathname()).toBe('/crop'));
    await fireEvent(screen.getByTestId('crop-stage'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 560 } } });
    await press('Use this text');
    await waitFor(() => expect(r.getPathname()).toBe('/review'), { timeout: 10000 });

    await press('Add a photo of the other side');
    await waitFor(() => expect(r.getPathname()).toBe('/camera'));
    expect(await screen.findByText('Turn the bottle and photograph the rest of the list')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Take photo'));
    await waitFor(() => expect(r.getPathname()).toBe('/crop'));
    await fireEvent(screen.getByTestId('crop-stage'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 560 } } });
    await press('Use this text');
    await waitFor(() => expect(r.getPathname()).toBe('/review'), { timeout: 10000 });

    expect(stack(r)).toEqual(['index', 'review']); // back to the same check screen, nothing stacked
    expect(await screen.findByText(/^Joined your photos/)).toBeTruthy();
    expect(screen.getByText('Read from your 2 photos')).toBeTruthy();
    const text = screen.getByPlaceholderText(/Paste or type the ingredient list/).props.value as string;
    for (const want of ['Mangifera Indica Seed Butter', 'Rosa Canina Fruit Oil', 'Geraniol', 'Citronellol']) expect(text).toContain(want);
    expect(text).not.toMatch(/tonellol,|Rosa Ca Bed/);
    expect(alerts()).toEqual([]);
  });
});

describe('hold-to-burst', () => {
  const reading = (lines: string[]) => {
    const ls = lines.map((text, k) => ({ text, frame: { left: 100, top: 300 + k * 45, right: 900, bottom: 340 + k * 45 } }));
    return { text: lines.join('\n'), blocks: [{ text: lines.join('\n'), frame: { left: 100, top: 300, right: 900, bottom: 340 + lines.length * 45 }, lines: ls }] };
  };

  it('a burst of photos is read, joined and opened on the check screen', async () => {
    const ocr = jest.requireMock('@infinitered/react-native-mlkit-text-recognition').recognizeText as jest.Mock;
    ocr.mockResolvedValueOnce(reading(['Ingredients: Aqua, Glycerin, Cetearyl', 'Alcohol, Caprylic/Capric Trigly', 'Tocopherol, Parfum, Lin']))
      .mockResolvedValueOnce(reading(['Glycerin, Cetearyl Alcohol,', 'Caprylic/Capric Triglyceride, Tocopherol,', 'Parfum, Linalool, Limonene.']))
      .mockResolvedValueOnce(reading(['Made in the Netherlands']));
    const shots = JSON.stringify([1, 2, 3].map((k) => ({ uri: `file:///b${k}.jpg`, w: 1000, h: 1400 })));
    const r = await start(`/burst?shots=${encodeURIComponent(shots)}`);
    await waitFor(() => expect(r.getPathname()).toBe('/review'), { timeout: 10000 });
    expect(await screen.findByText('Read from your 2 photos')).toBeTruthy(); // the third had no list
    const text = screen.getByPlaceholderText(/Paste or type the ingredient list/).props.value as string;
    for (const want of ['Aqua', 'Caprylic/Capric Triglyceride', 'Linalool', 'Limonene']) expect(text).toContain(want);
  });

  it('no list in any photo: says so, with a way back', async () => {
    const ocr = jest.requireMock('@infinitered/react-native-mlkit-text-recognition').recognizeText as jest.Mock;
    ocr.mockResolvedValue(reading(['Made in the Netherlands']));
    const shots = JSON.stringify([{ uri: 'file:///x.jpg', w: 1000, h: 1400 }, { uri: 'file:///y.jpg', w: 1000, h: 1400 }]);
    await start(`/burst?shots=${encodeURIComponent(shots)}`);
    expect(await screen.findByText('No ingredient list in these photos', {}, { timeout: 10000 })).toBeTruthy();
    expect(screen.getByText('Use the first photo and crop it')).toBeTruthy();
  });

  it('holding the shutter and letting go straight away (one photo) goes to the usual crop step', async () => {
    const r = await start();
    await press('Label photo');
    const shutter = screen.getByLabelText('Take photo');
    await fireEvent(shutter, 'longPress'); // starts the burst in the background
    await waitFor(() => expect(screen.getByText(/^1 photo\. Keep turning slowly/)).toBeTruthy());
    await fireEvent(shutter, 'pressOut');
    await waitFor(() => expect(r.getPathname()).toBe('/crop'), { timeout: 10000 });
  });
});

describe('a barcode that only has your own earlier label photo', () => {
  it('says the list is your photo, offers to photograph it again, and lets you name the product', async () => {
    const db = jest.requireMock('expo-sqlite').__testDb();
    db.runSync(`INSERT OR REPLACE INTO products (barcode, name, product_type, use_type, ingredients_raw, source, fetched_at)
      VALUES ('0776703888886', NULL, 'food', 'ingested', 'Soy sauce (water, wheat, soybean, salt), sugar, garlic', 'label photo', ?)`, new Date().toISOString());
    routeFetch([[/api\/v3\/product\//, () => json({ status: 'failure' }, 404)]]);
    const r = await start('/lookup?code=0776703888886');
    await waitFor(() => expect(r.getPathname()).toBe('/result'), { timeout: 10000 });
    expect(await screen.findByText(/From your label photo, saved today/)).toBeTruthy();
    expect(screen.getByText(/isn't in Open Food Facts or Open Beauty Facts/)).toBeTruthy();
    expect(screen.getByText('Photograph the list again')).toBeTruthy();

    await press('Add a name');
    await fireEvent.changeText(screen.getByPlaceholderText('e.g. Bulgogi marinade'), 'Bulgogi marinade');
    await press('Save');
    expect(await screen.findByText('Bulgogi marinade')).toBeTruthy();
    expect(db.getFirstSync("SELECT name FROM products WHERE barcode = '0776703888886'")).toEqual({ name: 'Bulgogi marinade' });
  });
});

describe('starting up', () => {
  it('the loading screen says what is happening (after a moment, so quick starts show nothing) and that it is still working', async () => {
    jest.useFakeTimers();
    try {
      await render(<Loading title="Getting the ingredient database ready…" detail="The first start takes a little while." />);
      expect(screen.queryByText('Getting the ingredient database ready…')).toBeNull();
      await act(async () => { jest.advanceTimersByTime(300); });
      expect(screen.getByText('Getting the ingredient database ready…')).toBeTruthy();
      expect(screen.getByText('The first start takes a little while.')).toBeTruthy();
      expect(screen.queryByText(/Still working/)).toBeNull();
      await act(async () => { jest.advanceTimersByTime(12000); });
      expect(screen.getByText(/Still working/)).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('the app shows the loading screen until the database is ready, then the Scan screen only', async () => {
    // Hold the database setup until we say so, as a slow first start does.
    const db = jest.requireMock('expo-sqlite').__testDb();
    const realExec = db.execAsync;
    let release = () => {};
    const held = new Promise<void>((r) => { release = r; });
    db.execAsync = async (sql: string) => { await held; return realExec.call(db, sql); };
    try {
      await renderRouter('./app', { initialUrl: '/' });
      expect(await screen.findByText('Getting the app ready', {}, { timeout: 2000 })).toBeTruthy();
      expect(screen.getByText('Unpacking the ingredient database')).toBeTruthy(); // done: ticked
      expect(screen.getByText('Getting your saved data ready…')).toBeTruthy(); // now
      expect(screen.queryByText('Type it')).toBeNull();
      await act(async () => { release(); });
      await screen.findByText('Type it', {}, { timeout: 10000 });
      expect(screen.queryByText('Getting the app ready')).toBeNull();
    } finally {
      db.execAsync = realExec;
    }
  });
});
