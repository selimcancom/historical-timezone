export type HistoryMode = "standard" | "regional" | "custom" | "runtime-intl";

export type DisambiguationPolicy = "all" | "earlier" | "later" | "reject";

export type TimeZoneErrorCode =
  | "invalid_input"
  | "unknown_zone"
  | "ambiguous_abbreviation"
  | "ambiguous_local_time"
  | "nonexistent_local_time"
  | "corrupt_tzif"
  | "unsupported_range";

export interface CivilDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

export interface LocalDateTime extends CivilDate {
  readonly hour: number;
  readonly minute: number;
  readonly second?: number;
  readonly millisecond?: number;
}

export interface NormalizedLocalDateTime extends CivilDate {
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly millisecond: number;
}

export type UtcInstantInput =
  | string
  | number
  | {
      readonly epochSeconds: number;
      readonly millisecond?: number;
    };

export interface TransitionRecord {
  readonly utcEpochSeconds: number;
  readonly utcIso: string;
  readonly beforeOffsetSeconds: number;
  readonly afterOffsetSeconds: number;
  readonly deltaSeconds: number;
  readonly beforeIsDst: boolean;
  readonly afterIsDst: boolean;
  readonly beforeAbbreviation: string;
  readonly afterAbbreviation: string;
}

export interface ZoneMetadata {
  readonly zoneId: string;
  readonly canonicalZoneId: string;
  readonly isAlias: boolean;
  readonly historyMode: HistoryMode;
  readonly dataVersion: string;
  readonly source: string;
  readonly warnings: readonly string[];
}

export interface ResolvedInstant {
  readonly utcIso: string;
  readonly utcEpochMs: number;
  readonly utcEpochSeconds: number;
  readonly offsetSeconds: number;
  readonly isDst: boolean;
  readonly abbreviation: string;
  readonly transitionBefore: TransitionRecord | null;
  readonly transitionAfter: TransitionRecord | null;
}

export interface GapInfo {
  readonly transitionUtcIso: string;
  readonly transitionUtcEpochSeconds: number;
  readonly beforeOffsetSeconds: number;
  readonly afterOffsetSeconds: number;
  readonly skippedSeconds: number;
  readonly beforeAbbreviation: string;
  readonly afterAbbreviation: string;
}

export interface OverlapInfo {
  readonly transitionUtcIso: string;
  readonly transitionUtcEpochSeconds: number;
  readonly earlierOffsetSeconds: number;
  readonly laterOffsetSeconds: number;
  readonly repeatedSeconds: number;
  readonly earlierAbbreviation: string;
  readonly laterAbbreviation: string;
}

export interface TimeZoneErrorResult {
  readonly ok: false;
  readonly code: TimeZoneErrorCode;
  readonly message: string;
  readonly candidates?: readonly ResolvedInstant[];
  readonly gap?: GapInfo | null;
  readonly overlap?: OverlapInfo | null;
  readonly metadata?: ZoneMetadata;
}

export type ResolveLocalResult =
  | {
      readonly ok: true;
      readonly status: "unique";
      readonly local: NormalizedLocalDateTime;
      readonly candidates: readonly [ResolvedInstant];
      readonly selected: ResolvedInstant;
      readonly gap: null;
      readonly overlap: null;
      readonly metadata: ZoneMetadata;
    }
  | {
      readonly ok: true;
      readonly status: "ambiguous";
      readonly local: NormalizedLocalDateTime;
      readonly candidates: readonly ResolvedInstant[];
      readonly selected: ResolvedInstant | null;
      readonly gap: null;
      readonly overlap: OverlapInfo | null;
      readonly metadata: ZoneMetadata;
    }
  | {
      readonly ok: true;
      readonly status: "nonexistent";
      readonly local: NormalizedLocalDateTime;
      readonly candidates: readonly [];
      readonly selected: null;
      readonly gap: GapInfo | null;
      readonly overlap: null;
      readonly metadata: ZoneMetadata;
    }
  | TimeZoneErrorResult;

export type ToLocalResult =
  | {
      readonly ok: true;
      readonly utcIso: string;
      readonly utcEpochMs: number;
      readonly local: NormalizedLocalDateTime;
      readonly localIso: string;
      readonly offsetSeconds: number;
      readonly isDst: boolean;
      readonly abbreviation: string;
      readonly metadata: ZoneMetadata;
    }
  | TimeZoneErrorResult;

export type OffsetAtResult =
  | {
      readonly ok: true;
      readonly utcIso: string;
      readonly utcEpochMs: number;
      readonly offsetSeconds: number;
      readonly isDst: boolean;
      readonly abbreviation: string;
      readonly transitionBefore: TransitionRecord | null;
      readonly transitionAfter: TransitionRecord | null;
      readonly metadata: ZoneMetadata;
    }
  | TimeZoneErrorResult;

export type TransitionsBetweenResult =
  | {
      readonly ok: true;
      readonly startUtcIso: string;
      readonly endUtcIso: string;
      readonly transitions: readonly TransitionRecord[];
      readonly metadata: ZoneMetadata;
    }
  | TimeZoneErrorResult;

export interface CivilIntervalSegment {
  readonly startUtcIso: string;
  readonly endUtcIso: string;
  readonly startUtcEpochMs: number;
  readonly endUtcEpochMs: number;
  readonly durationSeconds: number;
  readonly offsetSeconds: number;
  readonly isDst: boolean;
  readonly abbreviation: string;
}

export interface CivilDateInterval {
  readonly startUtcIso: string;
  readonly endUtcIso: string;
  readonly startUtcEpochMs: number;
  readonly endUtcEpochMs: number;
  readonly durationSeconds: number;
  readonly segments: readonly CivilIntervalSegment[];
}

export type CivilDateIntervalsResult =
  | {
      readonly ok: true;
      readonly date: CivilDate;
      readonly exists: boolean;
      readonly intervals: readonly CivilDateInterval[];
      readonly durationSeconds: number;
      readonly metadata: ZoneMetadata;
    }
  | TimeZoneErrorResult;

export type NextLocalDayResult =
  | {
      readonly ok: true;
      readonly fromDate: CivilDate;
      readonly nextDate: CivilDate;
      readonly skippedDates: readonly CivilDate[];
      readonly firstInterval: CivilDateInterval;
      readonly durationSeconds: number;
      readonly metadata: ZoneMetadata;
    }
  | TimeZoneErrorResult;

export interface CompactZoneEntry {
  /** Delta-encoded transition epoch seconds */
  readonly t: readonly number[];
  /** Type index per transition */
  readonly i: readonly number[];
  /** Local time types: [offsetSeconds, isDst (0|1), abbreviation] */
  readonly y: readonly (readonly [number, number, string])[];
  /** POSIX TZ rule footer for instants after the last explicit transition */
  readonly f: string;
}

export interface CompactTzBundle {
  readonly v: string;
  readonly z: Readonly<Record<string, CompactZoneEntry>>;
  readonly a: Readonly<Record<string, string>>;
}

export interface LocalTimeType {
  readonly offsetSeconds: number;
  readonly isDst: boolean;
  readonly abbreviation: string;
}

export interface ZoneSegment {
  readonly startEpochSeconds: number;
  readonly endEpochSeconds: number;
  readonly offsetSeconds: number;
  readonly isDst: boolean;
  readonly abbreviation: string;
}

export interface ParsedTzifZone {
  readonly version: string;
  readonly transitions: readonly number[];
  readonly typeIndices: readonly number[];
  readonly types: readonly LocalTimeType[];
  readonly posixFooter: string;
}

export interface ZoneLookup {
  readonly metadata: ZoneMetadata;
  getSegmentsCovering(startEpochSeconds: number, endEpochSeconds: number): readonly ZoneSegment[];
  getOffsetAt(epochSeconds: number): {
    readonly offsetSeconds: number;
    readonly isDst: boolean;
    readonly abbreviation: string;
    readonly transitionBefore: TransitionRecord | null;
    readonly transitionAfter: TransitionRecord | null;
  };
  getTransitionsBetween(startEpochSeconds: number, endEpochSeconds: number): readonly TransitionRecord[];
}

export interface TimeZoneProvider {
  readonly historyMode: HistoryMode;
  readonly dataVersion: string;
  readonly source: string;
  listZones(): readonly string[];
  hasZone(zoneId: string): boolean;
  getZone(zoneId: string): { readonly ok: true; readonly zone: ZoneLookup } | TimeZoneErrorResult;
}

export interface ResolveLocalOptions {
  readonly provider: TimeZoneProvider;
  readonly disambiguation?: DisambiguationPolicy;
}

export interface ProviderOptions {
  readonly provider: TimeZoneProvider;
}
