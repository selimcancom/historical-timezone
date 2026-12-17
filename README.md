# @selimcan/historical-timezone

Deterministic IANA historical timezone wall-clock resolver, RFC 8536 TZif binary parser, offset and transition engine, and civil-day interval calculator. Runs completely offline in Node.js, modern browsers, and Cloudflare Workers with zero runtime dependencies.

## Problem Solved

JavaScript's built-in `Date` and `Intl` APIs cannot cleanly answer the inverse question: given a local wall-clock reading in an IANA timezone (such as a shift start, scheduled appointment, or historical archival timestamp), which exact UTC instant or instants correspond to it? Spring-forward gaps get silently shifted, fall-back overlaps return only one guess, skipped dateline calendar days are mishandled, and pre-1970 offsets vary across OS ICU builds.

`@selimcan/historical-timezone` resolves local wall-clock readings deterministically into ordered UTC candidates (`unique`, `ambiguous`, or `nonexistent`), computes true UTC intervals and real durations for any civil date (including 0-hour skipped days, 23/23.5/24.5/25-hour DST days, sub-minute historical shifts, and split multi-interval days), and keeps standard IANA history separate from pre-1970 regional `backzone` records.

## Install

```sh
npm install @selimcan/historical-timezone
```

## Quick Start (Offline, Zero Account or Network Required)

```ts
import { resolveLocal, civilDateIntervals } from "@selimcan/historical-timezone";
import { standardTimeZoneProvider } from "@selimcan/historical-timezone/tzdata";

// 1. Ambiguous fall-back wall-clock time in New York
const overlap = resolveLocal(
  { year: 2024, month: 11, day: 3, hour: 1, minute: 30 },
  "America/New_York",
  { provider: standardTimeZoneProvider, disambiguation: "all" },
);

if (overlap.ok && overlap.status === "ambiguous") {
  console.log(overlap.candidates.map((c) => `${c.utcIso} (${c.abbreviation})`));
}

// 2. Skipped calendar day in Samoa (International Date Line jump)
const apia = civilDateIntervals(
  { year: 2011, month: 12, day: 30 },
  "Pacific/Apia",
  { provider: standardTimeZoneProvider },
);

if (apia.ok) {
  console.log({ exists: apia.exists, durationSeconds: apia.durationSeconds });
}
```

Verified output:

```text
[ '2024-11-03T05:30:00.000Z (EDT)', '2024-11-03T06:30:00.000Z (EST)' ]
{ exists: false, durationSeconds: 0 }
```

## Entry Points and Bundle Separation

Import only what you need so heavy transition data stays out of code paths that supply custom TZif files or use runtime `Intl`:

| Entry Point | Purpose | Node FS Required |
| :--- | :--- | :--- |
| `@selimcan/historical-timezone` | Core engine, RFC 8536 TZif parser, POSIX TZ evaluator, `createZoneDatabase`, `createTzifZoneProvider`, `createIntlTimeZoneProvider` | No |
| `@selimcan/historical-timezone/tzdata` | Bundled IANA `2026f` standard rules (344 canonical zones + 253 aliases) | No |
| `@selimcan/historical-timezone/tzdata-regional` | Bundled IANA `2026f` standard + `backzone` pre-1970 regional overrides (123 zones) | No |
| `@selimcan/historical-timezone/node` | `loadSystemZone(zoneId, { zoneinfoDir })` to read local TZif binaries | Yes (`node:fs/promises`) |

## Advanced Usage

### Standard vs Regional (`backzone`) Pre-1970 History

In standard IANA tzdb, zones that share post-1970 rules are merged before 1970. Load `@selimcan/historical-timezone/tzdata-regional` when you explicitly need IANA `backzone` pre-1970 representative-city histories (such as Amsterdam's 28-second shift from `+4772s` to `+4800s` on 1937-07-01 or Montreal's 1917 DST):

```ts
import { offsetAt } from "@selimcan/historical-timezone";
import { regionalTimeZoneProvider } from "@selimcan/historical-timezone/tzdata-regional";

const before = offsetAt("1937-06-30T22:40:27.000Z", "Europe/Amsterdam", {
  provider: regionalTimeZoneProvider,
});
const after = offsetAt("1937-06-30T22:40:28.000Z", "Europe/Amsterdam", {
  provider: regionalTimeZoneProvider,
});
// before.offsetSeconds === 4772 (+01:19:32 NST)
// after.offsetSeconds  === 4800 (+01:20:00 +0120)
```

Note: Per IANA `theory.html#scope`, `backzone` records describe representative cities and are not authoritative historical borders for an entire country or region. This library never infers historical timezone borders from latitude/longitude coordinates.

### Lightweight Runtime `Intl` Adapter

If you want zero bundled timezone data and can tolerate host ICU version variance:

```ts
import { createIntlTimeZoneProvider, resolveLocal } from "@selimcan/historical-timezone";

const provider = createIntlTimeZoneProvider();
const result = resolveLocal(
  { year: 2024, month: 3, day: 10, hour: 2, minute: 30 },
  "America/New_York",
  { provider },
);
// result.ok === true, result.status === "nonexistent"
// result.metadata.dataVersion === "runtime-unknown"
```

When using `createIntlTimeZoneProvider`, `dataVersion` is reported honestly as `"runtime-unknown"`, and `warnings` document that host ICU versions differ and `isDst` is inferred from neighboring offsets.

### Nonexistent Local Times and Policy Handling

`resolveLocal` never silently advances nonexistent wall-clock times. Choose one of four explicit disambiguation policies:

- `"all"` (default): returns all ordered UTC candidates (`selected: null` when ambiguous or nonexistent).
- `"earlier"`: selects the earliest UTC candidate on overlaps; still returns `status: "nonexistent"` with `candidates: []` on gaps.
- `"later"`: selects the latest UTC candidate on overlaps; still returns `status: "nonexistent"` with `candidates: []` on gaps.
- `"reject"`: returns `{ ok: false, code: "ambiguous_local_time", candidates, overlap }` or `{ ok: false, code: "nonexistent_local_time", gap }`.

## API Reference

- `resolveLocal(localDateTime, zoneId, { provider, disambiguation? })` -> `ResolveLocalResult`
- `toLocal(utcInstant, zoneId, { provider })` -> `ToLocalResult`
- `offsetAt(utcInstant, zoneId, { provider })` -> `OffsetAtResult`
- `transitionsBetween(zoneId, startUtc, endUtc, { provider })` -> `TransitionsBetweenResult`
- `civilDateIntervals(civilDate, zoneId, { provider })` -> `CivilDateIntervalsResult`
- `civilDayDurationSeconds(civilDate, zoneId, { provider })` -> duration in real seconds (`0` for skipped days)
- `nextLocalDay(civilDate, zoneId, { provider })` -> `NextLocalDayResult` (skips absent dates automatically)
- `parseTzif(bytes)` -> parses RFC 8536 TZif v1/v2/v3/v4 binary files
- `createZoneDatabase(standardBundle, { regionalOverrides? })` -> `TimeZoneProvider`
- `createTzifZoneProvider(zoneMap)` -> `TimeZoneProvider`
- `createIntlTimeZoneProvider()` -> `TimeZoneProvider`

### Units and Conventions

- UTC instants use ISO-8601 UTC strings ending in `Z` (`YYYY-MM-DDTHH:mm:ss.sssZ`), finite epoch milliseconds, or `{ epochSeconds, millisecond }`.
- Intervals are half-open `[start, end)`.
- Offsets and durations are exact seconds (`offsetSeconds`, `durationSeconds`, `skippedSeconds`, `repeatedSeconds`).
- Standalone abbreviations (`EST`, `CST`, `IST`, `TRT`, `PST`, `CET`, etc.) are rejected with `code: "ambiguous_abbreviation"` because they do not uniquely identify an IANA region.

### Error Codes and Recovery

| Code | Cause | Recommended Recovery |
| :--- | :--- | :--- |
| `invalid_input` | Invalid calendar date (e.g. Feb 29 on non-leap year), out-of-range hour/minute/second, non-UTC string, or inverted interval | Validate calendar fields or format UTC input with trailing `Z` |
| `ambiguous_abbreviation` | Bare clock abbreviation passed instead of an IANA zone ID | Pass a full `Area/Location` zone such as `America/New_York` |
| `unknown_zone` | Zone ID not present in the selected provider | Check `provider.hasZone(id)` or `provider.listZones()` |
| `ambiguous_local_time` | Returned when `disambiguation: "reject"` hits a fall-back overlap | Inspect `result.candidates` and ask the user or re-run with `"earlier"` / `"later"` |
| `nonexistent_local_time` | Returned when `disambiguation: "reject"` hits a spring-forward gap | Inspect `result.gap` and prompt for a valid local time |
| `corrupt_tzif` | Malformed or truncated TZif binary passed to `parseTzif` | Supply a valid RFC 8536 TZif file |

## Data Coverage, Accuracy, and Runtime Matrix

- **Bundled Data:** IANA Time Zone Database `2026f` (released October 2026), compiled with official `zic -b slim` from `tzcode2026f`.
- **Coverage:** Exact transition history for all 586 addressable standard IANA zones (11 legacy standalone abbreviation aliases such as `EST` and `CET` are intentionally rejected as ambiguous) plus 123 `backzone` pre-1970 regional overrides through all historical explicit transitions and indefinitely into future years via RFC 8536 POSIX TZ footers.
- **Accuracy:** Exact second-level match to compiled IANA `2026f` TZif records, verified across spring-forward gaps, fall-back overlaps, 30-minute DST (`Australia/Lord_Howe`), 15-minute offset (`Asia/Kathmandu`), dateline skipped day (`Pacific/Apia 2011-12-30`), historical sub-minute shifts (`Europe/Amsterdam 1937-07-01`), and 500 randomized round-trip invariants (0 ms max residual).
- **Runtime Matrix:**
  - Node.js `>= 20.0.0` (verified directly on Node `26.13.1`, including under `TZ=UTC`, `TZ=America/New_York`, and `TZ=Pacific/Kiritimati`)
  - Modern browsers (Chromium verified completely offline with zero Node imports)
  - Cloudflare Workers (verified in local Workers runtime)

## Updating Timezone Data

To use a newer IANA release immediately without waiting for a package update, compile the release with IANA's `zic` (`https://data.iana.org/time-zones/`) and pass the resulting TZif binaries into `createTzifZoneProvider(...)` or `loadSystemZone(...)` from `@selimcan/historical-timezone/node`.

## License

MIT License. Copyright (c) 2026 Selimcan Yazilim Sanayi ve Ticaret Ltd. Sti.
Bundled IANA Time Zone Database `2026f` transition tables are in the Public Domain; see `THIRD_PARTY_NOTICES.md` and `CHANGELOG.md`.

## Related Packages

Part of the clean-room astronomy and timekeeping TypeScript library suite by Selimcan Yazilim:

| Package | Scope |
| --- | --- |
| [`@selimcan/astronomy-calendar`](https://github.com/selimcancom/astronomy-calendar) | Astronomical calendar conversions, two-part Julian Dates, explicit historical cutover policies, and UTC/TAI/TT/UT1/TDB time scale transforms. |
| [`@selimcan/sky-geometry`](https://github.com/selimcancom/sky-geometry) | Pure TypeScript astronomical coordinate transforms, atmospheric refraction models, and sky map projections. |
| [`@selimcan/spk-reader`](https://github.com/selimcancom/spk-reader) | Zero-dependency random-access reader for NAIF DAF/SPK Type 2 and Type 3 Chebyshev ephemeris kernels. |
| [`@selimcan/celestial-mechanics`](https://github.com/selimcancom/celestial-mechanics) | Ephemeris evaluation, IAU 2006/2000B reference frame reduction, astrometric/apparent observation, and passage search. |
| [`@selimcan/solar-ephemeris`](https://github.com/selimcancom/solar-ephemeris) | Offline solar position, sunrise/sunset, twilight, solar noon/nadir, and golden/blue hour light windows. |
| [`@selimcan/lunar-ephemeris`](https://github.com/selimcancom/lunar-ephemeris) | Offline lunar ephemeris (ELP-2000/82), WGS-84 topocentric parallax, phase root-finding, moonrise/moonset/transit events, and moonless windows. |
| [`@selimcan/eclipse-geometry`](https://github.com/selimcancom/eclipse-geometry) | Offline solar and lunar eclipse search, local Besselian contact calculations, visibility intervals, central path generation, and antimeridian-safe GeoJSON export. |

## Security and Contributing

- Security policy and vulnerability reporting: [SECURITY.md](https://github.com/selimcancom/historical-timezone/blob/main/SECURITY.md)
- Contribution guidelines: [CONTRIBUTING.md](https://github.com/selimcancom/historical-timezone/blob/main/CONTRIBUTING.md)
- Code of conduct: [CODE_OF_CONDUCT.md](https://github.com/selimcancom/historical-timezone/blob/main/CODE_OF_CONDUCT.md)
