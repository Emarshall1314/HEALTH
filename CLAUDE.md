# Product Healthiness Scanner

Personal Android-first Expo app that scores food and personal-care ingredients. Full spec: `SPEC.md`.
Build one phase at a time (SPEC.md "Build plan") and stop for review when a phase's "done when" passes.

## Hard rules
- `src/engine` is pure TypeScript: deterministic, no React, no network, no LLM calls.
- Every scoring number comes from `rubric.json`. Never hard-code one. Bump `version` when it changes.
- Score and confidence are separate fields. No safety data means "unknown", never "safe".
- Foods get two separate scores (ingredients and nutrition), never merged into one number.
- Flags apply only to their route (oral / dermal / inhalation / any). Hazard is not risk: every flag carries a source URL and `as_of` date.
- Local DB is the source of truth. Internet/LLM results are `provisional` and never overwrite `curated` entries.
- The LLM gathers evidence with cited URLs; it never produces scores.
- Target Android (Samsung Galaxy) first. Native camera modules need a development build, not Expo Go.

## Layout
- `app/` screens (expo-router) · `src/engine/` parse, normalize, match, score · `src/data/` SQLite
- `src/lookup/` OFF/OBF, tier-2 sources, LLM · `src/scan/` barcode + OCR · `tools/` seed pipeline
- `fixtures/` label texts and the test ingredient store · `rubric.json` scoring rules

## Commands
- `npm test` runs two Jest projects: `engine` (engine, data, lookups in Node) and `ui` (the real app/ screens and
  navigation via expo-router/testing-library; native modules are stand-ins in src/__ui_tests__/setup.tsx, the database
  is the shipped seed.db on node:sqlite). Add a flow test there for any navigation or screen change. · `npm run typecheck` · `npm run lint`
- `EXPO_OFFLINE=1 npx expo install <pkg>` when api.expo.dev is unreachable
- APK is arm64-v8a only (app.json expo-build-properties `buildArchs`); add `x86_64` there to run on an emulator.
- `npx expo run:android` builds and installs over USB; `npx eas-cli@latest build -p android --profile preview` builds an APK in the cloud
- `npm run seed` / `seed:check` / `seed:bundle` / `update:keygen` / `update:make`: see tools/README.md · `npm run ocr:sample` / `ocr:eval`: tools/ocr-eval/README.md

## Deviations from SPEC.md (deliberate)
- Camera: `expo-camera` (SDK-matched, ML Kit barcode scanning on Android) instead of react-native-vision-camera.
- OCR: `@infinitered/react-native-mlkit-text-recognition`. It gives no per-word confidence, so the review screen highlights words that failed to match instead.
- Multi-language labels: section buttons instead of drag-to-select.
- The owner does not review entries: nothing may depend on manual curation. AI-assessed entries are used directly
  (provisional, labelled "AI-assessed"); the spec's review queue is a read-only list with a "don't use" option.
- AI is provider-agnostic (Anthropic, OpenAI, Gemini, any OpenAI-compatible endpoint) over plain HTTP; see src/lookup/llm.
  All answers pass src/lookup/llm/validate.ts: reputable, actually-retrieved sources only. Cached 90 days (AI_REFRESH_DAYS).
- Scores are never cached: everything (history included) is scored live with `activeRubric(db)`, so a rule change re-scores everything.
- Not built: per-ingredient score overrides and the optional offline barcode pack.
- Matching also fixes OCR slips and spelling (src/engine/correct.ts; thresholds in rubric.json "matching") and drops
  form words ("instant oats" -> oats). Fixes you tap on the review screen are saved as 'learned' synonyms.
- The label photo is read once on the phone; src/scan/findRegion.ts finds the ingredient list (or nutrition table)
  to place the crop box, and the text inside the box is used directly.
- Ingredient profiles (what it is, origin, history of use, manufacture) come from Wikipedia + the optional AI,
  cached 90 days (src/lookup/about.ts). Descriptive only; never affects scores.
- Diets (rubric.json "diets", src/engine/diet.ts, traits in src/engine/traits.ts): strict diets give a yes/no with the
  offending ingredient; pattern diets a 0-100 fit. Food only.
- Foods are also judged on what ingredients are (rubric.json "food_quality"): added sugar, refined flour/starch,
  sweeteners, industrial additives, dyes and trans fat cost points, and product rules cap sugar-first, many-sugar,
  ultra-processed and trans-fat foods. This changes SPEC.md's "nutrition markers: none here" at the owner's request;
  the Nutri-Score nutrition score is still separate and never merged.
- Owner's rule of thumb: food made of things you'd cook with must score well above food made of ingredients people
  have never heard of, even harmless ones. kitchenClass() in src/engine/traits.ts (kitchen / unfamiliar / added nutrient);
  rubric.json food_quality.kitchen sets the per-ingredient penalty, per-product points and ceilings (12+ -> 39, 15+ -> 29).
  Foods: several product-level problems stack (rubric product.stack_step: the lowest ceiling drops 5 per extra problem),
  and synthetic dyes cap at 49.
- UI building blocks live in src/ui/kit.tsx (Screen, Card, Input, Pill, Segmented, ScoreRing, GradeBadge, Empty, Notice, Sheet)
  and src/ui/theme.ts; use them rather than one-off styles. Import Ionicons from '@expo/vector-icons/Ionicons' only
  (the package index pulls in every icon font).
- Navigation (Android back): use src/ui/nav.ts. One result screen per scan: edits and extra photos return to it with
  goToResult() (dismissTo), never push another. Extra photos for a scan use the /camera step route; the root camera
  only runs while focused. Screens with typing use useConfirmDiscard.
- Products with no ingredient list (lots of makeup): src/lookup/findList.ts looks for the same product under another
  barcode in OBF/OFF, then (AI on, provider that searches) asks the AI for the published list with its source page;
  the app fetches that page and checks the list is on it (or accepts known ingredient sites / the brand's site when the
  page blocks apps). Saved as source 'web' + source_url and labelled "found online" on the result. Search by name: app/search.tsx.
- Makeup "+/-" / "may contain" colorant lists are shade ingredients (ParsedItem.shade) and are scored; a food's
  "may contain" stays cross-contact. One-ingredient-per-line lists are split on line breaks (parse.linesToCommas).
- Built-in summaries and evidence levels come from public data at build time, no AI (tools/sources/evidence.ts): each
  evidence level rests on a listed review/listing stored in ingredients.evidence_basis (JSON [{text,url}]), shown on the
  ingredient screen. Run seeds with `npm run seed -- --food 1500 --beauty 1500` (the shipped size). Hazard-list matching
  rules learned the hard way: FDA 'delisted' colours are not bans; EU Annex II 'if it contains…' rows are conditional;
  '(nano)' rows match nothing (nano shares the CAS); a list row with many CAS numbers needs a shared word to match;
  Prop 65 rows marked delisted are skipped; PubChem name->CAS only when the name is one of the top 5 synonyms.
- Personal care is judged on what ingredients are too (rubric.json "cosmetic_quality", src/engine/cosmetic.ts): fragrance
  allergens are counted into ceilings, undisclosed fragrance caps leave-on products, PEG/ethoxylated, petroleum, silicone,
  synthetic-polymer and quat ingredients cost points and cap by count, formaldehyde releasers cap at 59, and an ingredient
  restricted at home caps at 79 when it's high in the list. Names work for unrecognised ingredients. Personal-care results
  show INCI names (displayNameFor).
- An ingredient banned (or being phased out) for another use costs a little (rubric market_rules.other_use): food bans
  count against personal care, leave-on bans against rinse-off; cosmetic bans never count against food.
- Crowd lists with a missing comma are split when the parts are known (match.splitRunTogether); a name shared by two
  entries goes to the one with that canonical/INCI name; lone "or/ou/et/y" are dropped. Health Canada purity specs
  (glycerin DEG, butane butadiene) aren't restrictions; an EU rinse-off-only entry is a leave-on ban only when no other
  entry allows leave-on (scope can be in the max-concentration column).
- Label photos of curved tubes: a cut-off header ("Ingredi", no colon) still starts the list, list-like text after a
  stray full stop stays in the list (parse.listLike), and a word clipped at the edge gets a suggestion to confirm
  (match.edgeClipGuess), never a silent match. "Add a photo of the other side" (review screen -> /camera?append=1 ->
  crop) joins the new reading to the current text with src/scan/mergeText.ts (items lined up, complete reading kept).
  Holding the shutter in label mode takes a burst (src/ui/Camera.tsx, a still every 700 ms, max 8) that app/burst.tsx
  reads, finds the list in (no crop) and joins in order (src/scan/burst.ts); one photo goes to the normal crop.
- Label reading is measured on real shoppers' photos: `npm run ocr:sample` then `npm run ocr:eval` (tools/ocr-eval/README.md;
  Open Food Facts' Google Vision readings through the app's own find/parse/match, scored against the typed lists).
  Run it before and after any change to src/scan or parse/match. findRegion/textInBox take the reader's lines tagged
  with their block (linesOf): blocks keep their own line order (columns stay apart), and the step between lines gives
  the text direction (sideways / upside down). Headings in all EU languages live in src/engine/headings.ts.
  A missing comma between known ingredients is split (match.splitRunTogether), never into one-word pieces that end a
  longer name (NOT_ALONE); a long dot-separated INCI run with a misread word keeps its known names (match.partial).
  Photos are taken without the shutter sound; the crop step re-reads the box (src/scan/reread.ts).
- Backup label reader (src/scan/backup.ts): when the phone's reading looks weak (reread.looksWeak), the box photo goes
  to the user's AI (src/lookup/llm/transcribe.ts, a plain copy of the text, never scores); the better-scoring reading
  wins and the review screen says when the AI read it. Nothing is sent without the AI set up. No Google Cloud Vision
  (the owner doesn't want it); tools/ocr-eval/vision.ts only converts Open Food Facts' stored Vision readings. Test data: `npm run ocr:sample -- --source obf` adds cosmetics (Open Beauty Facts).
- Screen-level crashes show app/_layout.tsx ErrorBoundary (message + stack) instead of closing the app.
- Start-up: app/_layout.tsx (useStartup) shows kit Loading with each step ticked off: unpacking the database (its own
  importDatabaseFromAssetAsync before SQLiteProvider), migrations, then a bundled update's copy / compare / apply
  (mergeBundledSeed onStep). It appears after 300 ms so quick starts show nothing, and says "still working" after 12 s.
  UI tests wait for testID "loading" to go.
  applyDiff writes synonyms in multi-row batches and rebuilds synonyms_fts in one go: never look rows up in the FTS
  table by column (a full scan per row made the 60k-name update take tens of minutes on a phone).
- "Don't use" on an AI entry (setEntryUsed) sticks: it is never refreshed or re-created; "Use again" undoes it.
- Health Canada natural health product / drug labels (headings.ts HEADING, SECOND_PART): "Medicinal ingredient: X 2.0 mg/
  lozenge. Non-medicinal ingredients (alphabetical): ..." (and French "Ingrédient médicinal / Ingrédients non médicinaux")
  is one list; doses come off names (parse DOSE); caution/directions/storage sentences are never list (parse NOT_LIST).
  FD&C / AD&C colours match in any spelling ("No. 1", "#1", "nº 1", French colour words; match.fdcSpellings).
- Seed: label text the crowd lists picked up as ingredients ("Caution", "Contains", "FD&C") is filtered
  (taxonomies LABEL_TEXT); names real labels use that the downloads lack go in tools/data/synonyms.csv.
- Ingredients looked up online are named as on the label (resolver createFromIdentity), the source's name kept as a
  synonym; for a shared name the bundled entry beats a looked-up 'u-' one (sqliteStore findExact).
