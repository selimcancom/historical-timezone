import { dayOfWeekFromDays, daysFromCivil, daysInGregorianMonth, isGregorianLeapYear } from "./civil.js";

export interface PosixRuleDate {
  readonly kind: "month_week_day" | "julian_no_leap" | "julian_zero";
  readonly month?: number;
  readonly week?: number;
  readonly dayOfWeek?: number;
  readonly dayOfYear?: number;
  readonly timeSeconds: number;
}

export interface ParsedPosixTz {
  readonly stdAbbr: string;
  readonly stdOffsetSeconds: number;
  readonly dstAbbr: string | null;
  readonly dstOffsetSeconds: number | null;
  readonly dstStart: PosixRuleDate | null;
  readonly dstEnd: PosixRuleDate | null;
}

function parseAbbr(str: string, pos: number): { abbr: string; next: number } | null {
  if (pos >= str.length) return null;
  if (str[pos] === "<") {
    const close = str.indexOf(">", pos + 1);
    if (close === -1) return null;
    return { abbr: str.slice(pos + 1, close), next: close + 1 };
  }
  let end = pos;
  while (end < str.length) {
    const ch = str[end]!;
    if ((ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z")) {
      end += 1;
    } else {
      break;
    }
  }
  if (end === pos) return null;
  return { abbr: str.slice(pos, end), next: end };
}

function parseOffsetSpec(str: string, pos: number): { seconds: number; next: number } | null {
  let i = pos;
  let sign = 1;
  if (str[i] === "+") {
    i += 1;
  } else if (str[i] === "-") {
    sign = -1;
    i += 1;
  }
  const hStart = i;
  while (i < str.length && str[i]! >= "0" && str[i]! <= "9") i += 1;
  if (i === hStart) return null;
  const hours = Number(str.slice(hStart, i));
  let minutes = 0;
  let seconds = 0;
  if (str[i] === ":") {
    i += 1;
    const mStart = i;
    while (i < str.length && str[i]! >= "0" && str[i]! <= "9") i += 1;
    if (i === mStart) return null;
    minutes = Number(str.slice(mStart, i));
    if (str[i] === ":") {
      i += 1;
      const sStart = i;
      while (i < str.length && str[i]! >= "0" && str[i]! <= "9") i += 1;
      if (i === sStart) return null;
      seconds = Number(str.slice(sStart, i));
    }
  }
  return { seconds: sign * (hours * 3600 + minutes * 60 + seconds), next: i };
}

function parseRuleDate(ruleStr: string): PosixRuleDate | null {
  const slashIdx = ruleStr.indexOf("/");
  const datePart = slashIdx === -1 ? ruleStr : ruleStr.slice(0, slashIdx);
  let timeSeconds = 7200; // POSIX default 02:00:00
  if (slashIdx !== -1) {
    const parsedTime = parseOffsetSpec(ruleStr, slashIdx + 1);
    if (!parsedTime || parsedTime.next !== ruleStr.length) return null;
    timeSeconds = parsedTime.seconds;
  }
  if (datePart.length === 0) return null;
  if (datePart.startsWith("M")) {
    const parts = datePart.slice(1).split(".");
    if (parts.length !== 3) return null;
    const month = Number(parts[0]);
    const week = Number(parts[1]);
    const dayOfWeek = Number(parts[2]);
    if (
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12 ||
      !Number.isInteger(week) ||
      week < 1 ||
      week > 5 ||
      !Number.isInteger(dayOfWeek) ||
      dayOfWeek < 0 ||
      dayOfWeek > 6
    ) {
      return null;
    }
    return { kind: "month_week_day", month, week, dayOfWeek, timeSeconds };
  }
  if (datePart.startsWith("J")) {
    const dayOfYear = Number(datePart.slice(1));
    if (!Number.isInteger(dayOfYear) || dayOfYear < 1 || dayOfYear > 365) return null;
    return { kind: "julian_no_leap", dayOfYear, timeSeconds };
  }
  const dayOfYear = Number(datePart);
  if (!Number.isInteger(dayOfYear) || dayOfYear < 0 || dayOfYear > 365) return null;
  return { kind: "julian_zero", dayOfYear, timeSeconds };
}

/**
 * Parses a POSIX.1-2017 / RFC 8536 TZ footer string.
 * Note: POSIX offsets have inverted sign relative to ISO/UTC offsets (e.g., EST5 -> -18000s).
 */
export function parsePosixTz(tz: string): ParsedPosixTz | null {
  const s = tz.trim();
  if (s.length === 0) return null;
  const stdA = parseAbbr(s, 0);
  if (!stdA) return null;
  const stdOff = parseOffsetSpec(s, stdA.next);
  if (!stdOff) return null;
  // POSIX sign is West-positive, ISO/UTC offset is East-positive
  const stdOffsetSeconds = stdOff.seconds === 0 ? 0 : -stdOff.seconds;
  if (stdOff.next === s.length) {
    return {
      stdAbbr: stdA.abbr,
      stdOffsetSeconds,
      dstAbbr: null,
      dstOffsetSeconds: null,
      dstStart: null,
      dstEnd: null,
    };
  }
  const dstA = parseAbbr(s, stdOff.next);
  if (!dstA) return null;
  let pos = dstA.next;
  let dstOffsetSeconds = stdOffsetSeconds + 3600;
  if (pos < s.length && s[pos] !== ",") {
    const dstOff = parseOffsetSpec(s, pos);
    if (!dstOff) return null;
    dstOffsetSeconds = dstOff.seconds === 0 ? 0 : -dstOff.seconds;
    pos = dstOff.next;
  }
  if (pos === s.length) {
    return {
      stdAbbr: stdA.abbr,
      stdOffsetSeconds,
      dstAbbr: dstA.abbr,
      dstOffsetSeconds,
      dstStart: null,
      dstEnd: null,
    };
  }
  if (s[pos] !== ",") return null;
  const ruleParts = s.slice(pos + 1).split(",");
  if (ruleParts.length !== 2) return null;
  const dstStart = parseRuleDate(ruleParts[0]!);
  const dstEnd = parseRuleDate(ruleParts[1]!);
  if (!dstStart || !dstEnd) return null;
  return {
    stdAbbr: stdA.abbr,
    stdOffsetSeconds,
    dstAbbr: dstA.abbr,
    dstOffsetSeconds,
    dstStart,
    dstEnd,
  };
}

function evaluateRuleDateLocalMidnightDays(year: number, rule: PosixRuleDate): number {
  if (rule.kind === "month_week_day") {
    const month = rule.month!;
    const week = rule.week!;
    const targetDow = rule.dayOfWeek!;
    const firstDayDays = daysFromCivil(year, month, 1);
    const firstDow = dayOfWeekFromDays(firstDayDays);
    const offset = (targetDow - firstDow + 7) % 7;
    let day = 1 + offset + (week - 1) * 7;
    const dim = daysInGregorianMonth(year, month);
    while (day > dim) {
      day -= 7;
    }
    return daysFromCivil(year, month, day);
  }
  const jan1 = daysFromCivil(year, 1, 1);
  if (rule.kind === "julian_zero") {
    return jan1 + rule.dayOfYear!;
  }
  // J1..J365: leap day Feb 29 is not counted
  const d = rule.dayOfYear!;
  if (isGregorianLeapYear(year) && d >= 60) {
    return jan1 + d;
  }
  return jan1 + d - 1;
}

export interface PosixYearTransition {
  readonly utcEpochSeconds: number;
  readonly offsetSeconds: number;
  readonly isDst: boolean;
  readonly abbreviation: string;
}

export function isPermanentDstPosixRule(parsed: ParsedPosixTz): boolean {
  if (!parsed.dstStart || !parsed.dstEnd) return false;
  // RFC 8536 permanent DST idiom: starts at Jan 1 00:00 (0/0 or J1/0) and ends at/after Dec 31 24:00 (J365/25, 365/25)
  const startsAtBeginning =
    ((parsed.dstStart.kind === "julian_zero" && parsed.dstStart.dayOfYear === 0) ||
      (parsed.dstStart.kind === "julian_no_leap" && parsed.dstStart.dayOfYear === 1)) &&
    parsed.dstStart.timeSeconds <= 0;
  const endsAfterYear =
    (parsed.dstEnd.kind === "julian_no_leap" &&
      parsed.dstEnd.dayOfYear === 365 &&
      parsed.dstEnd.timeSeconds >= 86400) ||
    (parsed.dstEnd.kind === "julian_zero" &&
      parsed.dstEnd.dayOfYear === 365 &&
      parsed.dstEnd.timeSeconds >= 86400);
  return startsAtBeginning && endsAfterYear;
}

/**
 * Computes the UTC transitions generated by a POSIX TZ rule for a given Gregorian year.
 */
export function evaluatePosixTransitionsForYear(
  parsed: ParsedPosixTz,
  year: number,
): readonly PosixYearTransition[] {
  if (!parsed.dstAbbr || parsed.dstOffsetSeconds === null || !parsed.dstStart || !parsed.dstEnd) {
    return [];
  }
  if (isPermanentDstPosixRule(parsed)) {
    return [];
  }
  const startDay = evaluateRuleDateLocalMidnightDays(year, parsed.dstStart);
  const endDay = evaluateRuleDateLocalMidnightDays(year, parsed.dstEnd);

  const startUtc = startDay * 86400 + parsed.dstStart.timeSeconds - parsed.stdOffsetSeconds;
  const endUtc = endDay * 86400 + parsed.dstEnd.timeSeconds - parsed.dstOffsetSeconds;

  if (startUtc === endUtc) {
    return [];
  }

  const list: PosixYearTransition[] = [
    {
      utcEpochSeconds: startUtc,
      offsetSeconds: parsed.dstOffsetSeconds,
      isDst: true,
      abbreviation: parsed.dstAbbr,
    },
    {
      utcEpochSeconds: endUtc,
      offsetSeconds: parsed.stdOffsetSeconds,
      isDst: false,
      abbreviation: parsed.stdAbbr,
    },
  ];
  list.sort((a, b) => a.utcEpochSeconds - b.utcEpochSeconds);
  return list;
}
