import { readFileSync } from 'node:fs';
import { ingredientStore, migrate } from '../src/data/db';
import { parse } from '../src/engine/parse';
import { analyse } from '../src/pipeline';
import { seedCopy } from '../src/test-utils/fakeExpoDb';
(async () => {
  const T = readFileSync(process.argv[2], 'utf8');
  const p = parse(T); console.log(JSON.stringify(p.items.map((i) => i.name)), '\nNOTES', JSON.stringify(p.notes));
  const db = seedCopy(); await migrate(db);
  const s = analyse({ ingredientsText: T, useType: 'leave-on', homeMarket: 'CA', today: '2026-11-28' }, ingredientStore(db)).ingredients;
  console.log(s.score, s.headline); console.log(s.items.filter((i) => !i.isParent).map((i) => `${i.score?.name ?? '?' + i.name}${i.match.method ? '(' + i.match.method + ')' : ''}`).join(' | '));
})();
