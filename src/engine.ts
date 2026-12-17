import {
  addDaysToCivilDate,
  daysFromCivil,
  epochMsToComponents,
  formatLocalIso,
  formatUtcIsoFromEpochMs,
  formatUtcIsoFromEpochSeconds,
  localDateTimeToNaiveEpochSeconds,
  parseUtcInstant,
  validateCivilDate,
  validateLocalDateTime,
} from "./civil.js";
import type {
  CivilDate,
  CivilDateInterval,
  CivilDateIntervalsResult,
  CivilIntervalSegment,
  DisambiguationPolicy,
  GapInfo,
  LocalDateTime,
  NextLocalDayResult,
  OffsetAtResult,
  OverlapInfo,
  ProviderOptions,
  ResolvedInstant,
  ResolveLocalOptions,
  ResolveLocalResult,
  TimeZoneErrorResult,
  ToLocalResult,
  TransitionsBetweenResult,
  UtcInstantInput,
  ZoneMetadata,
} from "./types.js";

const SEARCH_MARGIN_SECONDS = 2 * 86400; // Covers +/-18h offsets + 24h dateline skips
const SECONDS_PER_DAY = 86400;

/**
 * Resolves a local wall-clock date and time in an IANA timezone to all matching UTC instants.
 * Never shifts nonexistent wall-clock times forward automatically.
 */
export function resolveLocal(
  localDateTime: LocalDateTime,
  zoneId: string,
  options: ResolveLocalOptions,
): ResolveLocalResult {
  const validDt = validateLocalDateTime(localDateTime);
  if (!validDt.ok) {
    return { ok: false, code: "invalid_input", message: validDt.message };
  }

  const disambiguation: DisambiguationPolicy = options.disambiguation ?? "all";
  if (
    disambiguation !== "all" &&
    disambiguation !== "earlier" &&
    disambiguation !== "later" &&
    disambiguation !== "reject"
  ) {
    return {
      ok: false,
      code: "invalid_input",
      message: `Invalid disambiguation policy "${String(disambiguation)}". Expected "all", "earlier", "later", or "reject".`,
    };
  }

  const zoneRes = options.provider.getZone(zoneId);
  if (!zoneRes.ok) return zoneRes;
  const zone = zoneRes.zone;

  const local = validDt.value;
  const wallEpochSec = localDateTimeToNaiveEpochSeconds(local);
  const wallMs = wallEpochSec * 1000 + local.millisecond;

  const segments = zone.getSegmentsCovering(
    wallEpochSec - SEARCH_MARGIN_SECONDS,
    wallEpochSec + SEARCH_MARGIN_SECONDS,
  );

  const candidates: ResolvedInstant[] = [];

  for (const seg of segments) {
    const segStartMs = seg.startEpochSeconds * 1000;
    const segEndMs = seg.endEpochSeconds * 1000;
    const candUtcMs = wallMs - seg.offsetSeconds * 1000;
    if (candUtcMs >= segStartMs && candUtcMs < segEndMs) {
      const candEpochSec = Math.floor(candUtcMs / 1000);
      const offsetInfo = zone.getOffsetAt(candEpochSec);
      candidates.push({
        utcIso: formatUtcIsoFromEpochMs(candUtcMs),
        utcEpochMs: candUtcMs,
        utcEpochSeconds: candUtcMs / 1000,
        offsetSeconds: seg.offsetSeconds,
        isDst: seg.isDst,
        abbreviation: seg.abbreviation,
        transitionBefore: offsetInfo.transitionBefore,
        transitionAfter: offsetInfo.transitionAfter,
      });
    }
  }

  candidates.sort((a, b) => a.utcEpochMs - b.utcEpochMs);

  if (candidates.length === 1) {
    const only = candidates[0]!;
    return {
      ok: true,
      status: "unique",
      local,
      candidates: [only],
      selected: only,
      gap: null,
      overlap: null,
      metadata: zone.metadata,
    };
  }

  if (candidates.length >= 2) {
    const earlier = candidates[0]!;
    const later = candidates[candidates.length - 1]!;
    const transition = later.transitionBefore;
    const overlap: OverlapInfo | null = transition
      ? {
          transitionUtcIso: transition.utcIso,
          transitionUtcEpochSeconds: transition.utcEpochSeconds,
          earlierOffsetSeconds: earlier.offsetSeconds,
          laterOffsetSeconds: later.offsetSeconds,
          repeatedSeconds: earlier.offsetSeconds - later.offsetSeconds,
          earlierAbbreviation: earlier.abbreviation,
          laterAbbreviation: later.abbreviation,
        }
      : null;

    if (disambiguation === "reject") {
      return {
        ok: false,
        code: "ambiguous_local_time",
        message: `Local wall-clock time ${formatLocalIso(local)} in "${zone.metadata.zoneId}" is ambiguous (${candidates.length} UTC candidates).`,
        candidates,
        overlap,
        metadata: zone.metadata,
      };
    }

    const selected =
      disambiguation === "earlier" ? earlier : disambiguation === "later" ? later : null;

    return {
      ok: true,
      status: "ambiguous",
      local,
      candidates,
      selected,
      gap: null,
      overlap,
      metadata: zone.metadata,
    };
  }

  // Nonexistent local time: locate the exact forward transition enclosing wallMs
  let gap: GapInfo | null = null;
  for (let i = 0; i + 1 < segments.length; i += 1) {
    const before = segments[i]!;
    const after = segments[i + 1]!;
    if (before.endEpochSeconds === after.startEpochSeconds && after.offsetSeconds > before.offsetSeconds) {
      const gapStartWallMs = (before.endEpochSeconds + before.offsetSeconds) * 1000;
      const gapEndWallMs = (after.startEpochSeconds + after.offsetSeconds) * 1000;
      if (wallMs >= gapStartWallMs && wallMs < gapEndWallMs) {
        gap = {
          transitionUtcIso: formatUtcIsoFromEpochSeconds(after.startEpochSeconds),
          transitionUtcEpochSeconds: after.startEpochSeconds,
          beforeOffsetSeconds: before.offsetSeconds,
          afterOffsetSeconds: after.offsetSeconds,
          skippedSeconds: after.offsetSeconds - before.offsetSeconds,
          beforeAbbreviation: before.abbreviation,
          afterAbbreviation: after.abbreviation,
        };
        break;
      }
    }
  }

  if (disambiguation === "reject") {
    return {
      ok: false,
      code: "nonexistent_local_time",
      message: `Local wall-clock time ${formatLocalIso(local)} does not exist in "${zone.metadata.zoneId}".`,
      candidates: [],
      gap,
      metadata: zone.metadata,
    };
  }

  return {
    ok: true,
    status: "nonexistent",
    local,
    candidates: [],
    selected: null,
    gap,
    overlap: null,
    metadata: zone.metadata,
  };
}

/**
 * Converts a UTC instant into local wall-clock components in an IANA timezone.
 */
export function toLocal(
  utcInstant: UtcInstantInput,
  zoneId: string,
  options: ProviderOptions,
): ToLocalResult {
  const parsed = parseUtcInstant(utcInstant);
  if (!parsed.ok) {
    return { ok: false, code: "invalid_input", message: parsed.message };
  }
  const zoneRes = options.provider.getZone(zoneId);
  if (!zoneRes.ok) return zoneRes;
  const zone = zoneRes.zone;

  const info = zone.getOffsetAt(parsed.epochSeconds);
  const localMs = parsed.epochMs + info.offsetSeconds * 1000;
  const local = epochMsToComponents(localMs);

  return {
    ok: true,
    utcIso: formatUtcIsoFromEpochMs(parsed.epochMs),
    utcEpochMs: parsed.epochMs,
    local,
    localIso: formatLocalIso(local),
    offsetSeconds: info.offsetSeconds,
    isDst: info.isDst,
    abbreviation: info.abbreviation,
    metadata: zone.metadata,
  };
}

/**
 * Returns the UTC offset, DST flag, abbreviation, and bounding transitions at a UTC instant.
 */
export function offsetAt(
  utcInstant: UtcInstantInput,
  zoneId: string,
  options: ProviderOptions,
): OffsetAtResult {
  const parsed = parseUtcInstant(utcInstant);
  if (!parsed.ok) {
    return { ok: false, code: "invalid_input", message: parsed.message };
  }
  const zoneRes = options.provider.getZone(zoneId);
  if (!zoneRes.ok) return zoneRes;
  const zone = zoneRes.zone;

  const info = zone.getOffsetAt(parsed.epochSeconds);
  return {
    ok: true,
    utcIso: formatUtcIsoFromEpochMs(parsed.epochMs),
    utcEpochMs: parsed.epochMs,
    offsetSeconds: info.offsetSeconds,
    isDst: info.isDst,
    abbreviation: info.abbreviation,
    transitionBefore: info.transitionBefore,
    transitionAfter: info.transitionAfter,
    metadata: zone.metadata,
  };
}

/**
 * Lists all offset/rule transitions in half-open UTC interval [startUtc, endUtc).
 */
export function transitionsBetween(
  zoneId: string,
  startUtc: UtcInstantInput,
  endUtc: UtcInstantInput,
  options: ProviderOptions,
): TransitionsBetweenResult {
  const start = parseUtcInstant(startUtc);
  if (!start.ok) {
    return { ok: false, code: "invalid_input", message: `Invalid startUtc: ${start.message}` };
  }
  const end = parseUtcInstant(endUtc);
  if (!end.ok) {
    return { ok: false, code: "invalid_input", message: `Invalid endUtc: ${end.message}` };
  }
  if (end.epochMs < start.epochMs) {
    return {
      ok: false,
      code: "invalid_input",
      message: "endUtc must be greater than or equal to startUtc.",
    };
  }
  const zoneRes = options.provider.getZone(zoneId);
  if (!zoneRes.ok) return zoneRes;
  const zone = zoneRes.zone;

  const startCeilSec = Math.ceil(start.epochMs / 1000);
  const endCeilSec = Math.ceil(end.epochMs / 1000);
  const transitions = zone.getTransitionsBetween(startCeilSec, endCeilSec);
  return {
    ok: true,
    startUtcIso: formatUtcIsoFromEpochMs(start.epochMs),
    endUtcIso: formatUtcIsoFromEpochMs(end.epochMs),
    transitions,
    metadata: zone.metadata,
  };
}

/**
 * Computes the exact UTC interval(s) [start, end) during which a local civil date occurs in zoneId.
 * Handles skipped entire days (0 intervals, duration 0s), short/long DST days (23h, 23.5h, 24.5h, 25h),
 * sub-minute historical shifts, and split multi-interval days caused by large negative jumps.
 */
export function civilDateIntervals(
  civilDate: CivilDate,
  zoneId: string,
  options: ProviderOptions,
): CivilDateIntervalsResult {
  const valid = validateCivilDate(civilDate);
  if (!valid.ok) {
    return { ok: false, code: "invalid_input", message: valid.message };
  }
  const zoneRes = options.provider.getZone(zoneId);
  if (!zoneRes.ok) return zoneRes;
  const zone = zoneRes.zone;

  const dayStartWallSec = daysFromCivil(valid.date.year, valid.date.month, valid.date.day) * SECONDS_PER_DAY;
  const dayEndWallSec = dayStartWallSec + SECONDS_PER_DAY;

  const rawSegments = zone.getSegmentsCovering(
    dayStartWallSec - SEARCH_MARGIN_SECONDS,
    dayEndWallSec + SEARCH_MARGIN_SECONDS,
  );

  const pieces: CivilIntervalSegment[] = [];
  for (const seg of rawSegments) {
    const loSec = Math.max(seg.startEpochSeconds, dayStartWallSec - seg.offsetSeconds);
    const hiSec = Math.min(seg.endEpochSeconds, dayEndWallSec - seg.offsetSeconds);
    if (loSec < hiSec) {
      const startMs = loSec * 1000;
      const endMs = hiSec * 1000;
      pieces.push({
        startUtcIso: formatUtcIsoFromEpochMs(startMs),
        endUtcIso: formatUtcIsoFromEpochMs(endMs),
        startUtcEpochMs: startMs,
        endUtcEpochMs: endMs,
        durationSeconds: hiSec - loSec,
        offsetSeconds: seg.offsetSeconds,
        isDst: seg.isDst,
        abbreviation: seg.abbreviation,
      });
    }
  }

  pieces.sort((a, b) => a.startUtcEpochMs - b.startUtcEpochMs);

  // Group contiguous pieces into disjoint UTC intervals
  const intervals: CivilDateInterval[] = [];
  for (const piece of pieces) {
    const last = intervals[intervals.length - 1];
    if (last && last.endUtcEpochMs === piece.startUtcEpochMs) {
      const mergedSegments = [...last.segments, piece];
      intervals[intervals.length - 1] = {
        startUtcIso: last.startUtcIso,
        endUtcIso: piece.endUtcIso,
        startUtcEpochMs: last.startUtcEpochMs,
        endUtcEpochMs: piece.endUtcEpochMs,
        durationSeconds: last.durationSeconds + piece.durationSeconds,
        segments: mergedSegments,
      };
    } else {
      intervals.push({
        startUtcIso: piece.startUtcIso,
        endUtcIso: piece.endUtcIso,
        startUtcEpochMs: piece.startUtcEpochMs,
        endUtcEpochMs: piece.endUtcEpochMs,
        durationSeconds: piece.durationSeconds,
        segments: [piece],
      });
    }
  }

  let totalDuration = 0;
  for (const iv of intervals) {
    totalDuration += iv.durationSeconds;
  }

  return {
    ok: true,
    date: valid.date,
    exists: intervals.length > 0,
    intervals,
    durationSeconds: totalDuration,
    metadata: zone.metadata,
  };
}

/**
 * Convenience wrapper returning the exact duration in seconds of a civil date in zoneId
 * (0 for completely skipped dates such as Pacific/Apia 2011-12-30).
 */
export function civilDayDurationSeconds(
  civilDate: CivilDate,
  zoneId: string,
  options: ProviderOptions,
):
  | {
      readonly ok: true;
      readonly durationSeconds: number;
      readonly exists: boolean;
      readonly metadata: ZoneMetadata;
    }
  | TimeZoneErrorResult {
  const res = civilDateIntervals(civilDate, zoneId, options);
  if (!res.ok) return res;
  return {
    ok: true,
    durationSeconds: res.durationSeconds,
    exists: res.exists,
    metadata: res.metadata,
  };
}

/**
 * Finds the next representable civil date after civilDate in zoneId, automatically skipping
 * any completely absent calendar days (such as Pacific/Apia 2011-12-30 after 2011-12-29).
 */
export function nextLocalDay(
  civilDate: CivilDate,
  zoneId: string,
  options: ProviderOptions,
): NextLocalDayResult {
  const valid = validateCivilDate(civilDate);
  if (!valid.ok) {
    return { ok: false, code: "invalid_input", message: valid.message };
  }
  const skippedDates: CivilDate[] = [];
  let candidate = addDaysToCivilDate(valid.date, 1);

  // Guard bound: no timezone jump skips more than 7 consecutive calendar days
  for (let step = 0; step < 8; step += 1) {
    const res = civilDateIntervals(candidate, zoneId, options);
    if (!res.ok) return res;
    if (res.exists && res.intervals.length > 0) {
      return {
        ok: true,
        fromDate: valid.date,
        nextDate: candidate,
        skippedDates,
        firstInterval: res.intervals[0]!,
        durationSeconds: res.durationSeconds,
        metadata: res.metadata,
      };
    }
    skippedDates.push(candidate);
    candidate = addDaysToCivilDate(candidate, 1);
  }

  return {
    ok: false,
    code: "unsupported_range",
    message: `Could not find a representable civil day within 8 days after ${valid.date.year}-${valid.date.month}-${valid.date.day} in "${zoneId}".`,
  };
}
