import { civilFromDays, formatUtcIsoFromEpochSeconds } from "./civil.js";
import {
  evaluatePosixTransitionsForYear,
  isPermanentDstPosixRule,
  parsePosixTz,
  type ParsedPosixTz,
} from "./posix-tz.js";
import type {
  CompactZoneEntry,
  LocalTimeType,
  ParsedTzifZone,
  TransitionRecord,
  ZoneLookup,
  ZoneMetadata,
  ZoneSegment,
} from "./types.js";

const NEG_INF_SEC = -62167219200; // ~0000-01-01
const POS_INF_SEC = 253402300800; // ~10000-01-01

interface ExpandedTransition {
  readonly utcEpochSeconds: number;
  readonly offsetSeconds: number;
  readonly isDst: boolean;
  readonly abbreviation: string;
}

export function decodeCompactZoneEntry(entry: CompactZoneEntry): ParsedTzifZone {
  const transitions: number[] = [];
  let acc = 0;
  for (let i = 0; i < entry.t.length; i += 1) {
    acc += entry.t[i]!;
    transitions.push(acc);
  }
  const types: LocalTimeType[] = entry.y.map(([offsetSeconds, isDst, abbreviation]) => ({
    offsetSeconds,
    isDst: isDst === 1,
    abbreviation,
  }));
  return {
    version: "2",
    transitions,
    typeIndices: [...entry.i],
    types,
    posixFooter: entry.f,
  };
}

function makeTransitionRecord(
  utcEpochSeconds: number,
  before: LocalTimeType,
  after: LocalTimeType,
): TransitionRecord {
  return {
    utcEpochSeconds,
    utcIso: formatUtcIsoFromEpochSeconds(utcEpochSeconds),
    beforeOffsetSeconds: before.offsetSeconds,
    afterOffsetSeconds: after.offsetSeconds,
    deltaSeconds: after.offsetSeconds - before.offsetSeconds,
    beforeIsDst: before.isDst,
    afterIsDst: after.isDst,
    beforeAbbreviation: before.abbreviation,
    afterAbbreviation: after.abbreviation,
  };
}

function yearFromEpochSeconds(epochSeconds: number): number {
  const days = Math.floor(epochSeconds / 86400);
  return civilFromDays(days).year;
}

export function createZoneLookupFromParsed(
  parsed: ParsedTzifZone,
  metadata: ZoneMetadata,
): ZoneLookup {
  const posix: ParsedPosixTz | null = parsed.posixFooter ? parsePosixTz(parsed.posixFooter) : null;
  const baseTransitions = parsed.transitions;
  const baseTypeIndices = parsed.typeIndices;
  const types = parsed.types;

  // Per RFC 8536 Section 3.3.1, when a TZif v2+ file has zero explicit transitions and a
  // non-empty POSIX TZ footer, the footer governs all timestamps (including permanent DST).
  const footerFallbackType: LocalTimeType | null = posix
    ? isPermanentDstPosixRule(posix) && posix.dstAbbr && posix.dstOffsetSeconds !== null
      ? { offsetSeconds: posix.dstOffsetSeconds, isDst: true, abbreviation: posix.dstAbbr }
      : { offsetSeconds: posix.stdOffsetSeconds, isDst: false, abbreviation: posix.stdAbbr }
    : null;

  const initialType: LocalTimeType =
    baseTransitions.length === 0 && footerFallbackType !== null
      ? footerFallbackType
      : (types[0] ??
        footerFallbackType ?? {
          offsetSeconds: 0,
          isDst: false,
          abbreviation: "UTC",
        });

  const lastExplicitEpoch =
    baseTransitions.length > 0 ? baseTransitions[baseTransitions.length - 1]! : null;
  const lastExplicitType: LocalTimeType =
    baseTransitions.length > 0
      ? (types[baseTypeIndices[baseTypeIndices.length - 1]!] ?? initialType)
      : initialType;

  // Build full transitions list covering [startSec, endSec] by combining explicit transitions
  // and any dynamically evaluated POSIX footer transitions beyond lastExplicitEpoch.
  function collectTransitionsUpTo(maxYear: number): readonly ExpandedTransition[] {
    const out: ExpandedTransition[] = [];
    for (let i = 0; i < baseTransitions.length; i += 1) {
      const ty = types[baseTypeIndices[i]!] ?? initialType;
      out.push({
        utcEpochSeconds: baseTransitions[i]!,
        offsetSeconds: ty.offsetSeconds,
        isDst: ty.isDst,
        abbreviation: ty.abbreviation,
      });
    }
    if (!posix || !posix.dstStart || !posix.dstEnd || !posix.dstAbbr || posix.dstOffsetSeconds === null) {
      return out;
    }

    const startYear =
      lastExplicitEpoch !== null ? yearFromEpochSeconds(lastExplicitEpoch) : Math.min(1970, maxYear - 1);
    const clampedMaxYear = Math.min(Math.max(maxYear + 1, startYear), 9999);
    let prevType: LocalTimeType = lastExplicitType;

    for (let y = startYear; y <= clampedMaxYear; y += 1) {
      const yearTx = evaluatePosixTransitionsForYear(posix, y);
      for (const tx of yearTx) {
        if (lastExplicitEpoch !== null && tx.utcEpochSeconds <= lastExplicitEpoch) {
          continue;
        }
        // Skip redundant no-op transitions (e.g. already in that exact state after last explicit transition)
        if (
          tx.offsetSeconds === prevType.offsetSeconds &&
          tx.isDst === prevType.isDst &&
          tx.abbreviation === prevType.abbreviation
        ) {
          continue;
        }
        out.push(tx);
        prevType = {
          offsetSeconds: tx.offsetSeconds,
          isDst: tx.isDst,
          abbreviation: tx.abbreviation,
        };
      }
    }
    return out;
  }

  function buildSegmentsCovering(startEpochSeconds: number, endEpochSeconds: number): readonly ZoneSegment[] {
    const endYear = Math.min(9999, Math.max(yearFromEpochSeconds(endEpochSeconds) + 2, 1975));
    const txs = collectTransitionsUpTo(endYear);

    // If no transitions at all, single infinite segment (respecting RFC 8536 3.3.1 footerFallbackType)
    if (txs.length === 0) {
      return [
        {
          startEpochSeconds: NEG_INF_SEC,
          endEpochSeconds: POS_INF_SEC,
          offsetSeconds: initialType.offsetSeconds,
          isDst: initialType.isDst,
          abbreviation: initialType.abbreviation,
        },
      ];
    }

    const segments: ZoneSegment[] = [];
    // First segment: (-inf, txs[0])
    const firstTx = txs[0]!;
    if (firstTx.utcEpochSeconds > startEpochSeconds) {
      segments.push({
        startEpochSeconds: NEG_INF_SEC,
        endEpochSeconds: firstTx.utcEpochSeconds,
        offsetSeconds: initialType.offsetSeconds,
        isDst: initialType.isDst,
        abbreviation: initialType.abbreviation,
      });
    }

    for (let i = 0; i < txs.length; i += 1) {
      const cur = txs[i]!;
      const segStart = cur.utcEpochSeconds;
      const segEnd = i + 1 < txs.length ? txs[i + 1]!.utcEpochSeconds : POS_INF_SEC;
      if (segEnd <= startEpochSeconds) continue;
      if (segStart >= endEpochSeconds) break;
      segments.push({
        startEpochSeconds: segStart,
        endEpochSeconds: segEnd,
        offsetSeconds: cur.offsetSeconds,
        isDst: cur.isDst,
        abbreviation: cur.abbreviation,
      });
    }

    return segments;
  }

  function getOffsetAt(epochSeconds: number) {
    const queryYear = Math.min(9999, Math.max(yearFromEpochSeconds(epochSeconds) + 2, 1975));
    const txs = collectTransitionsUpTo(queryYear);
    if (txs.length === 0) {
      return {
        offsetSeconds: initialType.offsetSeconds,
        isDst: initialType.isDst,
        abbreviation: initialType.abbreviation,
        transitionBefore: null,
        transitionAfter: null,
      };
    }

    // Binary search for last transition <= epochSeconds
    let lo = 0;
    let hi = txs.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (txs[mid]!.utcEpochSeconds <= epochSeconds) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    if (idx === -1) {
      const next = txs[0]!;
      return {
        offsetSeconds: initialType.offsetSeconds,
        isDst: initialType.isDst,
        abbreviation: initialType.abbreviation,
        transitionBefore: null,
        transitionAfter: makeTransitionRecord(next.utcEpochSeconds, initialType, next),
      };
    }

    const cur = txs[idx]!;
    const prevType: LocalTimeType = idx === 0 ? initialType : txs[idx - 1]!;
    const transitionBefore = makeTransitionRecord(cur.utcEpochSeconds, prevType, cur);
    const nextTx = idx + 1 < txs.length ? txs[idx + 1]! : null;
    const transitionAfter = nextTx ? makeTransitionRecord(nextTx.utcEpochSeconds, cur, nextTx) : null;

    return {
      offsetSeconds: cur.offsetSeconds,
      isDst: cur.isDst,
      abbreviation: cur.abbreviation,
      transitionBefore,
      transitionAfter,
    };
  }

  function getTransitionsBetween(
    startEpochSeconds: number,
    endEpochSeconds: number,
  ): readonly TransitionRecord[] {
    if (endEpochSeconds <= startEpochSeconds) {
      return [];
    }
    const endYear = Math.min(9999, Math.max(yearFromEpochSeconds(endEpochSeconds) + 2, 1975));
    const txs = collectTransitionsUpTo(endYear);
    const out: TransitionRecord[] = [];
    for (let i = 0; i < txs.length; i += 1) {
      const cur = txs[i]!;
      if (cur.utcEpochSeconds < startEpochSeconds) continue;
      if (cur.utcEpochSeconds >= endEpochSeconds) break;
      const prevType: LocalTimeType = i === 0 ? initialType : txs[i - 1]!;
      out.push(makeTransitionRecord(cur.utcEpochSeconds, prevType, cur));
    }
    return out;
  }

  return {
    metadata,
    getSegmentsCovering: buildSegmentsCovering,
    getOffsetAt,
    getTransitionsBetween,
  };
}
