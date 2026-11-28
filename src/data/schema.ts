// SQLite schema (SPEC.md "Ingredient database"). Migrations are append-only; index = user_version.
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE ingredients (
    id TEXT PRIMARY KEY,
    canonical_name TEXT NOT NULL,
    inci_name TEXT,
    e_number TEXT,
    cas_number TEXT,
    category TEXT NOT NULL,
    domains TEXT NOT NULL CHECK (domains IN ('food','topical','both')),
    score_ingested REAL,
    score_topical REAL,
    confidence REAL,
    evidence_level TEXT NOT NULL CHECK (evidence_level IN ('robust','moderate','limited','none')),
    history_of_use TEXT NOT NULL CHECK (history_of_use IN ('traditional','long_commercial','novel')),
    undisclosed_mixture INTEGER NOT NULL DEFAULT 0,
    summary TEXT,
    status TEXT NOT NULL CHECK (status IN ('curated','provisional','rejected')),
    origin TEXT NOT NULL CHECK (origin IN ('seed','OFF','LLM','user')),
    rubric_version TEXT,
    last_reviewed TEXT
  );
  CREATE INDEX ingredients_e ON ingredients(e_number);
  CREATE INDEX ingredients_cas ON ingredients(cas_number);

  CREATE TABLE synonyms (
    text_normalized TEXT NOT NULL,
    ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
    type TEXT NOT NULL,
    lang TEXT,
    PRIMARY KEY (text_normalized, ingredient_id)
  );
  CREATE VIRTUAL TABLE synonyms_fts USING fts5(text_normalized, ingredient_id UNINDEXED, tokenize = 'trigram');

  CREATE TABLE flags (
    id INTEGER PRIMARY KEY,
    ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
    authority TEXT NOT NULL,
    classification TEXT NOT NULL,
    route TEXT NOT NULL CHECK (route IN ('oral','dermal','inhalation','any')),
    detail TEXT,
    as_of TEXT NOT NULL,
    source_url TEXT NOT NULL
  );
  CREATE INDEX flags_ing ON flags(ingredient_id);

  CREATE TABLE market_status (
    ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
    market TEXT NOT NULL,
    use TEXT NOT NULL CHECK (use IN ('food','leave-on','rinse-off','any')),
    status TEXT NOT NULL CHECK (status IN ('allowed','restricted','phasing out','banned')),
    effective_date TEXT,
    reason TEXT NOT NULL,
    source_url TEXT NOT NULL,
    as_of TEXT NOT NULL,
    PRIMARY KEY (ingredient_id, market, use)
  );

  CREATE TABLE products (
    barcode TEXT PRIMARY KEY,
    name TEXT,
    brand TEXT,
    product_type TEXT CHECK (product_type IN ('food','beauty')),
    use_type TEXT CHECK (use_type IN ('ingested','leave-on','rinse-off')),
    ingredients_raw TEXT,
    ingredients_parsed TEXT,
    source TEXT,
    fetched_at TEXT,
    score_cache TEXT,
    rubric_version TEXT,
    nutriments TEXT,
    food_category TEXT,
    nutrition_score REAL,
    nutriscore_grade TEXT,
    nova_group INTEGER
  );

  CREATE TABLE scans (
    id INTEGER PRIMARY KEY,
    product_id TEXT REFERENCES products(barcode),
    timestamp TEXT NOT NULL,
    method TEXT NOT NULL CHECK (method IN ('barcode','label photo','typed')),
    photo_path TEXT
  );

  CREATE TABLE unknowns (
    raw_text TEXT NOT NULL,
    normalized TEXT PRIMARY KEY,
    seen_count INTEGER NOT NULL DEFAULT 1,
    first_seen TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','resolved','ignored'))
  );

  CREATE TABLE user_prefs (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    avoid_list TEXT NOT NULL DEFAULT '[]',
    sensitivities TEXT NOT NULL DEFAULT '[]',
    score_overrides TEXT NOT NULL DEFAULT '{}',
    home_market TEXT NOT NULL DEFAULT 'CA'
  );
  INSERT INTO user_prefs (id) VALUES (1);
  `,
  `
  -- seed_version, rubric_version, built_at. Lets the app tell which data it has.
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  `
  -- Each scan keeps what was scored, so history works for photos and typed lists (no barcode)
  -- and can be re-scored under the current rubric.
  ALTER TABLE scans ADD COLUMN name TEXT;
  ALTER TABLE scans ADD COLUMN brand TEXT;
  ALTER TABLE scans ADD COLUMN ingredients_raw TEXT;
  ALTER TABLE scans ADD COLUMN use_type TEXT;
  ALTER TABLE scans ADD COLUMN source TEXT;
  ALTER TABLE scans ADD COLUMN nutriments TEXT;
  ALTER TABLE scans ADD COLUMN food_category TEXT;
  ALTER TABLE scans ADD COLUMN nova_group INTEGER;
  CREATE INDEX scans_time ON scans(timestamp);
  `,
  `
  -- Every hazard-list entry (matched to a seed ingredient or not), keyed by CAS, E-number or
  -- normalized name, so ingredients identified later can get their flags without the internet.
  CREATE TABLE IF NOT EXISTS hazard_refs (
    id INTEGER PRIMARY KEY,
    key_type TEXT NOT NULL CHECK (key_type IN ('cas','e','name')),
    key TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('flag','market')),
    authority TEXT, classification TEXT, route TEXT, detail TEXT,
    market TEXT, use TEXT, status TEXT, effective_date TEXT, reason TEXT,
    source_url TEXT NOT NULL,
    as_of TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS hazard_refs_key ON hazard_refs(key_type, key);

  -- AI evidence answers, keyed by normalized name + rubric version. Reused until expires_at
  -- (90 days), then the ingredient is re-assessed the next time you're online.
  CREATE TABLE llm_cache (
    key TEXT PRIMARY KEY,
    ingredient_id TEXT,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    response TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );

  -- Where an online-resolved ingredient's identity came from (tier 2) and when the AI last assessed it.
  ALTER TABLE ingredients ADD COLUMN source_url TEXT;
  ALTER TABLE ingredients ADD COLUMN assessed_at TEXT;

  -- Retry bookkeeping for names that matched nothing.
  ALTER TABLE unknowns ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE unknowns ADD COLUMN last_attempt TEXT;
  ALTER TABLE unknowns ADD COLUMN ingredient_id TEXT;

  -- Non-secret app settings (AI provider, model, on/off). API keys live in the phone's secure storage.
  CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  `
  -- Wikidata id (finds the right Wikipedia article) and the cached ingredient profile shown when you tap one.
  ALTER TABLE ingredients ADD COLUMN wikidata TEXT;
  ALTER TABLE ingredients ADD COLUMN traits TEXT; -- JSON array of dietary traits
  CREATE TABLE ingredient_about (
    ingredient_id TEXT PRIMARY KEY,
    summary TEXT, origin TEXT, history TEXT, manufacturing TEXT,
    sources TEXT NOT NULL,
    provider TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  `,
  `
  -- Where an ingredient list came from when it wasn't on the product or in Open Food/Beauty Facts
  -- (a page found online), so the result can say so and link to it.
  ALTER TABLE products ADD COLUMN source_url TEXT;
  ALTER TABLE scans ADD COLUMN source_url TEXT;
  `,
  `
  -- FDA "delisted" colour additives were read as bans for every use. Delisted only means no longer approved as a
  -- colour: only the certified synthetic dyes (and pre-1938 ones, and lead acetate) are real bans. Clear the rest
  -- from ingredients this phone identified itself; bundled ones are corrected by the database update.
  DELETE FROM market_status WHERE market = 'US' AND source_url LIKE '%hfpappexternal.fda.gov%'
    AND reason NOT LIKE '%subject to certification%' AND reason NOT LIKE '%prior to 1938%' AND reason NOT LIKE 'Lead Acetate:%';
  DELETE FROM market_status WHERE ingredient_id LIKE 'u-%' AND market = 'US' AND source_url LIKE '%hfpappexternal.fda.gov%'
    AND (reason LIKE 'D&C Blue No. 3:%' OR reason LIKE 'Ext. D&C Red No. 24:%' OR reason LIKE 'FD&C Yellow No. 1:%');
  `,
  `
  -- Where an entry's summary came from, and what its evidence level rests on (JSON [{text, url}]).
  ALTER TABLE ingredients ADD COLUMN summary_source TEXT;
  ALTER TABLE ingredients ADD COLUMN evidence_basis TEXT;
  `,
];
