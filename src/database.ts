import { parseTzif } from "./tzif.js";
import type {
  CompactTzBundle,
  HistoryMode,
  ParsedTzifZone,
  TimeZoneErrorResult,
  TimeZoneProvider,
  ZoneLookup,
  ZoneMetadata,
} from "./types.js";
import { createZoneLookupFromParsed, decodeCompactZoneEntry } from "./zone-record.js";

/**
 * Standalone clock abbreviations are inherently ambiguous (for example, CST can mean
 * Central Standard Time, China Standard Time, or Cuba Standard Time) and MUST NOT be
 * silently interpreted as a full IANA timezone region.
 */
const REJECTED_ABBREVIATIONS = new Set<string>([
  "EST",
  "EDT",
  "CST",
  "CDT",
  "MST",
  "MDT",
  "PST",
  "PDT",
  "AST",
  "ADT",
  "AKST",
  "AKDT",
  "HST",
  "HDT",
  "NST",
  "NDT",
  "CET",
  "CEST",
  "EET",
  "EEST",
  "WET",
  "WEST",
  "MET",
  "MEST",
  "BST",
  "IST",
  "TRT",
  "MSK",
  "JST",
  "KST",
  "SGT",
  "HKT",
  "PHT",
  "WIB",
  "WITA",
  "WIT",
  "AEST",
  "AEDT",
  "ACST",
  "ACDT",
  "AWST",
  "NZST",
  "NZDT",
  "CAT",
  "EAT",
  "WAT",
  "SAST",
  "ART",
  "BRT",
  "BRST",
  "CLT",
  "CLST",
  "COT",
  "PET",
  "VET",
  "EST5EDT",
  "CST6CDT",
  "MST7MDT",
  "PST8PDT",
]);

export function checkZoneIdentifierInput(zoneId: string): TimeZoneErrorResult | null {
  if (typeof zoneId !== "string" || zoneId.trim().length === 0) {
    return {
      ok: false,
      code: "invalid_input",
      message: "Timezone identifier must be a non-empty IANA zone string.",
    };
  }
  const trimmed = zoneId.trim();
  const upper = trimmed.toUpperCase();
  if (REJECTED_ABBREVIATIONS.has(upper) && !trimmed.includes("/")) {
    return {
      ok: false,
      code: "ambiguous_abbreviation",
      message: `Abbreviation "${trimmed}" is not an unambiguous IANA timezone region. Supply a full Area/Location identifier such as "America/New_York" or "Europe/Istanbul".`,
    };
  }
  return null;
}

export interface ZoneDatabaseOptions {
  readonly regionalOverrides?: CompactTzBundle;
  readonly historyMode?: HistoryMode;
  readonly source?: string;
}

/**
 * Builds an offline TimeZoneProvider from a standard IANA compact bundle and optional
 * regional backzone overrides.
 */
export function createZoneDatabase(
  standardBundle: CompactTzBundle,
  options?: ZoneDatabaseOptions,
): TimeZoneProvider {
  const regional = options?.regionalOverrides;
  const historyMode: HistoryMode = options?.historyMode ?? (regional ? "regional" : "standard");
  const dataVersion = standardBundle.v;
  const source =
    options?.source ??
    (historyMode === "regional"
      ? `iana-tzdb-${dataVersion}-backzone`
      : `iana-tzdb-${dataVersion}-standard`);

  const cache = new Map<string, ZoneLookup>();

  function allZoneNames(): readonly string[] {
    const names = new Set<string>();
    for (const k of Object.keys(standardBundle.z)) {
      if (!REJECTED_ABBREVIATIONS.has(k.toUpperCase())) names.add(k);
    }
    for (const k of Object.keys(standardBundle.a)) {
      if (!REJECTED_ABBREVIATIONS.has(k.toUpperCase())) names.add(k);
    }
    if (regional) {
      for (const k of Object.keys(regional.z)) {
        if (!REJECTED_ABBREVIATIONS.has(k.toUpperCase())) names.add(k);
      }
      for (const k of Object.keys(regional.a)) {
        if (!REJECTED_ABBREVIATIONS.has(k.toUpperCase())) names.add(k);
      }
    }
    return [...names].sort();
  }

  function resolveEntry(zoneId: string): {
    canonicalZoneId: string;
    isAlias: boolean;
    usedBackzone: boolean;
    parsed: ParsedTzifZone;
  } | null {
    // 1. Check regional overrides first when regional mode is active
    if (regional) {
      if (Object.prototype.hasOwnProperty.call(regional.z, zoneId)) {
        return {
          canonicalZoneId: zoneId,
          isAlias: false,
          usedBackzone: true,
          parsed: decodeCompactZoneEntry(regional.z[zoneId]!),
        };
      }
      if (Object.prototype.hasOwnProperty.call(regional.a, zoneId)) {
        const target = regional.a[zoneId]!;
        const entry = regional.z[target] ?? standardBundle.z[target];
        if (entry) {
          return {
            canonicalZoneId: target,
            isAlias: true,
            usedBackzone: Object.prototype.hasOwnProperty.call(regional.z, target),
            parsed: decodeCompactZoneEntry(entry),
          };
        }
      }
    }

    // 2. Standard canonical zones
    if (Object.prototype.hasOwnProperty.call(standardBundle.z, zoneId)) {
      return {
        canonicalZoneId: zoneId,
        isAlias: false,
        usedBackzone: false,
        parsed: decodeCompactZoneEntry(standardBundle.z[zoneId]!),
      };
    }

    // 3. Standard aliases (which might point to a regional-overridden target if regional is loaded!)
    if (Object.prototype.hasOwnProperty.call(standardBundle.a, zoneId)) {
      const target = standardBundle.a[zoneId]!;
      const regTarget = regional?.z[target];
      const entry = regTarget ?? standardBundle.z[target];
      if (entry) {
        return {
          canonicalZoneId: target,
          isAlias: true,
          usedBackzone: Boolean(regTarget),
          parsed: decodeCompactZoneEntry(entry),
        };
      }
    }

    return null;
  }

  function getZone(zoneId: string): { readonly ok: true; readonly zone: ZoneLookup } | TimeZoneErrorResult {
    const inputErr = checkZoneIdentifierInput(zoneId);
    if (inputErr) return inputErr;
    const trimmed = zoneId.trim();

    const cached = cache.get(trimmed);
    if (cached) {
      return { ok: true, zone: cached };
    }

    const resolved = resolveEntry(trimmed);
    if (!resolved) {
      return {
        ok: false,
        code: "unknown_zone",
        message: `Unknown IANA timezone "${trimmed}" in dataset ${source}.`,
      };
    }

    const warnings: string[] = [];
    if (resolved.usedBackzone) {
      warnings.push(
        "Pre-1970 offsets come from IANA backzone representative-city records and do not guarantee historical legal boundaries across an entire country or region.",
      );
    } else if (historyMode === "standard") {
      warnings.push(
        "Standard IANA mode shares canonical zone histories across merged regions prior to 1970; use regional backzone data when pre-1970 city-specific rules are needed.",
      );
    }

    const metadata: ZoneMetadata = {
      zoneId: trimmed,
      canonicalZoneId: resolved.canonicalZoneId,
      isAlias: resolved.isAlias,
      historyMode,
      dataVersion,
      source,
      warnings,
    };

    const lookup = createZoneLookupFromParsed(resolved.parsed, metadata);
    cache.set(trimmed, lookup);
    return { ok: true, zone: lookup };
  }

  return {
    historyMode,
    dataVersion,
    source,
    listZones: allZoneNames,
    hasZone(zoneId: string): boolean {
      if (checkZoneIdentifierInput(zoneId) !== null) return false;
      return resolveEntry(zoneId.trim()) !== null;
    },
    getZone,
  };
}

/**
 * Creates a custom TimeZoneProvider directly from user-supplied RFC 8536 TZif binary payloads.
 */
export function createTzifZoneProvider(
  zones: Readonly<Record<string, Uint8Array | ArrayBuffer>>,
  options?: { readonly dataVersion?: string; readonly source?: string; readonly historyMode?: HistoryMode },
): TimeZoneProvider {
  const dataVersion = options?.dataVersion ?? "custom-tzif";
  const source = options?.source ?? "custom-tzif";
  const historyMode: HistoryMode = options?.historyMode ?? "custom";
  const cache = new Map<string, ZoneLookup>();

  return {
    historyMode,
    dataVersion,
    source,
    listZones: () => Object.keys(zones).sort(),
    hasZone: (zoneId: string) =>
      checkZoneIdentifierInput(zoneId) === null &&
      Object.prototype.hasOwnProperty.call(zones, zoneId.trim()),
    getZone(zoneId: string) {
      const inputErr = checkZoneIdentifierInput(zoneId);
      if (inputErr) return inputErr;
      const trimmed = zoneId.trim();
      const cached = cache.get(trimmed);
      if (cached) return { ok: true, zone: cached };

      if (!Object.prototype.hasOwnProperty.call(zones, trimmed)) {
        return {
          ok: false,
          code: "unknown_zone",
          message: `Unknown zone "${trimmed}" in custom TZif provider.`,
        };
      }

      const parsed = parseTzif(zones[trimmed]!);
      if (!parsed.ok) return parsed;

      const metadata: ZoneMetadata = {
        zoneId: trimmed,
        canonicalZoneId: trimmed,
        isAlias: false,
        historyMode,
        dataVersion,
        source,
        warnings: [],
      };
      const lookup = createZoneLookupFromParsed(parsed.zone, metadata);
      cache.set(trimmed, lookup);
      return { ok: true, zone: lookup };
    },
  };
}
