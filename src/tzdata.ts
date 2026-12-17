import { createZoneDatabase } from "./database.js";
import { STANDARD_TZDATA_2026F } from "./data/standard-2026f.js";
import type { CompactTzBundle, TimeZoneProvider } from "./types.js";

export const IANA_TZDATA_VERSION = STANDARD_TZDATA_2026F.v;

export const standardTzData: CompactTzBundle = STANDARD_TZDATA_2026F;

/**
 * Creates a TimeZoneProvider backed by the bundled IANA 2026f standard timezone database.
 */
export function createStandardTimeZoneProvider(): TimeZoneProvider {
  return createZoneDatabase(STANDARD_TZDATA_2026F, {
    historyMode: "standard",
    source: `iana-tzdb-${IANA_TZDATA_VERSION}-standard`,
  });
}

/**
 * Shared singleton standard IANA 2026f TimeZoneProvider instance.
 */
export const standardTimeZoneProvider: TimeZoneProvider = createStandardTimeZoneProvider();
