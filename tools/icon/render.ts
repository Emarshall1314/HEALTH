// The app icon: a skeuomorphic green leaf (glossy gradient, raised midrib and veins, a water droplet, soft shadow).
// Drawn as SVG and rendered to every PNG the app needs with the preinstalled Chromium:
//   npx tsx tools/icon/render.ts            (writes assets/*.png and tools/icon/preview.png)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { chromium } from 'playwright';

const ASSETS = join(__dirname, '..', '..', 'assets');

// The leaf in its own coordinates: base at (0, 330), tip at (0, -390). The right half is a little fuller.
const LEAF = 'M 0 330 C -215 262 -305 40 -238 -150 C -186 -292 -72 -362 0 -392 C 82 -356 196 -282 246 -140 C 312 52 226 262 0 330 Z';
const LEFT_HALF = 'M 0 330 C -215 262 -305 40 -238 -150 C -186 -292 -72 -362 0 -392 C -40 -130 -46 120 0 330 Z';
const MIDRIB = 'M 0 318 C -46 120 -40 -130 0 -380';
const VEINS = [
  // [start on midrib (t along y), end x, end y, curve control]
  [250, -170, 170], [150, -205, 60], [50, -222, -55], [-50, -208, -165], [-150, -168, -262], [-245, -105, -333],
].flatMap(([y, ex, ey]) => {
  const x = -32 * Math.sin((y + 380) / 700 * Math.PI);
  return [
    `M ${x} ${y} Q ${ex * 0.45} ${y - 20} ${ex} ${ey}`,
    `M ${x} ${y + 12} Q ${-ex * 0.5} ${y - 10} ${-ex * 1.06} ${ey + 18}`,
  ];
});

function leafGroup(opts: { mono?: boolean } = {}): string {
  if (opts.mono) {
    // Themed (monochrome) icons use only the shape: a solid leaf with the veins cut out.
    return `
      <mask id="cut"><rect x="-600" y="-600" width="1200" height="1200" fill="white"/>
        <path d="${MIDRIB}" stroke="black" stroke-width="22" fill="none" stroke-linecap="round"/>
        ${VEINS.map((d) => `<path d="${d}" stroke="black" stroke-width="12" fill="none" stroke-linecap="round"/>`).join('')}
      </mask>
      <path d="M 4 322 C 14 370 28 410 48 452" stroke="white" stroke-width="30" fill="none" stroke-linecap="round"/>
      <path d="${LEAF}" fill="white" mask="url(#cut)"/>`;
  }
  return `
    <g filter="url(#shadow)">
      <path d="M 4 322 C 14 370 28 410 48 452" stroke="url(#stem)" stroke-width="26" fill="none" stroke-linecap="round"/>
      <path d="${LEAF}" fill="url(#body)"/>
    </g>
    <path d="${LEAF}" fill="url(#depth)"/>
    <path d="${LEFT_HALF}" fill="url(#fold)"/>
    <g opacity="0.9">
      ${VEINS.map((d) => `<path d="${d}" stroke="#0f3d14" stroke-opacity="0.35" stroke-width="9" fill="none" stroke-linecap="round" transform="translate(0 4)"/>`).join('')}
      ${VEINS.map((d) => `<path d="${d}" stroke="url(#vein)" stroke-width="6" fill="none" stroke-linecap="round"/>`).join('')}
    </g>
    <path d="${MIDRIB}" stroke="#0f3d14" stroke-opacity="0.45" stroke-width="20" fill="none" stroke-linecap="round" transform="translate(5 4)"/>
    <path d="${MIDRIB}" stroke="url(#rib)" stroke-width="14" fill="none" stroke-linecap="round"/>
    <path d="${LEAF}" fill="none" stroke="#164f1b" stroke-opacity="0.55" stroke-width="7"/>
    <path d="M -205 -120 C -170 -250 -90 -320 -18 -352 C -60 -300 -120 -220 -150 -110 C -165 -55 -190 -40 -205 -120 Z" fill="url(#gloss)"/>
    <g transform="translate(120 70)">
      <ellipse cx="6" cy="10" rx="44" ry="40" fill="#0f3d14" opacity="0.28" filter="url(#soft)"/>
      <circle r="40" fill="url(#drop)"/>
      <circle r="40" fill="none" stroke="#ffffff" stroke-opacity="0.55" stroke-width="2"/>
      <ellipse cx="-13" cy="-15" rx="12" ry="8" fill="white" opacity="0.95" transform="rotate(-35 -13 -15)"/>
      <ellipse cx="14" cy="18" rx="9" ry="5" fill="white" opacity="0.4" transform="rotate(-35 14 18)"/>
    </g>`;
}

const DEFS = `
  <defs>
    <linearGradient id="body" x1="-0.1" y1="0" x2="0.9" y2="1">
      <stop offset="0" stop-color="#b4ec7c"/><stop offset="0.35" stop-color="#6cc24a"/><stop offset="0.7" stop-color="#2f8f2f"/><stop offset="1" stop-color="#17591c"/>
    </linearGradient>
    <radialGradient id="depth" cx="0.42" cy="0.38" r="0.7">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.18"/><stop offset="0.6" stop-color="#ffffff" stop-opacity="0"/><stop offset="1" stop-color="#0b2e0e" stop-opacity="0.35"/>
    </radialGradient>
    <linearGradient id="fold" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#0b2e0e" stop-opacity="0.05"/><stop offset="1" stop-color="#0b2e0e" stop-opacity="0.22"/>
    </linearGradient>
    <linearGradient id="rib" x1="0" y1="1" x2="0" y2="0">
      <stop offset="0" stop-color="#e8f8c8"/><stop offset="1" stop-color="#bfe79a"/>
    </linearGradient>
    <linearGradient id="vein" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#d9f5b5" stop-opacity="0.9"/><stop offset="1" stop-color="#d9f5b5" stop-opacity="0.15"/>
    </linearGradient>
    <linearGradient id="stem" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#4f8a2c"/><stop offset="1" stop-color="#6b5a2b"/>
    </linearGradient>
    <linearGradient id="gloss" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.55"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="drop" cx="0.38" cy="0.32" r="0.75">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.85"/><stop offset="0.45" stop-color="#c9f2e9" stop-opacity="0.45"/><stop offset="1" stop-color="#2f8f5f" stop-opacity="0.55"/>
    </radialGradient>
    <radialGradient id="bg" cx="0.4" cy="0.32" r="0.85">
      <stop offset="0" stop-color="#fbfdf4"/><stop offset="0.6" stop-color="#e3f3d6"/><stop offset="1" stop-color="#c2e2b0"/>
    </radialGradient>
    <filter id="shadow" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="14" dy="26" stdDeviation="22" flood-color="#0b2e0e" flood-opacity="0.38"/></filter>
    <filter id="soft"><feGaussianBlur stdDeviation="5"/></filter>
  </defs>`;

type Variant = { file: string; size: number; background: boolean; scale: number; mono?: boolean; transparent?: boolean };

const svg = (v: Variant) => `<svg xmlns="http://www.w3.org/2000/svg" width="${v.size}" height="${v.size}" viewBox="0 0 1024 1024">
  ${DEFS}
  ${v.background ? '<rect width="1024" height="1024" fill="url(#bg)"/>' : ''}
  <g transform="translate(500 520) rotate(32) scale(${v.scale})">${leafGroup({ mono: v.mono })}</g>
</svg>`;

const VARIANTS: Variant[] = [
  { file: 'icon.png', size: 1024, background: true, scale: 0.92 },
  // Android adaptive icon: the launcher masks a 108dp square to its own shape; keep the leaf inside the middle 66%.
  { file: 'android-icon-foreground.png', size: 512, background: false, scale: 0.7, transparent: true },
  { file: 'android-icon-background.png', size: 512, background: true, scale: 0, transparent: false },
  { file: 'android-icon-monochrome.png', size: 432, background: false, scale: 0.7, mono: true, transparent: true },
  { file: 'splash-icon.png', size: 1024, background: false, scale: 0.9, transparent: true },
  { file: 'favicon.png', size: 48, background: true, scale: 0.95 },
];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const v of VARIANTS) {
    const body = v.scale === 0 ? svg(v).replace(/<g transform=[^]*?<\/g>\n<\/svg>/, '</svg>') : svg(v);
    await page.setViewportSize({ width: v.size, height: v.size });
    await page.setContent(`<html><body style="margin:0;background:transparent">${body}</body></html>`);
    const png = await page.locator('svg').screenshot({ omitBackground: !!v.transparent || !v.background });
    writeFileSync(join(ASSETS, v.file), png);
    console.log('wrote', v.file);
  }
  // A preview: the full icon, and the adaptive icon as a round launcher would show it.
  mkdirSync(join(__dirname), { recursive: true });
  await page.setViewportSize({ width: 900, height: 420 });
  const fg = svg(VARIANTS[1]).replace('width="512" height="512"', 'width="300" height="300"');
  const bgRect = '<rect width="1024" height="1024" fill="url(#bg)"/>';
  const round = fg.replace(DEFS, `${DEFS}${bgRect}`);
  await page.setContent(`<html><body style="margin:0;background:#2b2b2b;display:flex;gap:40px;align-items:center;justify-content:center;height:420px">
    <div style="width:300px;height:300px;border-radius:64px;overflow:hidden">${svg(VARIANTS[0]).replace('width="1024" height="1024"', 'width="300" height="300"')}</div>
    <div style="width:300px;height:300px;border-radius:50%;overflow:hidden">${round}</div></body></html>`);
  writeFileSync(join(__dirname, 'preview.png'), await page.screenshot());
  await browser.close();
})();
