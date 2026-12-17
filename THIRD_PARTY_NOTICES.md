# Third-Party Data Notices

The TypeScript source code of `@selimcan/historical-timezone` is licensed under the MIT License (see `LICENSE`).

The optional compiled timezone rule bundles exported from `@selimcan/historical-timezone/tzdata` and `@selimcan/historical-timezone/tzdata-regional` are derived from the official IANA Time Zone Database (`tzdb`).

## IANA Time Zone Database (2026f)

- Rights holder / maintainer: IANA Time Zone Database contributors (Paul Eggert, TZ Coordinator)
- Primary sources:
  - `https://data.iana.org/time-zones/releases/tzdata2026f.tar.gz`
  - `https://data.iana.org/time-zones/releases/tzcode2026f.tar.gz`
- Version: `2026f` (released October 2026)
- Download date: `2026-12-17`
- Verified SHA-256 checksums:
  - `tzdata2026f.tar.gz`: `01b4a91cec5167ed48c11e8ab78f2048cead78ce94b0cafcad0ae8c5a3044d3d`
  - `tzcode2026f.tar.gz`: `5a18da01393679ef2559214dc687563f7f3d05691f6f58b7fbc0166f3e796cd6`
- License: Public Domain (per the `LICENSE` file in `tzdata2026f.tar.gz`: "Unless specified below, all files in the tz code and data (including this LICENSE file) are in the public domain." Only the C files `date.c`, `newstrftime.3`, and `strftime.c` carry a BSD 3-clause notice, and none of those files are included or redistributed here.)
- Modifications: Compiled with the official `zic -b slim` compiler from `tzcode2026f.tar.gz` into standard (`africa`, `antarctica`, `asia`, `australasia`, `europe`, `northamerica`, `southamerica`, `etcetera`, `backward`) and regional (`backzone` overrides) transition tables, then delta-encoded into compact JSON structures.
- Historical coverage note: Per IANA `theory.html#scope` (`https://data.iana.org/time-zones/theory.html`), pre-1970 records (especially in `backzone`) are based on representative cities and are not authoritative historical border definitions for entire regions.
