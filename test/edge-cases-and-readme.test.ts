import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  civilDateIntervals,
  createIntlTimeZoneProvider,
  createTzifZoneProvider,
  evaluatePosixTransitionsForYear,
  formatLocalIso,
  formatUtcIsoFromEpochSeconds,
  nextLocalDay,
  offsetAt,
  parsePosixTz,
  parseTzif,
  parseUtcInstant,
  resolveLocal,
  toLocal,
  transitionsBetween,
  validateLocalDateTime,
} from "../src/index.js";
import { standardTimeZoneProvider } from "../src/tzdata.js";
import { regionalTimeZoneProvider } from "../src/tzdata-regional.js";
import { loadSystemZone } from "../src/node.js";

describe("@selimcan/historical-timezone comprehensive edge cases & README examples", () => {
  it("matches exact README Quick Start output", () => {
    const overlap = resolveLocal(
      { year: 2024, month: 11, day: 3, hour: 1, minute: 30 },
      "America/New_York",
      { provider: standardTimeZoneProvider, disambiguation: "all" },
    );
    expect(overlap.ok && overlap.status === "ambiguous").toBe(true);
    if (overlap.ok && overlap.status === "ambiguous") {
      expect(overlap.candidates.map((c) => `${c.utcIso} (${c.abbreviation})`)).toEqual([
        "2024-11-03T05:30:00.000Z (EDT)",
        "2024-11-03T06:30:00.000Z (EST)",
      ]);
    }

    const apia = civilDateIntervals(
      { year: 2011, month: 12, day: 30 },
      "Pacific/Apia",
      { provider: standardTimeZoneProvider },
    );
    expect(apia.ok).toBe(true);
    if (apia.ok) {
      expect({ exists: apia.exists, durationSeconds: apia.durationSeconds }).toEqual({
        exists: false,
        durationSeconds: 0,
      });
    }
  });

  it("exercises database listing, hasZone, caching, and regional alias lookup", () => {
    const stdZones = standardTimeZoneProvider.listZones();
    const regZones = regionalTimeZoneProvider.listZones();
    expect(stdZones.length).toBeGreaterThan(500);
    expect(regZones.length).toBeGreaterThan(500);
    expect(standardTimeZoneProvider.hasZone("Europe/Istanbul")).toBe(true);
    expect(standardTimeZoneProvider.hasZone("EST")).toBe(false);
    expect(standardTimeZoneProvider.hasZone("No/Such_Zone")).toBe(false);
    // Repeat call hits cache
    const first = standardTimeZoneProvider.getZone("Europe/Istanbul");
    const second = standardTimeZoneProvider.getZone("Europe/Istanbul");
    expect(first.ok && second.ok && first.zone === second.zone).toBe(true);

    // Regional alias override (Asia/Saigon -> Asia/Ho_Chi_Minh or Europe/Kiev -> Europe/Kyiv)
    const regAlias = offsetAt("1950-01-01T00:00:00.000Z", "Europe/Kiev", {
      provider: regionalTimeZoneProvider,
    });
    expect(regAlias.ok).toBe(true);
  });

  it("covers all civil/parseUtcInstant edge cases including object input, microseconds, and extended years", () => {
    expect(parseUtcInstant({ epochSeconds: 1700000000, millisecond: 250 })).toEqual({
      ok: true,
      epochSeconds: 1700000000,
      millisecond: 250,
      epochMs: 1700000000250,
    });
    expect(parseUtcInstant({ epochSeconds: 100.5, millisecond: 750 })).toEqual({
      ok: true,
      epochSeconds: 101,
      millisecond: 250,
      epochMs: 101250,
    });
    expect(parseUtcInstant(Number.NaN).ok).toBe(false);
    expect(parseUtcInstant({ epochSeconds: Number.POSITIVE_INFINITY }).ok).toBe(false);
    expect(parseUtcInstant(null as unknown as string).ok).toBe(false);

    expect(formatUtcIsoFromEpochSeconds(0, 12.345)).toBe("1970-01-01T00:00:00.012345Z");
    expect(
      formatLocalIso({ year: -100, month: 1, day: 1, hour: 0, minute: 0, second: 0, millisecond: 0 }),
    ).toBe("-000100-01-01T00:00:00.000");

    expect(validateLocalDateTime({ year: 10000, month: 1, day: 1, hour: 0, minute: 0 }).ok).toBe(false);
    expect(validateLocalDateTime({ year: 2025, month: 13, day: 1, hour: 0, minute: 0 }).ok).toBe(false);
    expect(validateLocalDateTime({ year: 2025, month: 1, day: 1, hour: 0, minute: 60 }).ok).toBe(false);
    expect(validateLocalDateTime({ year: 2025, month: 1, day: 1, hour: 0, minute: 0, second: 60 }).ok).toBe(false);
    expect(validateLocalDateTime({ year: 2025, month: 1, day: 1, hour: 0, minute: 0, millisecond: 1000 }).ok).toBe(false);
    expect(validateLocalDateTime({ year: 2025.5, month: 1, day: 1, hour: 0, minute: 0 }).ok).toBe(false);
    expect(validateLocalDateTime({ year: 2025, month: 1, day: 1, hour: 0.5, minute: 0 }).ok).toBe(false);
  });

  it("covers POSIX TZ parser & evaluator variants (zero-based Julian, J-rule leap year, HH:MM:SS, negative times)", () => {
    const zRule = parsePosixTz("ABC-2:30:15DEF-3:30:15,59/2:30:00,300/-1:00");
    expect(zRule).not.toBeNull();
    if (zRule) {
      expect(zRule.stdOffsetSeconds).toBe(2 * 3600 + 30 * 60 + 15);
      const txs = evaluatePosixTransitionsForYear(zRule, 2024);
      expect(txs.length).toBe(2);
    }

    const jRule = parsePosixTz("STD0DST,J60/2,J305/2");
    expect(jRule).not.toBeNull();
    if (jRule) {
      expect(jRule.dstOffsetSeconds).toBe(3600);
      const leapTxs = evaluatePosixTransitionsForYear(jRule, 2024);
      const nonLeapTxs = evaluatePosixTransitionsForYear(jRule, 2025);
      expect(leapTxs.length).toBe(2);
      expect(nonLeapTxs.length).toBe(2);
    }

    const fixedOnly = parsePosixTz("<+0545>-5:45");
    expect(fixedOnly && evaluatePosixTransitionsForYear(fixedOnly, 2026)).toEqual([]);

    const noRulesDst = parsePosixTz("EST5EDT");
    expect(noRulesDst?.dstAbbr).toBe("EDT");
    expect(noRulesDst && evaluatePosixTransitionsForYear(noRulesDst, 2026)).toEqual([]);

    expect(parsePosixTz("<UNCLOSED-1")).toBeNull();
    expect(parsePosixTz("EST5EDT,M13.1.0,M11.1.0")).toBeNull();
    expect(parsePosixTz("EST5EDT,J0,J300")).toBeNull();
    expect(parsePosixTz("EST5EDT,400,300")).toBeNull();
    expect(parsePosixTz("EST5EDT,M3.1.0/bad,M11.1.0")).toBeNull();
  });

  it("covers TZif v1, v2 corruption checks, and custom TZif provider", () => {
    // Valid TZif v1 binary
    const v1 = new Uint8Array(44 + 6 + 4);
    v1.set([0x54, 0x5a, 0x69, 0x66, 0x00], 0); // version 1 (\0)
    const dv = new DataView(v1.buffer);
    dv.setUint32(36, 1, false); // typecnt=1
    dv.setUint32(40, 4, false); // charcnt=4
    dv.setInt32(44, 0, false);
    v1[48] = 0;
    v1[49] = 0;
    v1.set([0x55, 0x54, 0x43, 0x00], 50); // "UTC\0"
    const p1 = parseTzif(v1);
    expect(p1.ok && p1.zone.version === "1").toBe(true);

    // Unsupported version '9'
    const badVer = v1.slice();
    badVer[4] = 0x39;
    expect(parseTzif(badVer).ok).toBe(false);

    // Zero typecnt
    const zeroType = v1.slice();
    new DataView(zeroType.buffer).setUint32(36, 0, false);
    expect(parseTzif(zeroType).ok).toBe(false);

    // Bad isutcnt
    const badIsut = v1.slice();
    new DataView(badIsut.buffer).setUint32(20, 2, false);
    expect(parseTzif(badIsut).ok).toBe(false);

    // Bad isstdcnt
    const badIsstd = v1.slice();
    new DataView(badIsstd.buffer).setUint32(24, 2, false);
    expect(parseTzif(badIsstd).ok).toBe(false);

    // Invalid isdst byte
    const badDst = v1.slice();
    badDst[48] = 7;
    expect(parseTzif(badDst).ok).toBe(false);

    // Invalid abbreviation index
    const badAbbr = v1.slice();
    badAbbr[49] = 99;
    expect(parseTzif(badAbbr).ok).toBe(false);

    // Truncated body
    const trunc = v1.slice(0, 46);
    expect(parseTzif(trunc).ok).toBe(false);

    const provider = createTzifZoneProvider({ "Etc/Custom": v1.buffer, "Bad/Zone": badVer });
    expect(provider.listZones()).toEqual(["Bad/Zone", "Etc/Custom"]);
    expect(provider.hasZone("Etc/Custom")).toBe(true);
    expect(provider.getZone("Missing/Zone").ok).toBe(false);
    expect(provider.getZone("Bad/Zone").ok).toBe(false);
    expect(provider.getZone("Etc/Custom").ok).toBe(true);
    expect(provider.getZone("Etc/Custom").ok).toBe(true); // cache hit
  });

  it("covers Intl provider full surface and ./node error paths", async () => {
    const intl = createIntlTimeZoneProvider();
    expect(intl.listZones().length).toBeGreaterThan(100);
    expect(intl.getZone("Mars/Unknown").ok).toBe(false);
    const off = offsetAt("2024-07-01T12:00:00.000Z", "America/New_York", { provider: intl });
    expect(off.ok && off.offsetSeconds).toBe(-14400);
    expect(off.ok && off.isDst).toBe(true);
    const txs = transitionsBetween(
      "America/New_York",
      "2024-01-01T00:00:00.000Z",
      "2025-01-01T00:00:00.000Z",
      { provider: intl },
    );
    expect(txs.ok && txs.transitions.length).toBe(2);

    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "tz-node-test-"));
    try {
      const missing = await loadSystemZone("No/Zone", { zoneinfoDir: tmpDir });
      expect(missing.ok).toBe(false);
      if (!missing.ok) expect(missing.code).toBe("unknown_zone");

      writeFileSync(path.join(tmpDir, "CorruptZone"), new Uint8Array([1, 2, 3, 4]));
      const corrupt = await loadSystemZone("CorruptZone", { zoneinfoDir: tmpDir });
      expect(corrupt.ok).toBe(false);
      if (!corrupt.ok) expect(corrupt.code).toBe("corrupt_tzif");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }

    // Invalid disambiguation & nextLocalDay error propagation
    const badDis = resolveLocal(
      { year: 2024, month: 1, day: 1, hour: 12, minute: 0 },
      "UTC",
      { provider: standardTimeZoneProvider, disambiguation: "bogus" as "all" },
    );
    expect(badDis.ok).toBe(false);

    const badNext = nextLocalDay(
      { year: 2024, month: 2, day: 30 },
      "UTC",
      { provider: standardTimeZoneProvider },
    );
    expect(badNext.ok).toBe(false);

    const badToLocalZone = toLocal("2024-01-01T00:00:00.000Z", "No/Zone", {
      provider: standardTimeZoneProvider,
    });
    expect(badToLocalZone.ok).toBe(false);
  });

  it("regression tests for sub-second transitionsBetween, BCE Intl era, sub-ms rounding, permanent DST POSIX, and zero-transition TZif footer", () => {
    // M2: sub-second boundaries around 2024-03-10T07:00:00.000Z
    const afterSubSec = transitionsBetween(
      "America/New_York",
      "2024-03-10T07:00:00.500Z",
      "2024-03-10T08:00:00.000Z",
      { provider: standardTimeZoneProvider },
    );
    expect(afterSubSec.ok && afterSubSec.transitions.length).toBe(0);
    const beforeSubSec = transitionsBetween(
      "America/New_York",
      "2024-03-10T06:00:00.000Z",
      "2024-03-10T07:00:00.500Z",
      { provider: standardTimeZoneProvider },
    );
    expect(beforeSubSec.ok && beforeSubSec.transitions.length).toBe(1);

    // M3: BCE offset via Intl provider
    const intl = createIntlTimeZoneProvider();
    const bceOff = offsetAt("0000-06-01T00:00:00.000Z", "UTC", { provider: intl });
    expect(bceOff.ok && bceOff.offsetSeconds).toBe(0);

    // M4: sub-millisecond rollover never emits .1000Z
    const rolled = toLocal(999.9999, "UTC", { provider: standardTimeZoneProvider });
    expect(rolled.ok && rolled.utcIso).toBe("1970-01-01T00:00:01.000Z");

    // M5 + Minor #1: permanent DST POSIX rule, empty datePart rejection, -0 normalization
    const permDst = parsePosixTz("<+00>0<+01>-1,0/0,J365/25");
    expect(permDst).not.toBeNull();
    expect(Object.is(permDst?.stdOffsetSeconds, 0)).toBe(true);
    expect(permDst && evaluatePosixTransitionsForYear(permDst, 2030)).toEqual([]);
    expect(parsePosixTz("EST5EDT,/2,M11.1.0/2")).toBeNull();

    // RFC 8536 3.3.1: 0-transition TZif v2 with non-empty POSIX footer uses footer!
    const v1 = new Uint8Array(44 + 6 + 4);
    v1.set([0x54, 0x5a, 0x69, 0x66, 0x32], 0);
    const dv = new DataView(v1.buffer);
    dv.setUint32(36, 1, false);
    dv.setUint32(40, 4, false);
    dv.setInt32(44, 1234, false); // dummy LMT type 0
    v1[48] = 0;
    v1[49] = 0;
    v1.set([0x4c, 0x4d, 0x54, 0x00], 50);
    const footer = new TextEncoder().encode("\nEST5\n");
    const tzif = new Uint8Array(v1.length * 2 + footer.length);
    tzif.set(v1, 0);
    tzif.set(v1, v1.length);
    tzif.set(footer, v1.length * 2);
    const prov = createTzifZoneProvider({ "Etc/FooterRule": tzif });
    const off = offsetAt("2026-06-01T00:00:00.000Z", "Etc/FooterRule", { provider: prov });
    expect(off.ok && off.offsetSeconds).toBe(-18000);
    expect(off.ok && off.abbreviation).toBe("EST");
  });
});
