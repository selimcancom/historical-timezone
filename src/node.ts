import { readFile } from "node:fs/promises";
import path from "node:path";
import { checkZoneIdentifierInput } from "./database.js";
import { parseTzif } from "./tzif.js";
import type { TimeZoneErrorResult, ZoneLookup, ZoneMetadata } from "./types.js";
import { createZoneLookupFromParsed } from "./zone-record.js";

export interface LoadSystemZoneOptions {
  /** Base directory containing compiled TZif files (defaults to "/usr/share/zoneinfo"). */
  readonly zoneinfoDir?: string;
}

/**
 * Loads a single IANA zone directly from a local TZif file on disk (Node.js only).
 * Validates against path traversal before reading.
 */
export async function loadSystemZone(
  zoneId: string,
  options?: LoadSystemZoneOptions,
): Promise<{ readonly ok: true; readonly zone: ZoneLookup } | TimeZoneErrorResult> {
  const inputErr = checkZoneIdentifierInput(zoneId);
  if (inputErr) return inputErr;
  const trimmed = zoneId.trim();
  if (trimmed.includes("..") || trimmed.startsWith("/") || trimmed.includes("\\")) {
    return {
      ok: false,
      code: "invalid_input",
      message: `Zone identifier "${trimmed}" contains disallowed path characters.`,
    };
  }
  const baseDir = path.resolve(options?.zoneinfoDir ?? "/usr/share/zoneinfo");
  const targetPath = path.resolve(baseDir, trimmed);
  if (!targetPath.startsWith(baseDir + path.sep)) {
    return {
      ok: false,
      code: "invalid_input",
      message: `Resolved path for zone "${trimmed}" escapes zoneinfo base directory.`,
    };
  }

  let bytes: Uint8Array;
  try {
    bytes = await readFile(targetPath);
  } catch {
    return {
      ok: false,
      code: "unknown_zone",
      message: `Could not read TZif file for zone "${trimmed}" under configured zoneinfo directory.`,
    };
  }

  const parsed = parseTzif(bytes);
  if (!parsed.ok) return parsed;

  const metadata: ZoneMetadata = {
    zoneId: trimmed,
    canonicalZoneId: trimmed,
    isAlias: false,
    historyMode: "custom",
    dataVersion: "system-zoneinfo-unknown",
    source: "system-zoneinfo-tzif",
    warnings: [
      "Loaded from local OS zoneinfo TZif file; exact IANA tzdb version depends on the host system.",
    ],
  };

  return {
    ok: true,
    zone: createZoneLookupFromParsed(parsed.zone, metadata),
  };
}
