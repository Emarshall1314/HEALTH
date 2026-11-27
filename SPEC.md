Product Healthiness Scanner — Build Spec




Product Healthiness Scanner — Build Spec
  ​Nov 27, 2026 · ​@E



Overview
Build a personal phone app that scans any food or personal-care product, matches each
ingredient against a local scored database, and returns 0–100 scores with a plain-language
breakdown: an ingredient score for every product, plus a separate nutrition score for
foods and drinks. It works offline for anything already in the database and goes online
(Open Food Facts, regulatory sources, then an LLM) only when it meets something it
doesn't know.

The app makes these design choices on purpose. Hand them to Claude Code as hard
requirements:

       Score and confidence are separate. A score says how concerning an ingredient looks.
       Confidence says how much evidence backs that up. An ingredient with no safety data
       is shown as "unknown", never as "safe".
       Hazard is not risk. An IARC or Prop 65 listing says something can cause harm, not that
       it does at the amounts in a product. Every flag must say what kind of evidence it is.
       Route matters. One ingredient can be fine to eat and a problem on skin, or the
       reverse, so each ingredient has a separate ingested score and topical score.
       Every number is explainable. Tapping any score shows the rules and sources that
       produced it. No black-box ratings.
       The local database is the source of truth. Anything from the internet or an LLM is
       stored as provisional until you review it, and it never silently overwrites an entry you
       curated.
       Personal, not clinical. This is a decision aid for one person, not medical advice. It's built
       for your use, and the licensing notes in Data sources assume nobody else will use it.


Scanning
Use both methods. The barcode is the quick, everyday path. A photo of the ingredient
label is the fallback that always works, offline included, and it's the more trustworthy
source, because it's what is actually printed on the pack you're holding. Typing or pasting
ingredients is a third way in, for receipts, websites and testing.




                                                                                             Page 1 of 18
Product Healthiness Scanner — Build Spec




  Method                             Speed           Works offline   Accuracy      Weak spot

  Barcode → Open                     ~1 s            Only for        Depends on    Missing products,
  Food Facts / Open                                  products        crowd data    out-of-date recipes,
  Beauty Facts                                       already                       thin cosmetics
                                                     cached                        coverage

  Label photo → on-                  ~5–10 s         Yes             High after    Curved or shiny
  device OCR                         including the                   you fix the   packs, tiny print,
                                     review                          text          labels in several
                                                                                   languages

  Typed / pasted                     Varies          Yes             Exact         Tedious




scan flow · two input paths into one scoring pipeline

Both paths feed one parse → match → score pipeline, so the result looks the same
however you scanned. A barcode hit that comes back without an ingredient list goes to
the photo path automatically.

Implementation notes for Claude Code



                                                                                                   Page 2 of 18
Product Healthiness Scanner — Build Spec




       Barcode: use react-native-vision-camera with its ML Kit barcode-scanner plugin.
       Support the retail formats only: EAN-13, EAN-8, UPC-A and UPC-E. Use OFF's
       universal lookup, which returns product_type , to send the product down the food or
       beauty route.
       Label OCR: take a still photo, not live frames, so you can crop it. Then run ML Kit's on-
       device Latin text recognition, for example through react-native-vision-camera-
       mlkit or Infinite Red's react-native-mlkit-text-recognition . Both need an Expo
       development build, not Expo Go.
       Review step: always show the recognized text in an editable field, with low-
       confidence words highlighted. On labels in several languages, let the user drag to
       select the section to use.
       Product type: for a photo or typed entry, ask once whether it's food, leave-on or rinse-
       off. This choice selects the scoring route. For foods, also offer a second photo of the
       nutrition panel. Read it with the same OCR into a fixed form (energy, sugars,
       saturated fat, salt, protein and fibre per 100 g) for you to check.


Data sources
Two kinds of data feed the app: product data, which maps a barcode to an ingredient list,
and hazard data, which says what is known about each ingredient. All of the sources
below are free. The hazard sources are what the scoring rubric reads from.


  Source                                   What it gives             Access                      Role in the app

  Open Food Facts                          Barcode → name,           Free REST API (v2/v3),      Main barcode
                                           brand, ingredient         no key. Limits: 100         lookup for food
                                           text, additives, Nutri-   product reads/min, 10
                                           Score, NOVA               searches/min. Nightly
                                                                     dumps

  Open Beauty Facts                        The same for              Same codebase and           Barcode lookup for
                                           cosmetics and             API. A universal scan       anything you put
                                           personal care             returns                     on your skin
                                                                      product_type (food,
                                                                     beauty, pet food,
                                                                     product)

  IARC Monographs                          Carcinogen                Downloadable                Main input to the
                                           classification: Group     classification list, also   cancer-hazard
                                           1 / 2A / 2B / 3           browsable in IARC-          penalty
                                                                     MonDO




                                                                                                               Page 3 of 18
Product Healthiness Scanner — Build Spec




  Source                                   What it gives           Access                Role in the app

  EU CosIng                                INCI names,             Public annex export   Synonyms, plus
                                           ingredient functions,   API                   cosmetic bans and
                                           Annex II (banned)                             limits
                                           and Annex III–VI
                                           (restricted or
                                           allowed, with limits)

  California Prop 65                       Chemicals known to      Downloadable list     Secondary flag
  list (OEHHA)                             the state to cause
                                           cancer or
                                           reproductive harm

  FDA (color                               US approval status.     Web pages and         US regulatory
  additives, food                          FD&C Red No. 3 is       inventories           flags. Tracked
  additive status,                         revoked for food,                             separately
  GRAS)                                    with a 15 Jan 2027                            because the rules
                                           deadline                                      are changing (see
                                                                                         below)

  EU food additive                         Authorized              Web and downloads     E-number
  database (E-                             additives, ADIs, re-                          synonyms and food
  numbers) / EFSA                          evaluations                                   additive status

  EWG Skin Deep                            1–10 hazard scores      No public API         Manual reference
                                           and data-availability                         only. Don't scrape
                                           ratings for cosmetics                         it. Its method
                                                                                         (hazard plus a
                                                                                         separate data-
                                                                                         availability rating)
                                                                                         is the model for
                                                                                         score-plus-
                                                                                         confidence here

  PubChem                                  CAS numbers,            Free API              Identity resolution
                                           structures, identity                          when names are
                                           matching                                      ambiguous


Other markets. For the banned-elsewhere notes, the seed pipeline also imports status
lists from the UK, Canada (including Health Canada's Cosmetic Ingredient Hotlist),
Australia/New Zealand and Japan, where they're published in a usable form. Gaps are
filled by the LLM evidence job. Those entries need a source URL and stay provisional until
you review them.




                                                                                                        Page 4 of 18
Product Healthiness Scanner — Build Spec




US rules are moving, so the regulatory layer must be easy to update. In April 2025 HHS
and FDA announced a plan to phase out petroleum-based food dyes. FDA also asked for
Red No. 3 to come out before its 2027 deadline. On 11 Aug 2026 FDA proposed ending self-
affirmed GRAS, with comments due 9 Dec 2026. So store every regulatory status with an
 as_of date and a source URL, never as a hard-coded fact.

Licensing. Open Food Facts and Open Beauty Facts data is under the ODbL. That's fine
for personal use. If you ever publish the database, you have to credit OFF and share it
under the same licence. Send a descriptive User-Agent (app name, version, contact) on
every API call, as OFF asks.


Ingredient database
The database is an on-device SQLite file. It ships pre-seeded with about 2,000 to 3,000 of
the most common ingredients and grows as you scan. Matching an ingredient name is the
hard part, so the synonym table matters as much as the scores.


Tables

  Table                       Key fields                              Notes

   ingredients                 id , canonical_name , inci_name ,      One row per substance
                               e_number , cas_number , category
                              (e.g. preservative, colorant,
                              emulsifier, whole food, sweetener),
                               domains (food / topical / both),
                               score_ingested , score_topical ,
                               confidence (0–1), evidence_level
                              (robust / moderate / limited / none),
                               history_of_use (traditional food /
                              long commercial use / novel),
                               summary (2–3 plain sentences),
                               status (curated / provisional /
                              rejected), origin (seed / OFF / LLM
                              / user), rubric_version ,
                               last_reviewed

   synonyms                    text_normalized , ingredient_id ,      Indexed with SQLite FTS5 and
                               type (common, INCI, E-number,          trigram matching for fuzzy lookups
                              CAS, other language, OCR
                              misspelling), lang




                                                                                                   Page 5 of 18
Product Healthiness Scanner — Build Spec




  Table                       Key fields                              Notes

      flags                    ingredient_id , authority (IARC,       The scoring engine reads only this
                              EU Annex II, EU Annex III, FDA, Prop    table plus history_of_use . Never
                              65, EFSA, EU endocrine-disruptor        parse prose to get a score
                              list, EU fragrance allergen),
                               classification , route (oral /
                              dermal / inhalation / any), detail ,
                               as_of , source_url

      products                 barcode , name , brand ,               Caches every product you scan, so
                               product_type (food / beauty),          a repeat scan works offline
                               use_type (ingested / leave-on /
                              rinse-off), ingredients_raw ,
                               ingredients_parsed (JSON),
                               source , fetched_at , score_cache ,
                               rubric_version

      scans                    id , product_id , timestamp ,          Your history
                               method (barcode / label photo /
                              typed), photo_path

      unknowns                 raw_text , normalized ,                Queue for names that didn't
                               seen_count , first_seen , status       match. Feeds online lookup and
                              (pending / resolved / ignored)          your review

      user_prefs               avoid_list (ingredient ids or tags),   Personal rules. These alert you
                               sensitivities (e.g. fragrance          whatever the score is
                              allergy, pregnancy),
                               score_overrides


For foods, the products row also stores nutriments (per 100 g or ml, as JSON),
 food_category (which Nutri-Score rules apply), nutrition_score , nutriscore_grade
and nova_group .

A market_status table holds one row per ingredient, market and use: ingredient_id ,
 market (EU, UK, US, US-CA, CA, AU/NZ, JP), use (food / leave-on / rinse-off / any),
 status (allowed / restricted / phasing out / banned), effective_date , reason ,
 source_url , as_of . The scoring engine and the banned-elsewhere notes both read from
it.


Normalizing and parsing ingredient text
Raw label text is messy. Write the parser as a pure, heavily tested function:

   1. Lowercase the text, strip accents, and standardize punctuation and whitespace.



                                                                                                    Page 6 of 18
Product Healthiness Scanner — Build Spec




   2. Remove boilerplate ("ingredients:", "contains 2% or less of", "may contain", allergen
       bolding) and record percentages when they're present.
   3. Split on commas and semicolons, but keep parentheses and brackets together.
        chocolate (sugar, cocoa butter) becomes a parent ingredient with two children,
       and the children are what get scored.
   4. Resolve each item in this order: exact synonym, then E-number or CI-number pattern,
       then CAS pattern, then fuzzy match (trigram similarity ≥ 0.85; if below that, mark the
       match as uncertain and ask you).
   5. Treat known label conventions as special cases. For example, "fragrance/parfum" and
       "natural flavors" are undisclosed mixtures. They get their own entries with a fixed
       moderate score and low confidence, because the actual contents are unknown.


Seeding the database (a one-time pipeline Claude Code builds in /tools )
   1. Pick the ingredients. Download the Open Food Facts and Open Beauty Facts
       ingredient and additive taxonomies. Rank ingredients by how often they appear in the
       nightly dumps and take the top 2,000 to 3,000.
   2. Import flags. Parse the IARC list, the CosIng annexes, the Prop 65 list, the FDA color
       additive status list and the EU E-number list, plus other markets' ban lists (UK,
       Canada, Australia/NZ, Japan), into flags , matching on CAS number first and names
       second.
   3. Draft entries. Run a batch LLM job that writes summary , history_of_use and
        evidence_level for each ingredient, using only the imported flags plus cited
       sources. All drafts land as provisional .
   4. Score. Run the deterministic scoring engine (next section) over everything.
   5. Review. Use a review screen, or a CSV round-trip, to promote entries to curated .
       Start with the 200 you're most likely to meet.
   6. Bundle. Ship the result as seed.db with a version number. Later updates come as
       signed diff files you host yourself, for example on GitHub Releases.



Scoring model
Scores are produced by fixed rules from the flags table. An LLM never invents them.
Each ingredient gets a 0–100 score per route, where higher is better. A product's score is a
position-weighted average of its ingredients, with a ceiling set by its worst ingredient, so
one bad ingredient can't be averaged away. All numbers below live in a versioned
rubric.json . They're starting values to tune, and changing them re-scores everything.




                                                                                        Page 7 of 18
Product Healthiness Scanner — Build Spec




Ingredient score
Start from a base set by history of use, add an evidence bonus, then subtract penalties.
Penalties are grouped by health endpoint. Within one endpoint only the largest penalty
counts, so IARC and Prop 65 listings for the same cancer concern aren't double-counted.
Penalties from different endpoints add up.

  \text{score}_{route} = \max\Big(0,\ \text{base} + \text{bonus} - \sum_{e \in
  \text{endpoints}} \max_{f \in e} \text{penalty}(f)\Big)



  Rule                                       Endpoint        Effect

  Traditional food or substance (eaten       base            100
  or used for centuries, e.g. oats, water,
  salt, olive oil)

  Long commercial use, approved, no          base            85
  flags

  Novel or little-studied                    base            70 (and low confidence)

  Well-studied ( evidence_level =            bonus           +10 (max 100)
  robust) with no flags

  Banned for this use (EU Annex II for       regulatory      Score capped at 10
  topical; revoked by FDA or not
  authorized in the EU for food)

  IARC Group 1, relevant route               cancer          −70

  IARC Group 2A                              cancer          −50

  IARC Group 2B                              cancer          −35

  Prop 65 (cancer)                           cancer          −20

  Prop 65 (reproductive) or EU               reproductive    −25
  reproductive-toxicity classification

  EU-identified endocrine disruptor /        endocrine       −30 / −15
  suspected (under assessment)

  Known skin sensitizer or EU-labelled       sensitization   −15
  fragrance allergen (topical only)

  Allowed with limits (EU Annex III–VI,      regulatory      −5
  e.g. preservative maximums)




                                                                                       Page 8 of 18
Product Healthiness Scanner — Build Spec




  Rule                                       Endpoint        Effect

  Banned or restricted in one major          regulatory      −15
  market but allowed in another

  Nutrition marker in food (added            —               None here: scored separately in
  sugar, refined starch)                                     the Nutrition score

  Undisclosed mixture ("fragrance",          —               Fixed at 50, confidence 0.3
  "natural flavors")


Route rule: a flag only applies to the route it was found for. Ethanol in alcoholic drinks is
IARC Group 1 for drinking, not for skin. Titanium dioxide's IARC 2B listing is based on
inhalation, so it shouldn't hit a lotion's topical score. It does still get the EU flag on the
ingested side, because the EU no longer authorizes it as a food additive.

Confidence comes from evidence_level : robust 0.9, moderate 0.7, limited 0.5, none 0.2.
Entries still marked provisional are multiplied by 0.8.


Product score
   1. Position weight. Labels list ingredients from most to least by weight, so ingredient i
       gets weight 1/√i. Sub-ingredients inside parentheses split their parent's weight.
       Caveat: on cosmetics, ingredients under 1% can appear in any order, so the tail of the
       list is approximate.
   2. Weighted average. Average the ingredient scores using those weights, with the
       route chosen by use_type . For rinse-off products, topical penalties are halved,
       except bans and allergens.
   3. Worst-ingredient ceiling. Each flag has a severity set in rubric.json, and the most
       severe flag in the product sets its ceiling. A moderate flag (a possible carcinogen or
       suspected hormone disruptor with weaker evidence, e.g. BHA) caps the product at
       59. A high flag (a probable or possible carcinogen that's also banned in another major
       market, e.g. potassium bromate, or a strong allergen in a leave-on product, e.g.
       methylisothiazolinone) caps it at 49. A critical flag (banned for this use, e.g. Red No. 3
       in food, or a proven carcinogen by this route, e.g. ethanol in an alcoholic drink) caps it
       at 39. Flags where markets disagree but the evidence is weak (e.g. titanium dioxide in
       food) don't cap the score. Rinse-off use moves a flag down one tier, except bans.
   4. Confidence. Take the weighted average of ingredient confidence, multiplied by the
       share of ingredients matched. If fewer than 80% matched, the score is greyed out and
       marked Incomplete.
   5. Personal alerts. Anything on your avoid list shows a banner whatever the score is.




                                                                                            Page 9 of 18
Product Healthiness Scanner — Build Spec




Bands: 80–100 Great · 60–79 Good · 40–59 Caution · 0–39 Avoid. The same bands apply to
ingredients and products.


Banned-elsewhere notes
If any ingredient is banned, restricted or being phased out in another major market, the
result screen shows a note whatever the score. The score effect stays the −15 rubric rule.
The note is there so you know.

       What it shows: the ingredient, which markets ban or restrict it, for which use, since
       when, a one-line reason and a source link. For example: "Titanium dioxide (E171): not
       allowed as a food additive in the EU since 2022. Allowed in the US."
       Relative to you: you set a home market in Settings, and notes read "banned in EU,
       allowed where you are". A ban in your own market isn't a note. It's a critical flag.
       Always shown, with the use named: every ban shows on the result screen, even
       when it covers a different use from this product's, and the note says which use it
       covers. A lotion with MI reads "Banned in EU leave-on products." A rinse-off shampoo
       with MI still gets the note, worded "Banned in EU leave-on products; allowed in rinse-
       off at low levels." Whether the ban covers this product's use only affects the score
       cap, not whether you see the note.
       Phase-outs count: scheduled bans show as "being phased out" with the date, for
       example Red No. 3 in US food by 15 Jan 2027.
       Markets covered at first: EU, UK, US (federal and California), Canada, Australia/New
       Zealand and Japan. The list is configurable.


Nutrition score (foods and drinks only)
Foods and drinks get a second, separate 0–100 score for nutritional quality. The two are
never merged into one number. A product can be clean on ingredients but poor on
nutrition (fruit juice with lots of sugar), or the other way round, and you should see both.

   1. Inputs, per 100 g or 100 ml: energy, sugars, saturated fat, salt, protein, fibre, the share
       of fruit, vegetables and legumes, and, for drinks, whether sweeteners are present.
       These come from Open Food Facts' nutriments on a barcode hit. Otherwise they
       come from a photo of the nutrition panel, read by OCR into a fixed form you can
       correct, or you type them in.
   2. Method: implement the current Nutri-Score algorithm locally as a pure function, so it
       works offline. The algorithm was updated in 2023, with separate rules for general
       foods, for fats, oils and nuts, and for drinks. Under the update, milk and plant-based
       drinks use the drink rules, only water can get an A, and drinks with sweeteners get
       extra unfavourable points. Build test cases with Santé publique France's official
       calculator for the updated algorithm.



                                                                                              Page 10 of 18
Product Healthiness Scanner — Build Spec




     3. Converting to 0–100: each Nutri-Score letter maps to a range: A 80–100, B 60–79, C
       40–59, D 20–39, E 0–19. The exact points place the product within its range. That
       keeps the app's colour bands: A is Great, B Good, C Caution, D and E Avoid.
     4. Processing: the NOVA group (1–4) from Open Food Facts shows as a badge next to
       the nutrition score. It isn't folded into either score.
     5. Missing data: with no nutrition panel the app shows "No nutrition data" and a button
       to photograph the panel. The ingredient score still shows.

Caveat: Nutri-Score rates per 100 g, not per portion, and is designed to compare similar
products. It's for choosing between two cereals, not for judging cereal against cheese.


Worked example: a leave-on moisturizer
Scores here come from the rubric above, applied to an illustrative six-ingredient label.


 #           Ingredient                    Rules applied                           Score Confidence Weight
                                                                                                    share

 1           Water (aqua)                  traditional                             100   0.9        27%

 2           Glycerin                      long use 85 + well-studied 10           95    0.9        19%

 3           Cetearyl alcohol              long use, moderate evidence             85    0.7        16%

 4           Fragrance                     undisclosed mixture                     50    0.3        14%
             (parfum)

 5           Phenoxyethanol                85 + 10 − 5 (EU preservative limit)     90    0.9        12%

 6           BHA                           85 − 35 (IARC 2B; Prop 65 is the same   35    0.7        11%
                                           endpoint, so it doesn't add) − 15
                                           (suspected endocrine disruptor)


The weighted average is 81 (Great), but BHA carries a moderate-severity flag, so its
ceiling brings the product down to 59 — Caution, with a confidence of 0.76. The result
screen leads with the cause: "Capped by BHA: possible carcinogen (IARC 2B), suspected
endocrine disruptor." Fragrance is shown as an unknown, not as a problem.


Offline vs online
Offline, the app can scan a label photo, parse it, match ingredients, score them, and re-
open any product you've scanned before. It needs the network for three things: looking
up a barcode for the first time, resolving an ingredient it doesn't know, and fetching
database updates. Each ingredient lookup tries the tiers below in order and stops at the
first confident answer.




                                                                                                          Page 11 of 18
Product Healthiness Scanner — Build Spec




  Tier        Source                               Network   Result

  0           Local ingredients via an exact       No        Scored, using the stored
              synonym                                        confidence

  1           Local fuzzy match (trigram ≥ 0.85)   No        Scored, with a "matched as …"
              or E-, CI- or CAS-number pattern               note you can correct

  2           Open Food Facts / Open Beauty        Yes       Identity confirmed and flags
              Facts taxonomy, CosIng, PubChem                imported. Saved as provisional
                                                             and scored by the rubric

  3           LLM with web search, given the       Yes       Saved as provisional with an AI-
              rubric and flag schema                         assessed badge, and added to your
                                                             review queue

  —           Nothing found, or you're offline     —         Shown as Unknown (grey), added
                                                             to unknowns , and retried
                                                             automatically when you're back
                                                             online



LLM guardrails
       The LLM gathers evidence. It doesn't score. It returns structured flags (authority,
       classification, route, URL) plus a summary, using a strict JSON schema. The
       deterministic engine then computes the score, so LLM entries and curated entries are
       scored the same way.
       Sources are required. Every flag needs a URL from the search results. Flags without
       one are dropped. If there's no evidence, the LLM must return evidence_level: none ,
       not a guess.
       Use temperature 0, and cache each answer keyed by the normalized name plus the
       rubric version.
       It never overwrites a curated entry. If it disagrees with one, it opens a review item
       instead.
       Use the Claude API with its web search tool. Keep the model name in config. For
       personal use, the API key can live in the device's secure storage (Keychain / Keystore).
       If you'd rather not keep it on the phone, put a tiny proxy in front, such as a Cloudflare
       Worker.
       Use it for ingredients, not whole products. A product only goes to the LLM when
       OCR text is unreadable, and only to clean up the text. It never goes there to be
       judged.




                                                                                          Page 12 of 18
Product Healthiness Scanner — Build Spec




Caching and sync
       Every product fetched is stored in products . Re-scans are instant and work offline.
       Refresh after 90 days, because products get reformulated.
       Every ingredient resolved online is stored permanently.
       Database updates come down as a versioned diff file checked at most once a day.
       Bumping rubric_version re-scores cached products when the app launches.
       Optional: settings can pre-download an offline barcode pack (for example, products
       sold in your country from the OFF dump). The full dump is large, so this is opt-in.


Architecture and tech stack
Recommended stack: React Native with Expo (TypeScript) and an on-device SQLite
database. It runs well on Samsung Galaxy phones, keeps an iPhone version possible later
from the same code, suits Claude Code's strength in TypeScript, and has mature camera
and ML Kit libraries for the scanner. If you're sure it will only ever run on Android, Kotlin
with Jetpack Compose is an equally good choice.




app architecture · on-device core, optional online services

The scoring engine only reads from the local database and never calls the network. The
lookup module is the only part that goes online, and it writes its results back to SQLite as
provisional entries.




                                                                                         Page 13 of 18
Product Healthiness Scanner — Build Spec




  Layer                    Choice                               Why

  App                      Expo (development build) + expo-     Native camera modules need a
                           router, TypeScript                   development build, not Expo Go

  Camera /                  react-native-vision-camera + ML     On-device and fast, and it works
  scan                     Kit barcode and text recognition     offline
                           plugins

  Storage                   expo-sqlite with FTS5; seed         Offline-first, with fast fuzzy search
                           shipped as an asset                  over synonyms

  Engine                   Plain TS module + rubric.json        Deterministic and unit-testable;
                                                                could later be reused in a web
                                                                version

  Secrets                   expo-secure-store for the API key   Keychain / Keystore-backed

  Seed tools               Node or Python scripts in /tools     Run on your computer, never in the
                                                                app


Installing it as a personal app. The app is built as an Android APK and installed straight
onto your Samsung, with no Play Store involved. First, turn on Developer options and USB
debugging. Then check Samsung's Auto Blocker (Settings › Security and privacy › Auto
Blocker). It blocks app installs from anywhere except the Galaxy Store and Play Store, and
it also blocks commands sent over a USB cable. It's on by default on phones that shipped
with One UI 6.1.1, so turn it off while you install or develop, then turn it back on. Claude
Code can then build and install over USB with "npx expo run:android", or produce an APK
you copy to the phone. Bundle the ML Kit models inside the app so scanning works the
first time with no download.


Screens
   1. Scan: camera with a barcode / label-photo toggle, plus a "type it" option.
   2. Review text: the editable OCR text, with uncertain matches underlined and a choice
       of food, leave-on or rinse-off.
   3. Result: a large score and band, a confidence meter, a one-line reason ("Capped by
       BHA"), the top 3 concerns, then every ingredient as a coloured chip in label order.
       Unknowns are grey. Foods show two scores side by side, Ingredients and Nutrition
       (with its Nutri-Score letter), plus a NOVA badge. There is no combined number. If an
       ingredient is banned or being phased out in another market, a "Banned elsewhere"
       note appears under the scores.




                                                                                                 Page 14 of 18
Product Healthiness Scanner — Build Spec




   4. Ingredient detail: the score for each route, how it was calculated (base, bonus, each
       penalty with its source link and date), a plain summary, and what the evidence means.
   5. History: past scans with search and filtering by band. Each can be re-scored under
       the current rubric.
   6. Review queue: provisional and AI-assessed entries to approve, edit or reject.
   7. Settings: home market (for banned-elsewhere notes), avoid list, sensitivities, LLM on
       or off, data update, offline barcode pack, and exporting the database as CSV.


Build plan for Claude Code
Build the engine before the camera. Parsing, matching and scoring are where the app is
right or wrong, and they can be tested without a phone. Give Claude Code one phase at a
time, and don't move on until the "done when" column passes.


  Phase                       Scope                                       Done when

  0. Scaffold                 Expo + TypeScript app (development          App installs and launches on your
                              build), SQLite, Jest, lint, folder layout   Samsung phone; npm test runs
                              below

  1. Core                      parse() , normalize() , match() ,          50+ real label texts saved as test
  engine                       scoreIngredient() ,                        fixtures; snapshot tests of parsed
                               scoreProduct() , rubric.json ,             output; the worked example in
                              nutritionScore(), with no UI                this spec reproduces exactly (81
                                                                          → capped 59); nutrition scores
                                                                          match the official Nutri-Score
                                                                          calculator on 30 test foods

  2. Seed data                 /tools pipeline: taxonomies, IARC,         2,000+ ingredients; ≥ 90% of
                              CosIng, Prop 65, FDA, E-numbers →           fixture ingredients match at tier
                               seed.db                                    0–1; every flag has source_url
                                                                          and as_of

  3. Scanning                 Barcode → OFF/OBF lookup; label             10 real products scanned each
                              photo → crop → on-device OCR →              way; OCR text needs at most a
                              editable text; nutrition-panel photo;       few fixes on a flat, well-lit label
                              typed entry

  4. Results UI               Result, ingredient detail, history;         Every score shows how it was
                              airplane-mode behaviour                     calculated; works fully offline for
                                                                          cached products and label
                                                                          photos; banned-elsewhere notes
                                                                          show the market, date and source




                                                                                                          Page 15 of 18
Product Healthiness Scanner — Build Spec




  Phase                       Scope                                      Done when

  5. Online                   Tiers 2–3, LLM evidence gathering,         Unknowns resolve when back
  fallback                    review queue                               online; LLM output validated
                                                                         against the schema; curated
                                                                         entries are never overwritten

  6. Personal +               Avoid list, sensitivities, update diffs,   Avoid-list items always alert;
  sync                        rubric re-scoring                          changing the rubric re-scores
                                                                         history



Repo layout

  /app                            screens and navigation (expo-router)
  /src/engine                     parse, normalize, match, score         (pure TS, no React)
  /src/data                       SQLite access, migrations, seed loader
  /src/lookup                     OFF/OBF client, tier-2 sources, LLM client
  /src/scan                       barcode + OCR wrappers
  /rubric.json                    scoring rules (versioned)
  /tools                          seed pipeline scripts (Node or Python)
  /fixtures                       real label texts + expected parses
  CLAUDE.md                       this spec, condensed + coding rules



Kickoff prompt
Paste this into Claude Code along with this document (exported as Markdown and saved
as SPEC.md in the repo):

  Read SPEC.md. We are building the app it describes, one phase at a time.
  Start with Phase 0 and Phase 1 only. Hard rules:
  - The scoring engine is pure TypeScript, deterministic, and has no network or
  LLM calls.
  - All scoring numbers come from rubric.json, never hard-coded.
  - Score and confidence are always separate fields.
  - Foods get two separate scores (ingredients and nutrition); never merge
  them.
  - Target Android (Samsung Galaxy) first.
  - Write tests first for parse/match/score; reproduce the worked example in
  SPEC.md exactly.
  When Phase 1 passes, stop and show me the test results before continuing.




                                                                                                     Page 16 of 18
Product Healthiness Scanner — Build Spec




Risks, caveats, open questions
The biggest risk is false confidence: a clean-looking number covering missing data or a
misread label. Most of the rules above exist to prevent that.


  Risk                                            Mitigation

  Crowd-sourced barcode data is outdated or       Show the data's source and age; offer a one-
  wrong (reformulations)                          tap "verify with label photo"; prefer label
                                                  text over database text when they differ

  OCR misreads (curved packaging, small           Always show the editable text before
  print, glare)                                   scoring; underline uncertain fuzzy matches

  Hazard read as risk (e.g. IARC Group 1 covers   Every flag shows a one-line "what this
  both processed meat and tobacco smoke, at       means" note; the ingredient detail screen
  very different levels of risk)                  explains hazard vs dose

  Dose is invisible: labels rarely give amounts   Position weighting is a stand-in;
                                                  percentages are used when they're printed

  The ingredient score alone misses nutrition     Foods get a separate Nutrition score based
  (a sugary soda can look fine)                   on Nutri-Score, shown next to the
                                                  ingredient score and never merged with it

  Regulations change (US dyes, GRAS)              Every flag carries as_of and a URL;
                                                  updates come as data diffs, never as code
                                                  changes

  LLM hallucination                               The LLM gathers evidence only, sources are
                                                  required, entries stay provisional, you
                                                  review them



Open questions
       Starting weights in rubric.json : review the penalty table once 50 products have
       been scored and adjust it to match your judgement


Sources
       Open Food Facts API introduction (rate limits)
       Open Beauty Facts / universal scanning API
       Open Beauty Facts data and licence
       IARC-MonDO classification database
       EU CosIng annex export API



                                                                                        Page 17 of 18
Product Healthiness Scanner — Build Spec




       FDA: phase-out of petroleum-based food dyes
       FDA: Red No. 3 accelerated phase-out letter
       Akin Gump: 2026 GRAS proposed rule
       EWG Skin Deep FAQ (scoring and data availability)
       Margelo: barcode scanning in React Native (2026)
       react-native-vision-camera-mlkit (OCR plugin)

Added for the nutrition score and Samsung install:

       Nutri-Score 2023 update (Nature Food)
       Max Rubner-Institut summary of the Nutri-Score revision
       Santé publique France: Nutri-Score and calculators
       Samsung: Auto Blocker feature




                                                                 Page 18 of 18
