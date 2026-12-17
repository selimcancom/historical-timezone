import {
  daysFromCivil,
  formatUtcIsoFromEpochSeconds,
} from "./civil.js";
import { checkZoneIdentifierInput } from "./database.js";
import type {
  TimeZoneErrorResult,
  TimeZoneProvider,
  TransitionRecord,
  ZoneLookup,
  ZoneMetadata,
  ZoneSegment,
} from "./types.js";

interface IntlSample {
  readonly offsetSeconds: number;
  readonly abbreviation: string;
}

function getFormatter(zoneId: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: zoneId,
    era: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  });
}

function sampleIntlAtEpochSeconds(fmt: Intl.DateTimeFormat, epochSeconds: number): IntlSample {
  const parts = fmt.formatToParts(new Date(epochSeconds * 1000));
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  let abbreviation = "";
  let era = "AD";
  for (const p of parts) {
    switch (p.type) {
      case "year":
        year = Number(p.value);
        break;
      case "month":
        month = Number(p.value);
        break;
      case "day":
        day = Number(p.value);
        break;
      case "hour":
        hour = Number(p.value) % 24;
        break;
      case "minute":
        minute = Number(p.value);
        break;
      case "second":
        second = Number(p.value);
        break;
      case "timeZoneName":
        abbreviation = p.value;
        break;
      case "era":
        era = p.value;
        break;
      default:
        break;
    }
  }
  if (era === "BC" || era === "B") {
    year = 1 - year;
  }
  const localEpochSec = daysFromCivil(year, month, day) * 86400 + hour * 3600 + minute * 60 + second;
  return {
    offsetSeconds: localEpochSec - epochSeconds,
    abbreviation,
  };
}

function findTransitionExact(
  fmt: Intl.DateTimeFormat,
  leftSec: number,
  leftSample: IntlSample,
  rightSec: number,
): number {
  let lo = leftSec;
  let hi = rightSec;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    const s = sampleIntlAtEpochSeconds(fmt, mid);
    if (s.offsetSeconds === leftSample.offsetSeconds && s.abbreviation === leftSample.abbreviation) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return hi;
}

/**
 * Lightweight zero-data provider backed by the JavaScript runtime's built-in Intl.DateTimeFormat.
 * Does NOT claim a fixed IANA tzdb version (reports dataVersion: "runtime-unknown") and surfaces
 * explicit caveats about ICU/OS version differences, pre-1970 variations, and DST flag inference.
 */
export function createIntlTimeZoneProvider(): TimeZoneProvider {
  const formatterCache = new Map<string, Intl.DateTimeFormat>();

  function getOrCreateFormatter(zoneId: string): Intl.DateTimeFormat | null {
    const existing = formatterCache.get(zoneId);
    if (existing) return existing;
    try {
      const fmt = getFormatter(zoneId);
      formatterCache.set(zoneId, fmt);
      return fmt;
    } catch {
      return null;
    }
  }

  function listZones(): readonly string[] {
    const intlObj = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
    if (typeof intlObj.supportedValuesOf === "function") {
      try {
        return intlObj.supportedValuesOf("timeZone");
      } catch {
        return [];
      }
    }
    return [];
  }

  function getZone(zoneId: string): { readonly ok: true; readonly zone: ZoneLookup } | TimeZoneErrorResult {
    const inputErr = checkZoneIdentifierInput(zoneId);
    if (inputErr) return inputErr;
    const trimmed = zoneId.trim();
    const fmt = getOrCreateFormatter(trimmed);
    if (!fmt) {
      return {
        ok: false,
        code: "unknown_zone",
        message: `Timezone "${trimmed}" is not supported by this runtime's Intl.DateTimeFormat.`,
      };
    }
    const resolvedZone = fmt.resolvedOptions().timeZone;
    const metadata: ZoneMetadata = {
      zoneId: trimmed,
      canonicalZoneId: resolvedZone,
      isAlias: resolvedZone !== trimmed,
      historyMode: "runtime-intl",
      dataVersion: "runtime-unknown",
      source: "runtime-intl",
      warnings: [
        "Backed by host runtime Intl.DateTimeFormat (ICU/tzdata version is runtime-dependent and not fixed).",
        "Runtime Intl does not expose a native isDst flag; isDst is inferred by comparing adjacent offsets and may be inaccurate for permanent offset changes.",
      ],
    };

    // Scan transitions in [startSec, endSec] using 6-hour probing + exact 1-second binary search
    const PROBE_STEP = 6 * 3600;

    function scanTransitions(startSec: number, endSec: number): readonly TransitionRecord[] {
      const out: TransitionRecord[] = [];
      let prevT = startSec;
      let prevS = sampleIntlAtEpochSeconds(fmt!, prevT);
      for (let t = startSec + PROBE_STEP; t <= endSec + PROBE_STEP; t += PROBE_STEP) {
        const curT = Math.min(t, endSec);
        const curS = sampleIntlAtEpochSeconds(fmt!, curT);
        if (curS.offsetSeconds !== prevS.offsetSeconds || curS.abbreviation !== prevS.abbreviation) {
          const txSec = findTransitionExact(fmt!, prevT, prevS, curT);
          const beforeS = sampleIntlAtEpochSeconds(fmt!, txSec - 1);
          const afterS = sampleIntlAtEpochSeconds(fmt!, txSec);
          if (txSec >= startSec && txSec < endSec) {
            out.push({
              utcEpochSeconds: txSec,
              utcIso: formatUtcIsoFromEpochSeconds(txSec),
              beforeOffsetSeconds: beforeS.offsetSeconds,
              afterOffsetSeconds: afterS.offsetSeconds,
              deltaSeconds: afterS.offsetSeconds - beforeS.offsetSeconds,
              beforeIsDst: beforeS.offsetSeconds > afterS.offsetSeconds,
              afterIsDst: afterS.offsetSeconds > beforeS.offsetSeconds,
              beforeAbbreviation: beforeS.abbreviation,
              afterAbbreviation: afterS.abbreviation,
            });
          }
        }
        prevT = curT;
        prevS = curS;
        if (curT === endSec) break;
      }
      return out;
    }

    function inferIsDst(epochSeconds: number, offsetSeconds: number): boolean {
      // Compare with offsets 6 months before and after; positive summer shift indicates DST
      const halfYear = 182 * 86400;
      const beforeOff = sampleIntlAtEpochSeconds(fmt!, epochSeconds - halfYear).offsetSeconds;
      const afterOff = sampleIntlAtEpochSeconds(fmt!, epochSeconds + halfYear).offsetSeconds;
      const minOff = Math.min(beforeOff, afterOff, offsetSeconds);
      return offsetSeconds > minOff && offsetSeconds - minOff <= 7200;
    }

    const lookup: ZoneLookup = {
      metadata,
      getSegmentsCovering(startEpochSeconds: number, endEpochSeconds: number): readonly ZoneSegment[] {
        const txs = scanTransitions(startEpochSeconds, endEpochSeconds);
        const startSample = sampleIntlAtEpochSeconds(fmt, startEpochSeconds);
        if (txs.length === 0) {
          return [
            {
              startEpochSeconds,
              endEpochSeconds,
              offsetSeconds: startSample.offsetSeconds,
              isDst: inferIsDst(startEpochSeconds, startSample.offsetSeconds),
              abbreviation: startSample.abbreviation,
            },
          ];
        }
        const segs: ZoneSegment[] = [];
        let cursor = startEpochSeconds;
        let curOff = startSample.offsetSeconds;
        let curAbbr = startSample.abbreviation;
        for (const tx of txs) {
          if (tx.utcEpochSeconds > cursor) {
            segs.push({
              startEpochSeconds: cursor,
              endEpochSeconds: tx.utcEpochSeconds,
              offsetSeconds: curOff,
              isDst: inferIsDst(cursor, curOff),
              abbreviation: curAbbr,
            });
          }
          cursor = tx.utcEpochSeconds;
          curOff = tx.afterOffsetSeconds;
          curAbbr = tx.afterAbbreviation;
        }
        if (cursor < endEpochSeconds) {
          segs.push({
            startEpochSeconds: cursor,
            endEpochSeconds,
            offsetSeconds: curOff,
            isDst: inferIsDst(cursor, curOff),
            abbreviation: curAbbr,
          });
        }
        return segs;
      },
      getOffsetAt(epochSeconds: number) {
        const cur = sampleIntlAtEpochSeconds(fmt, epochSeconds);
        const yearSpan = 370 * 86400;
        const txs = scanTransitions(epochSeconds - yearSpan, epochSeconds + yearSpan);
        let transitionBefore: TransitionRecord | null = null;
        let transitionAfter: TransitionRecord | null = null;
        for (const tx of txs) {
          if (tx.utcEpochSeconds <= epochSeconds) {
            transitionBefore = tx;
          } else if (!transitionAfter) {
            transitionAfter = tx;
          }
        }
        return {
          offsetSeconds: cur.offsetSeconds,
          isDst: inferIsDst(epochSeconds, cur.offsetSeconds),
          abbreviation: cur.abbreviation,
          transitionBefore,
          transitionAfter,
        };
      },
      getTransitionsBetween(startEpochSeconds: number, endEpochSeconds: number): readonly TransitionRecord[] {
        if (endEpochSeconds <= startEpochSeconds) return [];
        return scanTransitions(startEpochSeconds, endEpochSeconds);
      },
    };

    return { ok: true, zone: lookup };
  }

  return {
    historyMode: "runtime-intl",
    dataVersion: "runtime-unknown",
    source: "runtime-intl",
    listZones,
    hasZone(zoneId: string): boolean {
      if (checkZoneIdentifierInput(zoneId) !== null) return false;
      return getOrCreateFormatter(zoneId.trim()) !== null;
    },
    getZone,
  };
}
