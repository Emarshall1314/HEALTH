# Seed pipeline

Builds `tools/out/seed.db`, the ingredient database the app ships with. Runs on a computer, never in the app.
Downloads are cached in `tools/cache/`, so a rebuild after the first run is quick and offline.

```bash
npm run seed                 # build (add --food 1500 --beauty 1300 to change how many ingredients)
npm run seed:check           # Phase 2 done-when: >=2000 ingredients, >=90% fixture match, all flags sourced
npm run seed:draft -- --limit 200   # optional: AI drafts summaries/evidence levels (needs ANTHROPIC_API_KEY, costs money)
npm run seed:review -- export       # writes tools/out/review.csv, most-used entries first
npm run seed:review -- import tools/out/review.csv   # saves your decisions to tools/data/curated.csv
```

After a rebuild, `tools/out/report.md` lists counts and the hazard-list substances that matched nothing.

## Steps (SPEC.md "Seeding the database")

| Step | What | Where |
|---|---|---|
| 1. Pick | All E-number additives, plus the most-used food and personal-care ingredients from the Open Food Facts / Open Beauty Facts taxonomies. Usage counts come from OFF/OBF facets, or (when OFF has facets switched off) from the 3,000 most-scanned products, Canadian ones first. Names in en/fr/es/de/it/nl/pt plus OFF's synonym lists become synonyms. | `sources/taxonomies.ts` |
| 1b. CAS | PubChem fills CAS numbers for additives, accepted only when PubChem's synonyms confirm the E-number. | `sources/pubchem.ts` |
| 2. Flags | IARC (Group 1/2A/2B), EU CosIng Annex II (banned) and III–VI (limits, fragrance allergens, rinse-off-only), EU endocrine-disruptor lists I–III, FDA delisted colors (certified synthetic dyes only: "delisted" means no longer approved as a colour, so cornstarch, silica, kaolin etc. are not bans), Prop 65 and the Health Canada hotlist (manual files, below), and `data/market_status.csv`. Matched on CAS first, names second. | `sources/hazards.ts` |
| 2b. Evidence | No AI. Summary from Open Food Facts' description or PubChem's (ChEBI/NCI first), plus uses (OFF additive classes, FDA technical effect, CosIng functions). Evidence level only moves up, on a documented review or listing: robust = EFSA re-evaluation, IARC classification, or a staple food in both CIQUAL and USDA tables; moderate = authorised EU additive, FDA food regulation (21 CFR 172/173/180-184, 73/74), JECFA flavouring, EU cosmetic restriction, Prop 65 / ED list, or a food in one composition table; limited = FEMA GRAS flavouring or CosIng listing. Each reason is stored with its URL (`evidence_basis`). FDA's 21 CFR 189 (prohibited in food) becomes US food bans. Same substance under two entries: CI colour <-> E-number and `data/evidence_aliases.csv`. | `sources/evidence.ts` |
| 3. Draft | Claude with web search writes summary, history of use and evidence level, plus flags it can cite from its search results. Uncited flags are dropped. Results are provisional. | `draft.ts` → `data/drafts.jsonl` |
| 4. Score | The app's own engine scores every entry (ingested and topical, home market Canada). | `build-seed.ts` |
| 5. Review | CSV round-trip. Curated entries are applied last on every build and never overwritten. | `review.ts` → `data/curated.csv` |
| 6. Bundle | `seed.db` with a `meta` table holding `seed_version`, `rubric_version`, `built_at`. | `tools/out/seed.db` |

## Government lists saved by hand (committed)

These two sites block automated downloads, so copies live in `tools/manual/` and are part of every build;
app users never download anything. See `tools/manual/README.md` for sources and dates. Refresh about once a year.

| File | Contents |
|---|---|
| `tools/manual/p65chemicalslist.csv` | California Prop 65 list (cancer / reproductive), list date read from the file |
| `tools/manual/hotlist.html` | Health Canada Cosmetic Ingredient Hotlist: prohibited table (banned in CA cosmetics) and restricted table (conditions, "not permitted in leave-on" becomes a leave-on ban). Saved from the page (a .mht unpacked to HTML is fine). |

## Hand-maintained data (`tools/data/`)

- `market_status.csv`: bans and phase-outs that no machine-readable source covers (EU E171 ban, US Red No. 3 and BVO, California AB 418, …). Each row has a source URL and an `as_of` date. **All are provisional until you review them.**
- `iarc_routes.csv`: IARC entries whose evidence is for one route only (titanium dioxide and carbon black are about inhaled dust; ethanol is about drinking).
- `curated.csv`: your review decisions. Written by `review.ts`.
- `drafts.jsonl`: AI drafts. Written by `draft.ts`.

## Not covered yet

- UK, Australia/New Zealand and Japan status lists: no machine-readable sources found yet. SPEC.md says the AI step fills these gaps with cited, provisional entries.
- Canada's Lists of Permitted Food Additives: only "allowed" rows, which don't change any score, so skipped for now.

## Shipping database updates

There are two ways new data reaches the phone. Neither touches your scans, settings, reviewed entries, AI-assessed entries or names the app learned online.

**With an app update (no setup).** `npm run seed`, then `npm run seed:bundle`, then build the app. On first launch after installing the new APK, the app merges the newer bundled database into the existing one.

**Online, without reinstalling (signed files on GitHub Releases).**

1. Once: `npm run update:keygen`. This writes the private key to `tools/keys/update-signing.pem` (never committed; **back it up**, because without it you can't publish updates the installed app will accept) and puts the public key in `src/data/updateKey.ts`. Rebuild the app once so it trusts the key.
2. Each update: keep a copy of the seed.db the phone has, rebuild, then:
   ```bash
   npm run update:make -- --from path/to/previous-seed.db
   ```
   This writes `tools/out/updates/<from>__<to>.json` (signed) and `latest.json`.
3. Attach `latest.json` and **all** the diff files to a GitHub Release on the project repo and mark it "latest". The app checks at most once a day, follows the chain of diffs from whatever version it has, verifies every signature, and applies each one in a transaction.

If `rubric.json`'s version changed, the update carries the new rules, and every score (history included) is recalculated with them.
