import { describe, expect, it } from "vitest";
import {
  addDaysToCivilDate,
  civilDateIntervals,
  civilDayDurationSeconds,
  civilFromDays,
  createIntlTimeZoneProvider,
  createTzifZoneProvider,
  createZoneDatabase,
  daysFromCivil,
  nextLocalDay,
  offsetAt,
  parsePosixTz,
  parseTzif,
  resolveLocal,
  toLocal,
  transitionsBetween,
} from "../src/index.js";
import { IANA_TZDATA_VERSION, standardTimeZoneProvider } from "../src/tzdata.js";
import {
  IANA_REGIONAL_TZDATA_VERSION,
  regionalTimeZoneProvider,
} from "../src/tzdata-regional.js";
import { loadSystemZone } from "../src/node.js";

describe("@selimcan/historical-timezone core resolution", () => {
  it("resolves America/New_York spring-forward gap (2024-03-10 02:30) as nonexistent without shifting forward", () => {
    const res = resolveLocal(
      { year: 2024, month: 3, day: 10, hour: 2, minute: 30 },
      "America/New_York",
      { provider: standardTimeZoneProvider },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.status).toBe("nonexistent");
    expect(res.candidates).toEqual([]);
    expect(res.selected).toBeNull();
    expect(res.gap).not.toBeNull();
    expect(res.gap?.transitionUtcIso).toBe("2024-03-10T07:00:00.000Z");
    expect(res.gap?.beforeOffsetSeconds).toBe(-18000);
    expect(res.gap?.afterOffsetSeconds).toBe(-14400);
    expect(res.gap?.skippedSeconds).toBe(3600);

    // Explicit reject policy distinguishes nonexistent from invalid input
    const rejected = resolveLocal(
      { year: 2024, month: 3, day: 10, hour: 2, minute: 30 },
      "America/New_York",
      { provider: standardTimeZoneProvider, disambiguation: "reject" },
    );
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.code).toBe("nonexistent_local_time");
      expect(rejected.gap?.skippedSeconds).toBe(3600);
    }
  });

  it("resolves America/New_York fall-back overlap (2024-11-03 01:30) to 05:30Z and 06:30Z with all policies", () => {
    const allRes = resolveLocal(
      { year: 2024, month: 11, day: 3, hour: 1, minute: 30 },
      "America/New_York",
      { provider: standardTimeZoneProvider, disambiguation: "all" },
    );
    expect(allRes.ok).toBe(true);
    if (!allRes.ok || allRes.status !== "ambiguous") throw new Error("Expected ambiguous");
    expect(allRes.candidates.map((c) => c.utcIso)).toEqual([
      "2024-11-03T05:30:00.000Z",
      "2024-11-03T06:30:00.000Z",
    ]);
    expect(allRes.candidates[0]?.offsetSeconds).toBe(-14400);
    expect(allRes.candidates[0]?.isDst).toBe(true);
    expect(allRes.candidates[0]?.abbreviation).toBe("EDT");
    expect(allRes.candidates[1]?.offsetSeconds).toBe(-18000);
    expect(allRes.candidates[1]?.isDst).toBe(false);
    expect(allRes.candidates[1]?.abbreviation).toBe("EST");
    expect(allRes.selected).toBeNull();
    expect(allRes.overlap?.repeatedSeconds).toBe(3600);

    const earlier = resolveLocal(
      { year: 2024, month: 11, day: 3, hour: 1, minute: 30 },
      "America/New_York",
      { provider: standardTimeZoneProvider, disambiguation: "earlier" },
    );
    expect(earlier.ok && earlier.status === "ambiguous" && earlier.selected?.utcIso).toBe(
      "2024-11-03T05:30:00.000Z",
    );

    const later = resolveLocal(
      { year: 2024, month: 11, day: 3, hour: 1, minute: 30 },
      "America/New_York",
      { provider: standardTimeZoneProvider, disambiguation: "later" },
    );
    expect(later.ok && later.status === "ambiguous" && later.selected?.utcIso).toBe(
      "2024-11-03T06:30:00.000Z",
    );

    const reject = resolveLocal(
      { year: 2024, month: 11, day: 3, hour: 1, minute: 30 },
      "America/New_York",
      { provider: standardTimeZoneProvider, disambiguation: "reject" },
    );
    expect(reject.ok).toBe(false);
    if (!reject.ok) {
      expect(reject.code).toBe("ambiguous_local_time");
      expect(reject.candidates?.length).toBe(2);
    }
  });

  it("handles Pacific/Apia 2011-12-30 skipped entire day and nextLocalDay across dateline jump", () => {
    const skipped = civilDateIntervals(
      { year: 2011, month: 12, day: 30 },
      "Pacific/Apia",
      { provider: standardTimeZoneProvider },
    );
    expect(skipped.ok).toBe(true);
    if (!skipped.ok) return;
    expect(skipped.exists).toBe(false);
    expect(skipped.intervals).toEqual([]);
    expect(skipped.durationSeconds).toBe(0);

    const dur = civilDayDurationSeconds(
      { year: 2011, month: 12, day: 30 },
      "Pacific/Apia",
      { provider: standardTimeZoneProvider },
    );
    expect(dur.ok && dur.durationSeconds).toBe(0);

    const next = nextLocalDay(
      { year: 2011, month: 12, day: 29 },
      "Pacific/Apia",
      { provider: standardTimeZoneProvider },
    );
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    expect(next.nextDate).toEqual({ year: 2011, month: 12, day: 31 });
    expect(next.skippedDates).toEqual([{ year: 2011, month: 12, day: 30 }]);
    expect(next.firstInterval.startUtcIso).toBe("2011-12-30T10:00:00.000Z");

    const res = resolveLocal(
      { year: 2011, month: 12, day: 30, hour: 12, minute: 0 },
      "Pacific/Apia",
      { provider: standardTimeZoneProvider },
    );
    expect(res.ok && res.status === "nonexistent" && res.gap?.skippedSeconds).toBe(86400);
  });

  it("handles Australia/Lord_Howe half-hour DST transitions and Asia/Kathmandu quarter-hour offset", () => {
    // Lord Howe springs forward +30m on first Sunday of October (2024-10-06)
    const lhSpring = civilDateIntervals(
      { year: 2024, month: 10, day: 6 },
      "Australia/Lord_Howe",
      { provider: standardTimeZoneProvider },
    );
    expect(lhSpring.ok && lhSpring.durationSeconds).toBe(84600); // 23.5h

    // Lord Howe falls back -30m on first Sunday of April (2024-04-07)
    const lhFall = civilDateIntervals(
      { year: 2024, month: 4, day: 7 },
      "Australia/Lord_Howe",
      { provider: standardTimeZoneProvider },
    );
    expect(lhFall.ok && lhFall.durationSeconds).toBe(88200); // 24.5h

    const lhGap = resolveLocal(
      { year: 2024, month: 10, day: 6, hour: 2, minute: 15 },
      "Australia/Lord_Howe",
      { provider: standardTimeZoneProvider },
    );
    expect(lhGap.ok && lhGap.status === "nonexistent" && lhGap.gap?.skippedSeconds).toBe(1800);

    const ktm = offsetAt("2025-01-15T12:00:00.000Z", "Asia/Kathmandu", {
      provider: standardTimeZoneProvider,
    });
    expect(ktm.ok).toBe(true);
    if (!ktm.ok) return;
    expect(ktm.offsetSeconds).toBe(20700); // +05:45
    expect(ktm.isDst).toBe(false);
  });

  it("distinguishes standard vs regional (backzone) history for Europe/Amsterdam 1937 and America/Montreal 1917", () => {
    expect(IANA_TZDATA_VERSION).toBe("2026f");
    expect(IANA_REGIONAL_TZDATA_VERSION).toBe("2026f");

    // Europe/Amsterdam 1937-07-01: +4772s -> +4800s in regional backzone (28-second jump)
    const amsRegionalBefore = offsetAt("1937-06-30T22:40:27.000Z", "Europe/Amsterdam", {
      provider: regionalTimeZoneProvider,
    });
    const amsRegionalAfter = offsetAt("1937-06-30T22:40:28.000Z", "Europe/Amsterdam", {
      provider: regionalTimeZoneProvider,
    });
    expect(amsRegionalBefore.ok && amsRegionalBefore.offsetSeconds).toBe(4772);
    expect(amsRegionalAfter.ok && amsRegionalAfter.offsetSeconds).toBe(4800);
    expect(amsRegionalBefore.ok && amsRegionalBefore.metadata.historyMode).toBe("regional");
    expect(amsRegionalBefore.ok && amsRegionalBefore.metadata.warnings.length).toBeGreaterThan(0);

    // 1937-07-01 00:00:10 in Amsterdam is inside the 28-second gap!
    const amsGap = resolveLocal(
      { year: 1937, month: 7, day: 1, hour: 0, minute: 0, second: 10 },
      "Europe/Amsterdam",
      { provider: regionalTimeZoneProvider },
    );
    expect(amsGap.ok && amsGap.status === "nonexistent" && amsGap.gap?.skippedSeconds).toBe(28);

    const amsDay = civilDateIntervals(
      { year: 1937, month: 7, day: 1 },
      "Europe/Amsterdam",
      { provider: regionalTimeZoneProvider },
    );
    expect(amsDay.ok && amsDay.durationSeconds).toBe(86372);

    // In standard mode, Europe/Amsterdam shares Brussels pre-1970 rules (+3600s WEST in summer 1937)
    const amsStandard = offsetAt("1937-06-30T22:40:28.000Z", "Europe/Amsterdam", {
      provider: standardTimeZoneProvider,
    });
    expect(amsStandard.ok && amsStandard.offsetSeconds).toBe(3600);
    expect(amsStandard.ok && amsStandard.metadata.historyMode).toBe("standard");

    // America/Montreal 1917 DST (observed in Montreal March 25 - April 24, 1917 in backzone)
    const mtlReg = offsetAt("1917-04-10T12:00:00.000Z", "America/Montreal", {
      provider: regionalTimeZoneProvider,
    });
    const mtlStd = offsetAt("1917-04-10T12:00:00.000Z", "America/Montreal", {
      provider: standardTimeZoneProvider,
    });
    expect(mtlReg.ok && mtlReg.offsetSeconds).toBe(-14400);
    expect(mtlReg.ok && mtlReg.isDst).toBe(true);
    expect(mtlStd.ok && mtlStd.offsetSeconds).toBe(-18000);
    expect(mtlStd.ok && mtlStd.metadata.isAlias).toBe(true);
    expect(mtlStd.ok && mtlStd.metadata.canonicalZoneId).toBe("America/Toronto");
  });

  it("handles aliases, boundary instants, sub-second round-trips, and future POSIX footer years (2050)", () => {
    const aliasRes = resolveLocal(
      { year: 2024, month: 7, day: 15, hour: 14, minute: 30, second: 45, millisecond: 123 },
      "US/Eastern",
      { provider: standardTimeZoneProvider },
    );
    expect(aliasRes.ok).toBe(true);
    if (!aliasRes.ok || aliasRes.status !== "unique") throw new Error("Expected unique");
    expect(aliasRes.metadata.isAlias).toBe(true);
    expect(aliasRes.metadata.canonicalZoneId).toBe("America/New_York");
    expect(aliasRes.selected.utcIso).toBe("2024-07-15T18:30:45.123Z");

    const back = toLocal(aliasRes.selected.utcIso, "America/New_York", {
      provider: standardTimeZoneProvider,
    });
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.local).toEqual(aliasRes.local);
    expect(back.localIso).toBe("2024-07-15T14:30:45.123");

    // Exact transition boundary: 2024-03-10T06:59:59.999Z is EST, 07:00:00.000Z is EDT
    const beforeTx = toLocal("2024-03-10T06:59:59.999Z", "America/New_York", {
      provider: standardTimeZoneProvider,
    });
    const atTx = toLocal("2024-03-10T07:00:00.000Z", "America/New_York", {
      provider: standardTimeZoneProvider,
    });
    expect(beforeTx.ok && beforeTx.localIso).toBe("2024-03-10T01:59:59.999");
    expect(beforeTx.ok && beforeTx.offsetSeconds).toBe(-18000);
    expect(atTx.ok && atTx.localIso).toBe("2024-03-10T03:00:00.000");
    expect(atTx.ok && atTx.offsetSeconds).toBe(-14400);

    // Future year 2050 beyond explicit slim TZif transitions (uses POSIX footer!)
    const tx2050 = transitionsBetween(
      "America/New_York",
      "2050-01-01T00:00:00.000Z",
      "2051-01-01T00:00:00.000Z",
      { provider: standardTimeZoneProvider },
    );
    expect(tx2050.ok).toBe(true);
    if (!tx2050.ok) return;
    expect(tx2050.transitions.length).toBe(2);
    // 2nd Sunday of March 2050 is March 13; 1st Sunday of Nov 2050 is Nov 6
    expect(tx2050.transitions[0]?.utcIso).toBe("2050-03-13T07:00:00.000Z");
    expect(tx2050.transitions[1]?.utcIso).toBe("2050-11-06T06:00:00.000Z");
  });

  it("rejects standalone timezone abbreviations and invalid inputs cleanly", () => {
    for (const abbr of ["EST", "CST", "IST", "TRT", "PST", "CET", "BST"]) {
      const res = resolveLocal(
        { year: 2025, month: 6, day: 1, hour: 12, minute: 0 },
        abbr,
        { provider: standardTimeZoneProvider },
      );
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe("ambiguous_abbreviation");
    }

    const badDate = resolveLocal(
      { year: 2025, month: 2, day: 29, hour: 12, minute: 0 },
      "Europe/Istanbul",
      { provider: standardTimeZoneProvider },
    );
    expect(badDate.ok).toBe(false);
    if (!badDate.ok) expect(badDate.code).toBe("invalid_input");

    const badHour = resolveLocal(
      { year: 2025, month: 2, day: 28, hour: 24, minute: 0 },
      "Europe/Istanbul",
      { provider: standardTimeZoneProvider },
    );
    expect(badHour.ok).toBe(false);
    if (!badHour.ok) expect(badHour.code).toBe("invalid_input");

    const badZone = offsetAt("2025-01-01T00:00:00.000Z", "Mars/Olympus_Mons", {
      provider: standardTimeZoneProvider,
    });
    expect(badZone.ok).toBe(false);
    if (!badZone.ok) expect(badZone.code).toBe("unknown_zone");

    const badIso = toLocal("2025-01-01 00:00:00", "UTC", {
      provider: standardTimeZoneProvider,
    });
    expect(badIso.ok).toBe(false);
    if (!badIso.ok) expect(badIso.code).toBe("invalid_input");

    const badRange = transitionsBetween(
      "UTC",
      "2025-02-01T00:00:00.000Z",
      "2025-01-01T00:00:00.000Z",
      { provider: standardTimeZoneProvider },
    );
    expect(badRange.ok).toBe(false);
    if (!badRange.ok) expect(badRange.code).toBe("invalid_input");
  });

  it("handles synthetic multi-interval split civil day (large negative offset jump)", () => {
    // Construct a synthetic TZ database where offset jumps from +12:00 to -12:00 at 2030-06-15T06:00:00Z
    // Before jump: 2030-06-15T00:00Z -> local 2030-06-15 12:00 (+12)
    // At 2030-06-15T06:00Z: local was 2030-06-15 18:00 (+12), jumps BACK to 2030-06-14 18:00 (-12)
    // Then 2030-06-15 occurs a SECOND time from 2030-06-15T12:00Z to 2030-06-16T12:00Z (-12)!
    const jumpSec = daysFromCivil(2030, 6, 15) * 86400 + 6 * 3600;
    const provider = createZoneDatabase({
      v: "synthetic-1",
      z: {
        "Synthetic/SplitDay": {
          t: [jumpSec],
          i: [1],
          y: [
            [43200, 0, "+12"],
            [-43200, 0, "-12"],
          ],
          f: "<-12>12",
        },
      },
      a: {},
    });

    const split = civilDateIntervals({ year: 2030, month: 6, day: 15 }, "Synthetic/SplitDay", {
      provider,
    });
    expect(split.ok).toBe(true);
    if (!split.ok) return;
    expect(split.exists).toBe(true);
    expect(split.intervals.length).toBe(2);
    expect(split.intervals[0]?.startUtcIso).toBe("2030-06-14T12:00:00.000Z");
    expect(split.intervals[0]?.endUtcIso).toBe("2030-06-15T06:00:00.000Z"); // 18h
    expect(split.intervals[1]?.startUtcIso).toBe("2030-06-15T12:00:00.000Z");
    expect(split.intervals[1]?.endUtcIso).toBe("2030-06-16T12:00:00.000Z"); // 24h
    expect(split.durationSeconds).toBe(18 * 3600 + 24 * 3600);
  });

  it("supports runtime Intl provider honestly without claiming fixed tzdb version", () => {
    const intlProvider = createIntlTimeZoneProvider();
    expect(intlProvider.dataVersion).toBe("runtime-unknown");
    expect(intlProvider.historyMode).toBe("runtime-intl");
    expect(intlProvider.hasZone("America/New_York")).toBe(true);
    expect(intlProvider.hasZone("EST")).toBe(false);

    const nyGap = resolveLocal(
      { year: 2024, month: 3, day: 10, hour: 2, minute: 30 },
      "America/New_York",
      { provider: intlProvider },
    );
    expect(nyGap.ok && nyGap.status === "nonexistent").toBe(true);
    expect(nyGap.ok && nyGap.metadata.dataVersion).toBe("runtime-unknown");
    expect(nyGap.ok && nyGap.metadata.warnings.length).toBeGreaterThan(0);

    const nyOverlap = resolveLocal(
      { year: 2024, month: 11, day: 3, hour: 1, minute: 30 },
      "America/New_York",
      { provider: intlProvider },
    );
    expect(nyOverlap.ok && nyOverlap.status === "ambiguous").toBe(true);
    if (nyOverlap.ok && nyOverlap.status === "ambiguous") {
      expect(nyOverlap.candidates.map((c) => c.utcIso)).toEqual([
        "2024-11-03T05:30:00.000Z",
        "2024-11-03T06:30:00.000Z",
      ]);
    }
  });

  it("parses real system TZif files via ./node and rejects path traversal and corrupt TZif buffers", async () => {
    const traversal = await loadSystemZone("../etc/passwd");
    expect(traversal.ok).toBe(false);
    if (!traversal.ok) expect(traversal.code).toBe("invalid_input");

    const badMagic = parseTzif(new Uint8Array(64));
    expect(badMagic.ok).toBe(false);
    if (!badMagic.ok) expect(badMagic.code).toBe("corrupt_tzif");

    const shortBuf = parseTzif(new Uint8Array(10));
    expect(shortBuf.ok).toBe(false);

    // Load a real macOS/Linux system TZif file if /usr/share/zoneinfo/UTC exists
    const sysUtc = await loadSystemZone("UTC");
    if (sysUtc.ok) {
      expect(sysUtc.zone.getOffsetAt(1700000000).offsetSeconds).toBe(0);
    }

    // Build a valid minimal TZif v2 binary in memory and test createTzifZoneProvider
    const v1Header = new Uint8Array(44 + 6 + 4);
    v1Header.set([0x54, 0x5a, 0x69, 0x66, 0x32], 0); // "TZif2"
    const dv1 = new DataView(v1Header.buffer);
    dv1.setUint32(36, 1, false); // typecnt=1
    dv1.setUint32(40, 4, false); // charcnt=4
    dv1.setInt32(44, 10800, false); // +03:00
    v1Header[48] = 0; // isdst=0
    v1Header[49] = 0; // desigidx=0
    v1Header.set([0x2b, 0x30, 0x33, 0x00], 50); // "+03\0"

    const footer = new TextEncoder().encode("\n<+03>-3\n");
    const tzifBytes = new Uint8Array(v1Header.length * 2 + footer.length);
    tzifBytes.set(v1Header, 0);
    tzifBytes.set(v1Header, v1Header.length);
    tzifBytes.set(footer, v1Header.length * 2);

    const parsed = parseTzif(tzifBytes);
    expect(parsed.ok).toBe(true);
    const customProvider = createTzifZoneProvider({ "Europe/Istanbul": tzifBytes });
    const off = offsetAt("2026-06-01T00:00:00.000Z", "Europe/Istanbul", {
      provider: customProvider,
    });
    expect(off.ok && off.offsetSeconds).toBe(10800);
    expect(off.ok && off.abbreviation).toBe("+03");
  });

  it("parses POSIX TZ strings including Julian rules and negative times", () => {
    const eu = parsePosixTz("CET-1CEST,M3.5.0,M10.5.0/3");
    expect(eu?.stdOffsetSeconds).toBe(3600);
    expect(eu?.dstOffsetSeconds).toBe(7200);
    expect(eu?.dstStart?.month).toBe(3);

    const lh = parsePosixTz("<+1030>-10:30<+11>-11,M10.1.0,M4.1.0");
    expect(lh?.stdOffsetSeconds).toBe(37800);
    expect(lh?.dstOffsetSeconds).toBe(39600);

    const julian = parsePosixTz("STD0DST-1,J60/2,J305/3");
    expect(julian?.dstStart?.kind).toBe("julian_no_leap");

    expect(parsePosixTz("")).toBeNull();
    expect(parsePosixTz("123BAD")).toBeNull();
  });

  it("satisfies civil date round-trip and UTC <-> local inversion invariants across 500 sampled points", () => {
    // Property test: civilFromDays(daysFromCivil(d)) === d across years -1000..4000
    let seed = 42;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const zones = [
      "America/New_York",
      "Europe/Istanbul",
      "Australia/Lord_Howe",
      "Asia/Kathmandu",
      "Pacific/Apia",
      "America/Sao_Paulo",
      "Pacific/Chatham",
    ];
    let verifiedCount = 0;
    let maxRoundTripErrorMs = 0;

    for (let i = 0; i < 500; i += 1) {
      const days = Math.floor((rand() - 0.5) * 2_000_000);
      const civil = civilFromDays(days);
      expect(daysFromCivil(civil.year, civil.month, civil.day)).toBe(days);
      const next = addDaysToCivilDate(civil, 1);
      expect(daysFromCivil(next.year, next.month, next.day)).toBe(days + 1);

      const zone = zones[i % zones.length]!;
      // Sample epoch between 1950 and 2060
      const epochMs = Math.floor(Date.UTC(1950, 0, 1) + rand() * (Date.UTC(2060, 0, 1) - Date.UTC(1950, 0, 1)));
      const localRes = toLocal(epochMs, zone, { provider: standardTimeZoneProvider });
      expect(localRes.ok).toBe(true);
      if (!localRes.ok) continue;

      const resolved = resolveLocal(localRes.local, zone, { provider: standardTimeZoneProvider });
      expect(resolved.ok).toBe(true);
      if (!resolved.ok) continue;
      expect(resolved.status === "unique" || resolved.status === "ambiguous").toBe(true);
      const matched = resolved.candidates.find((c) => c.utcEpochMs === epochMs);
      expect(matched).toBeDefined();
      const errMs = Math.abs((matched?.utcEpochMs ?? 0) - epochMs);
      if (errMs > maxRoundTripErrorMs) maxRoundTripErrorMs = errMs;
      verifiedCount += 1;
    }

    expect(verifiedCount).toBe(500);
    expect(maxRoundTripErrorMs).toBe(0);
  });
});
