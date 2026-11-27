// Text normalization. Pure functions, heavily tested.

/** Lowercase, strip accents, standardize punctuation and whitespace. Keeps structure (commas, parens). */
export function normalize(text: string): string {
  return (
    text
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      // hyphenated line breaks: "emul-\nsifier"
      .replace(/(\w)-\s*\n\s*(\w)/g, '$1$2')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/[‘’‚′`]/g, "'")
      .replace(/[“”„″]/g, '"')
      .replace(/[‐-―−]/g, '-')
      // decimal commas in percentages: "85,5%" -> "85.5%"
      .replace(/(\d),(\d+)\s?%/g, '$1.$2%')
      .replace(/[\[{]/g, '(')
      .replace(/[\]}]/g, ')')
      .replace(/[•·●|]/g, ',')
      // footnote markers: organic*, †, ‡
      .replace(/[*†‡¹²³]+/g, '')
      .replace(/\s*,\s*/g, ', ')
      .replace(/\s*;\s*/g, '; ')
      .replace(/\(\s+/g, '(')
      .replace(/\s+\)/g, ')')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

const DROP_WORDS = /\b(organic|certified organic|bio|non-gmo)\b/g;

/** Label conventions that mean "undisclosed mixture". Map variants to one canonical key. */
const SPECIAL_CASES: [RegExp, string][] = [
  [/^(fragrance|parfum|perfume|aroma)(\s*\/\s*(fragrance|parfum|perfume|aroma))?$/, 'fragrance'],
  [/^natural (flavou?rs?|flavou?rings?)$/, 'natural flavors'],
  [/^(artificial|natural and artificial) (flavou?rs?|flavou?rings?)$/, 'artificial flavors'],
  [/^(flavou?rs?|flavou?rings?)$/, 'flavors'],
];

/** Canonical form of a single ingredient name, used as the synonym lookup key. */
export function normalizeName(name: string): string {
  let n = normalize(name)
    .replace(DROP_WORDS, ' ')
    .replace(/[.,;:]+$/g, '')
    .replace(/^[\s.,;:-]+/, '')
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [re, key] of SPECIAL_CASES) {
    if (re.test(n)) {
      n = key;
      break;
    }
  }
  return n;
}

/** E-number in a name: "e 471", "E-150d", "e160a(ii)" -> "E471" / "E150D" / "E160A". */
export function extractENumber(name: string): string | undefined {
  const m = /(?:^|[^a-z0-9])e\s?-?(\d{3,4})([a-f])?(?=$|[^a-z0-9])/i.exec(name);
  return m ? `E${m[1]}${(m[2] ?? '').toUpperCase()}` : undefined;
}

/** Colour Index number: "CI 77891" -> "CI77891". */
export function extractCI(name: string): string | undefined {
  const m = /\bci\s?-?(\d{5})\b/i.exec(name);
  return m ? `CI${m[1]}` : undefined;
}

/** CAS registry number with a valid check digit. */
export function extractCas(name: string): string | undefined {
  const m = /\b(\d{2,7})-(\d{2})-(\d)\b/.exec(name);
  if (!m) return undefined;
  const digits = (m[1] + m[2]).split('').reverse();
  const sum = digits.reduce((acc, d, i) => acc + Number(d) * (i + 1), 0);
  return sum % 10 === Number(m[3]) ? `${m[1]}-${m[2]}-${m[3]}` : undefined;
}
