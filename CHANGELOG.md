# Changelog

## 1.0.0 - 2026-12-17

- Initial public release of `@selimcan/historical-timezone`.
- Added deterministic local wall-clock resolution (`resolveLocal`) with `all`, `earlier`, `later`, and `reject` disambiguation policies and non-shifting gap handling.
- Added `toLocal`, `offsetAt`, `transitionsBetween`, `civilDateIntervals`, `civilDayDurationSeconds`, and `nextLocalDay`.
- Added pure RFC 8536 TZif binary parser (`parseTzif`), POSIX TZ footer evaluator (`parsePosixTz`), custom database builder (`createZoneDatabase`), and runtime `Intl` adapter (`createIntlTimeZoneProvider`).
- Added optional `./tzdata` (IANA `2026f` standard, Public Domain), `./tzdata-regional` (IANA `2026f` backzone, Public Domain), and `./node` (`loadSystemZone`) subpaths.
