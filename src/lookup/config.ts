/** AI answers (with their sources) are reused for this long, then re-checked when online. */
export const AI_REFRESH_DAYS = 90;
/** Wait this many days between retries for a name nothing could identify (multiplied by attempts). */
export const UNKNOWN_RETRY_DAYS = 1;
/** At most this many lookups per run, to stay polite to free APIs. */
export const RESOLVE_BATCH = 15;
