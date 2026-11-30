import { parse } from '../../engine/parse';
import { findRegion, linesOf, textInBox, turnBox, turnOf, unturnBox, type TextBlock } from '../findRegion';

const b = (text: string, left: number, top: number, right: number, bottom: number): TextBlock => ({ text, frame: { left, top, right, bottom } });

describe('finding the ingredient list in a photo', () => {
  const photo = [
    b('CRUNCHY OAT BARS', 100, 50, 900, 150),
    b('Nutrition Facts\nValeur nutritive\nPer 1 bar (40 g)\nCalories 190', 600, 300, 1000, 900),
    b('INGREDIENTS: Whole grain oats, sugar, canola oil,', 80, 320, 560, 360),
    b('rice flour, honey, brown sugar syrup, salt, soy', 80, 368, 560, 408),
    b('lecithin, baking soda, natural flavour.', 80, 416, 520, 456),
    b('CONTAINS: Soy. May contain peanuts.', 80, 470, 520, 505),
    b('Best before: see bottom of box', 80, 700, 500, 740),
  ];

  it('starts at the heading and follows the list down, stopping at the allergy line', () => {
    const r = findRegion(photo, 1080, 1440)!;
    expect(r.left).toBeLessThan(80);
    expect(r.top).toBeLessThan(320);
    expect(r.bottom).toBeGreaterThan(456);
    expect(r.bottom).toBeLessThan(520);
    expect(r.right).toBeLessThan(600); // not the nutrition table next to it
  });

  it('works without a heading by picking the comma-dense block', () => {
    const r = findRegion([b('Product of Canada', 0, 0, 300, 30), b('Water, glycerin, cetearyl alcohol, fragrance, phenoxyethanol', 50, 200, 700, 260)], 800, 800)!;
    expect(r.top).toBeLessThan(200);
    expect(r.bottom).toBeGreaterThan(260);
  });

  it('finds the nutrition table for the nutrition photo', () => {
    const r = findRegion(photo, 1080, 1440, 'nutrition')!;
    expect(r.left).toBeLessThan(600);
    expect(r.left).toBeGreaterThan(500);
  });

  it('returns null when there is nothing that looks like a list', () => {
    expect(findRegion([b('Hello', 0, 0, 100, 20)], 500, 500)).toBeNull();
    expect(findRegion([], 500, 500)).toBeNull();
  });

  it('stays inside the image', () => {
    const r = findRegion([b('Ingredients: a, b, c, d', 0, 0, 500, 20)], 500, 500)!;
    expect(r.left).toBe(0);
    expect(r.top).toBe(0);
    expect(r.right).toBe(500);
  });
});

describe('text inside the box', () => {
  it('keeps only lines inside, in reading order', () => {
    const lines = [
      { text: 'rice flour, honey,', frame: { left: 80, top: 368, right: 560, bottom: 408 } },
      { text: 'INGREDIENTS: oats, sugar,', frame: { left: 80, top: 320, right: 560, bottom: 360 } },
      { text: 'Calories 190', frame: { left: 650, top: 330, right: 900, bottom: 360 } },
    ];
    expect(textInBox(lines, { left: 60, top: 300, right: 580, bottom: 420 })).toBe('INGREDIENTS: oats, sugar,\nrice flour, honey,');
  });
});

describe('sideways, upside-down and awkward labels', () => {
  const line = (text: string, left: number, top: number, right: number, bottom: number) => ({ text, frame: { left, top, right, bottom } });
  const block = (lines: ReturnType<typeof line>[]): TextBlock => ({
    text: lines.map((l) => l.text).join('\n'), lines,
    frame: lines.reduce((a, l) => ({ left: Math.min(a.left, l.frame.left), top: Math.min(a.top, l.frame.top), right: Math.max(a.right, l.frame.right), bottom: Math.max(a.bottom, l.frame.bottom) }), { left: 1e9, top: 1e9, right: -1e9, bottom: -1e9 }),
  });
  const LIST = ['INGREDIENTS: SUGAR, WHEAT FLOUR, PALM OIL,', 'COCOA, SKIM MILK POWDER, SOY LECITHIN,', 'SALT, BAKING SODA, NATURAL FLAVOUR,', 'VANILLA EXTRACT, CITRIC ACID.'];

  it('turning a box and back gives the same box', () => {
    const box = { left: 100, top: 200, right: 300, bottom: 650 };
    for (const t of [0, 90, 180, 270] as const) expect(unturnBox(turnBox(box, t, 1000, 1400), t, 1000, 1400)).toEqual(box);
  });

  it('reads a list printed up the side of a box (tall line boxes) in order', () => {
    // Reads top to bottom: the first line is the rightmost.
    const lines = LIST.map((t, i) => line(t, 640 - i * 50, 200, 680 - i * 50, 900));
    expect(turnOf(lines, 1000, 1400)).toBe(270);
    const r = findRegion([block(lines)], 1000, 1400)!;
    expect(r.left).toBeLessThan(490);
    expect(r.right).toBeGreaterThan(680);
    expect(textInBox(lines, r, 1000, 1400)).toBe(LIST.join('\n'));
    // ...and the other way up: the first line is the leftmost.
    const other = LIST.map((t, i) => line(t, 300 + i * 50, 200, 340 + i * 50, 900));
    expect(textInBox(other, { left: 0, top: 0, right: 1000, bottom: 1400 }, 1000, 1400)).toBe(LIST.join('\n'));
  });

  it('reads an upside-down list in order', () => {
    const lines = LIST.map((t, i) => line(t, 100, 800 - i * 45, 900, 840 - i * 45));
    expect(turnOf(lines, 1000, 1400)).toBe(180);
    expect(textInBox(lines, { left: 0, top: 0, right: 1000, bottom: 1400 }, 1000, 1400)).toBe(LIST.join('\n'));
  });

  it('a heading a little lower than the first line (bigger, bold) still comes first', () => {
    const lines = [line('INGREDIENTS:', 80, 306, 300, 352), line('Sweet potatoes, sunflower oil,', 310, 300, 900, 340), line('sea salt.', 80, 356, 300, 392)];
    expect(textInBox(lines, { left: 0, top: 280, right: 1000, bottom: 400 })).toBe('INGREDIENTS:\nSweet potatoes, sunflower oil,\nsea salt.');
  });

  it('anchors on the real list, not "Contains milk ingredients."', () => {
    const r = findRegion([
      b('CONTAINS WHEAT AND MILK\nINGREDIENTS.', 700, 2300, 1100, 2380),
      b('Ingredients: Sugar, Enriched Flour (wheat flour,\nniacin, iron), Palm Oil, Cocoa, Salt.', 700, 1640, 1200, 1760),
    ], 2000, 2700)!;
    expect(r.top).toBeLessThan(1640);
    expect(r.bottom).toBeLessThan(2300);
  });

  it('takes in the list beside a heading that stands on its own', () => {
    const r = findRegion([b('INGREDIENTS:', 80, 300, 300, 340), b('sugar, flour, salt, water,\nyeast, sunflower oil.', 320, 300, 900, 390)], 1000, 1000)!;
    expect(r.right).toBeGreaterThan(900);
  });

  it('knows the heading in other languages', () => {
    for (const h of ['Ingrediënten', 'Składniki', 'Složení', 'Összetevők', 'Ingredienser', 'ΣΥΣΤΑΤΙΚΑ', 'Состав']) {
      const r = findRegion([b('Product of Europe', 0, 0, 300, 30), b(`${h}: a, b, c`, 0, 500, 400, 540), b('x, y, z, w, v, u, t', 0, 900, 400, 940)], 500, 1000)!;
      expect(r.top).toBeGreaterThan(400);
      expect(r.top).toBeLessThan(500);
    }
  });
});

describe('a bilingual Health Canada lozenge bag (Halls), laid out as in a real photo', () => {
  // The lines where they sit in the owner's photo (1999 x 1125): brand panels on top, then the white box with the
  // English directions, "Medicinal / Non-medicinal ingredients", cautions, and the same again in French.
  type Ln = [string, number, number, number, number];
  const block = (ls: Ln[]): TextBlock & { lines: NonNullable<TextBlock['lines']> } => {
    const lines = ls.map(([text, left, top, right, bottom]) => ({ text, frame: { left, top, right, bottom } }));
    return { text: ls.map((l) => l[0]).join('\n'), frame: { left: Math.min(...ls.map((l) => l[1])), top: Math.min(...ls.map((l) => l[2])), right: Math.max(...ls.map((l) => l[3])), bottom: Math.max(...ls.map((l) => l[4])) }, lines };
  };
  const HALLS = [
    block([['HALLS', 465, 40, 655, 90], ['SOOTHE', 515, 108, 625, 130], ['APAISEMENT', 485, 136, 655, 160]]),
    block([['HALLS', 875, 40, 1075, 90], ['RELIEF', 935, 112, 1020, 136], ['SOULAGEMENT', 880, 143, 1078, 168]]),
    block([['HALLS', 1300, 40, 1505, 90], ['VITAMIN C', 1340, 116, 1475, 140], ['VITAMINE C', 1335, 146, 1478, 170]]),
    block([['TEMPORARY RELIEF OF SORE THROAT', 485, 300, 1085, 330], ['AND COUGH', 690, 332, 885, 358], ['SOULAGEMENT TEMPORAIRE DU MAL', 488, 368, 1082, 398], ['DE GORGE ET DE LA TOUX', 605, 398, 990, 425]]),
    block([['HELPS TO MAINTAIN', 1215, 318, 1530, 345], ['IMMUNE FUNCTION', 1225, 345, 1525, 372], ['AIDENT AU MAINTIEN DES', 1170, 378, 1595, 408], ['FONCTIONS IMMUNITAIRES', 1160, 405, 1605, 440]]),
    block([
      ['FOR THE TEMPORARY RELIEF OF SORE THROAT, COUGH AND NASAL CONGESTION.', 322, 458, 1003, 482],
      ['DIRECTIONS: ADULTS AND CHILDREN 6 YEARS AND OVER, DISSOLVE THREE LOZENGES SLOWLY IN THE MOUTH, ONE AT A TIME. USE AS REQUIRED. MEDICINAL', 322, 487, 1640, 514],
      ['INGREDIENT: MENTHOL 2.0 mg/LOZENGE. NON-MEDICINAL INGREDIENTS (ALPHABETICAL): FD&C BLUE NO. 1, FD&C RED NO. 40, FD&C YELLOW NO. 5,', 322, 515, 1640, 545],
      ['FLAVOURS (CARAMEL, HONEY, MINT, VANILLA), GLUCOSE SYRUP, HONEY, MEDIUM CHAIN TRIGLYCERIDES, SOY LECITHIN, SUGAR.', 322, 546, 1410, 576],
      ['CONTAINS: SOY.', 322, 580, 452, 602],
    ]),
    block([
      ['CAUTION: IF SYMPTOMS ARE SEVERE, WORSEN, PERSIST FOR MORE THAN 2 DAYS, OR ARE ACCOMPANIED BY HIGH FEVER, CONSULT A DOCTOR.', 320, 615, 1540, 650],
      ['KEEP OUT OF REACH OF CHILDREN. IN CASE OF OVERDOSE, CALL A POISON CONTROL CENTRE OR GET MEDICAL HELP RIGHT AWAY.', 320, 652, 1425, 684],
    ]),
    block([
      ['POUR LE SOULAGEMENT TEMPORAIRE DU MAL DE GORGE, DE LA TOUX ET DE LA CONGESTION NASALE.', 330, 712, 1182, 742],
      ["MODE D'EMPLOI : ADULTES ET ENFANTS DE 6 ANS ET PLUS : LAISSER FONDRE TROIS PASTILLES LENTEMENT, UNE À LA FOIS, DANS LA BOUCHE, SELON LES", 330, 748, 1595, 780],
      ['BESOINS.', 330, 780, 400, 800],
      ['INGRÉDIENT MÉDICINAL : 2,0 mg DE MENTHOL/PASTILLE. INGRÉDIENTS NON MÉDICINAUX : AD&C BLEU Nº 1, AD&C ROUGE Nº 40, AD&C JAUNE Nº 5,', 330, 812, 1570, 848],
      ['ARÔMES (CARAMEL, MIEL, MENTHE, VANILLE), SIROP DE GLUCOSE, MIEL, TRIGLYCÉRIDES À CHAÎNE MOYENNE, LÉCITHINE DE SOJA, SUCRE.', 340, 848, 1510, 890],
      ['CONTIENT : SOJA.', 340, 870, 470, 895],
    ]),
    block([
      ["MISE EN GARDE : SI LES SYMPTÔMES SONT SÉVÈRES, S'AGGRAVENT, PERSISTENT PENDANT PLUS DE 2 JOURS OU SONT ACCOMPAGNÉS DE FIÈVRE ÉLEVÉE,", 340, 900, 1605, 950],
      ['CONSULTER UN MÉDECIN.', 345, 935, 520, 960],
      ['TENIR HORS DE LA PORTÉE DES ENFANTS. EN CAS DE SURDOSE, COMMUNIQUER IMMÉDIATEMENT AVEC UN CENTRE ANTIPOISON OU UN MÉDECIN.', 345, 975, 1530, 1035],
    ]),
  ];

  it('finds the list, and the English list comes out whole: no directions, dose or cautions', () => {
    const r = findRegion(HALLS, 1999, 1125)!;
    expect(r.top).toBeLessThan(487);
    expect(r.bottom).toBeGreaterThan(576);
    const text = textInBox(linesOf(HALLS), r, 1999, 1125, 'label');
    expect(parse(text).items.map((i) => i.name)).toEqual(['menthol', 'fd&c blue no. 1', 'fd&c red no. 40', 'fd&c yellow no. 5', 'flavours', 'glucose syrup', 'honey', 'medium chain triglycerides', 'soy lecithin', 'sugar']);
  });
});
