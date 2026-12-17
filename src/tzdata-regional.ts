import { createZoneDatabase } from "./database.js";
import { REGIONAL_TZDATA_2026F } from "./data/regional-2026f.js";
import { STANDARD_TZDATA_2026F } from "./data/standard-2026f.js";
import type { CompactTzBundle, TimeZoneProvider } from "./types.js";

export const IANA_REGIONAL_TZDATA_VERSION = REGIONAL_TZDATA_2026F.v;

export const regionalTzDataOverrides: CompactTzBundle = REGIONAL_TZDATA_2026F;

/**
 * Creates a TimeZoneProvider combining IANA 2026f standard rules with IANA 2026f backzone
 * pre-1970 regional history overrides (representative-city records).
 */
export function createRegionalTimeZoneProvider(): TimeZoneProvider {
  return createZoneDatabase(STANDARD_TZDATA_2026F, {
    regionalOverrides: REGIONAL_TZDATA_2026F,
    historyMode: "regional",
    source: `iana-tzdb-${IANA_REGIONAL_TZDATA_VERSION}-backzone`,
  });
}

/**
 * Shared singleton regional (backzone-enabled) IANA 2026f TimeZoneProvider instance.
 */
export const regionalTimeZoneProvider: TimeZoneProvider = createRegionalTimeZoneProvider();
