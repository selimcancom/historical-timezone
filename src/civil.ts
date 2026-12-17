import type {
  CivilDate,
  LocalDateTime,
  NormalizedLocalDateTime,
  UtcInstantInput,
} from "./types.js";

const SECONDS_PER_DAY = 86400;

export function isGregorianLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInGregorianMonth(year: number, month: number): number {
  switch (month) {
    case 1:
    case 3:
    case 5:
    case 7:
    case 8:
    case 10:
    case 12:
      return 31;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    case 2:
      return isGregorianLeapYear(year) ? 29 : 28;
    default:
      return 0;
  }
}

/**
 * Howard Hinnant's proleptic Gregorian days-from-civil algorithm (public domain).
 * Returns days relative to 1970-01-01 (day 0).
 */
export function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/**
 * Inverse of daysFromCivil (Howard Hinnant, public domain).
 */
export function civilFromDays(daysSinceEpoch: number): CivilDate {
  const z = daysSinceEpoch + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  const year = month <= 2 ? y + 1 : y;
  return { year, month, day };
}

/** 0 = Sunday, 1 = Monday, ..., 6 = Saturday */
export function dayOfWeekFromDays(daysSinceEpoch: number): number {
  const dow = (daysSinceEpoch + 4) % 7;
  return dow < 0 ? dow + 7 : dow;
}

export function validateCivilDate(date: CivilDate): { ok: true; date: CivilDate } | { ok: false; message: string } {
  if (
    !Number.isInteger(date.year) ||
    !Number.isInteger(date.month) ||
    !Number.isInteger(date.day)
  ) {
    return { ok: false, message: "Civil date year, month, and day must be finite integers." };
  }
  if (date.year < -9999 || date.year > 9999) {
    return { ok: false, message: `Year ${date.year} is outside supported range [-9999, 9999].` };
  }
  if (date.month < 1 || date.month > 12) {
    return { ok: false, message: `Month ${date.month} must be in [1, 12].` };
  }
  const dim = daysInGregorianMonth(date.year, date.month);
  if (date.day < 1 || date.day > dim) {
    return {
      ok: false,
      message: `Day ${date.day} is invalid for ${date.year}-${String(date.month).padStart(2, "0")} (max ${dim}).`,
    };
  }
  return { ok: true, date: { year: date.year, month: date.month, day: date.day } };
}

export function validateLocalDateTime(
  dt: LocalDateTime,
): { ok: true; value: NormalizedLocalDateTime } | { ok: false; message: string } {
  const dateCheck = validateCivilDate(dt);
  if (!dateCheck.ok) {
    return dateCheck;
  }
  const second = dt.second ?? 0;
  const millisecond = dt.millisecond ?? 0;
  if (
    !Number.isInteger(dt.hour) ||
    !Number.isInteger(dt.minute) ||
    !Number.isInteger(second) ||
    !Number.isFinite(millisecond)
  ) {
    return { ok: false, message: "Local time fields must be finite numbers (integer hour, minute, second)." };
  }
  if (dt.hour < 0 || dt.hour > 23) {
    return { ok: false, message: `Hour ${dt.hour} must be in [0, 23].` };
  }
  if (dt.minute < 0 || dt.minute > 59) {
    return { ok: false, message: `Minute ${dt.minute} must be in [0, 59].` };
  }
  if (second < 0 || second > 59) {
    return { ok: false, message: `Second ${second} must be in [0, 59].` };
  }
  if (millisecond < 0 || millisecond >= 1000) {
    return { ok: false, message: `Millisecond ${millisecond} must be in [0, 1000).` };
  }
  return {
    ok: true,
    value: {
      year: dt.year,
      month: dt.month,
      day: dt.day,
      hour: dt.hour,
      minute: dt.minute,
      second,
      millisecond,
    },
  };
}

export function localDateTimeToNaiveEpochSeconds(dt: NormalizedLocalDateTime): number {
  return (
    daysFromCivil(dt.year, dt.month, dt.day) * SECONDS_PER_DAY +
    dt.hour * 3600 +
    dt.minute * 60 +
    dt.second
  );
}

export function epochMsToComponents(epochMs: number): NormalizedLocalDateTime {
  const roundedMicrosTotal = Math.round(epochMs * 1000);
  const totalSeconds = Math.floor(roundedMicrosTotal / 1_000_000);
  let micros = roundedMicrosTotal - totalSeconds * 1_000_000;
  if (micros < 0) {
    micros += 1_000_000;
  }
  const days = Math.floor(totalSeconds / SECONDS_PER_DAY);
  const secOfDay = totalSeconds - days * SECONDS_PER_DAY;
  const civil = civilFromDays(days);
  const hour = Math.floor(secOfDay / 3600);
  const rem = secOfDay - hour * 3600;
  const minute = Math.floor(rem / 60);
  const second = rem - minute * 60;
  return {
    year: civil.year,
    month: civil.month,
    day: civil.day,
    hour,
    minute,
    second,
    millisecond: micros / 1000,
  };
}

function padYear(year: number): string {
  if (year < 0) {
    return `-${String(-year).padStart(6, "0")}`;
  }
  if (year > 9999) {
    return `+${String(year).padStart(6, "0")}`;
  }
  return String(year).padStart(4, "0");
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatSubseconds(ms: number): string {
  const rounded = Math.round(ms * 1000) / 1000;
  const intMs = Math.floor(rounded);
  const frac = Math.round((rounded - intMs) * 1000);
  if (frac > 0) {
    const micros = String(intMs).padStart(3, "0") + String(frac).padStart(3, "0");
    return `.${micros.replace(/0+$/, "")}`;
  }
  return `.${String(intMs).padStart(3, "0")}`;
}

export function formatLocalIso(dt: NormalizedLocalDateTime): string {
  return (
    `${padYear(dt.year)}-${pad2(dt.month)}-${pad2(dt.day)}` +
    `T${pad2(dt.hour)}:${pad2(dt.minute)}:${pad2(dt.second)}${formatSubseconds(dt.millisecond)}`
  );
}

export function formatUtcIsoFromEpochMs(epochMs: number): string {
  return `${formatLocalIso(epochMsToComponents(epochMs))}Z`;
}

export function formatUtcIsoFromEpochSeconds(epochSeconds: number, millisecond = 0): string {
  const wholeSec = Math.floor(epochSeconds);
  const extraMs = (epochSeconds - wholeSec) * 1000 + millisecond;
  const carrySec = Math.floor(extraMs / 1000);
  const normMs = extraMs - carrySec * 1000;
  const days = Math.floor((wholeSec + carrySec) / SECONDS_PER_DAY);
  const secOfDay = wholeSec + carrySec - days * SECONDS_PER_DAY;
  const civil = civilFromDays(days);
  const hour = Math.floor(secOfDay / 3600);
  const rem = secOfDay - hour * 3600;
  const minute = Math.floor(rem / 60);
  const second = rem - minute * 60;
  return `${formatLocalIso({
    year: civil.year,
    month: civil.month,
    day: civil.day,
    hour,
    minute,
    second,
    millisecond: normMs,
  })}Z`;
}

const ISO_UTC_REGEX =
  /^([+-]?\d{4,6})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/;

export function parseUtcInstant(
  input: UtcInstantInput,
): { ok: true; epochSeconds: number; millisecond: number; epochMs: number } | { ok: false; message: string } {
  if (typeof input === "number") {
    if (!Number.isFinite(input)) {
      return { ok: false, message: "UTC epoch milliseconds must be a finite number." };
    }
    const sec = Math.floor(input / 1000);
    const ms = input - sec * 1000;
    return { ok: true, epochSeconds: sec, millisecond: ms, epochMs: input };
  }
  if (typeof input === "string") {
    const match = ISO_UTC_REGEX.exec(input.trim());
    if (!match) {
      return {
        ok: false,
        message: `UTC instant string must use ISO-8601 UTC format ending with 'Z' (received "${input}").`,
      };
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6]);
    const fracStr = match[7] ?? "";
    const millisecond = fracStr.length > 0 ? Number(`0.${fracStr}`) * 1000 : 0;
    const valid = validateLocalDateTime({ year, month, day, hour, minute, second, millisecond });
    if (!valid.ok) {
      return valid;
    }
    const epochSeconds = localDateTimeToNaiveEpochSeconds(valid.value);
    const epochMs = epochSeconds * 1000 + millisecond;
    return { ok: true, epochSeconds, millisecond, epochMs };
  }
  if (typeof input === "object" && input !== null) {
    const sec = input.epochSeconds;
    const ms = input.millisecond ?? 0;
    if (!Number.isFinite(sec) || !Number.isFinite(ms)) {
      return { ok: false, message: "UTC instant epochSeconds and millisecond must be finite numbers." };
    }
    const wholeSec = Math.floor(sec);
    const totalMs = (sec - wholeSec) * 1000 + ms;
    const carry = Math.floor(totalMs / 1000);
    const finalSec = wholeSec + carry;
    const finalMs = totalMs - carry * 1000;
    return {
      ok: true,
      epochSeconds: finalSec,
      millisecond: finalMs,
      epochMs: finalSec * 1000 + finalMs,
    };
  }
  return { ok: false, message: "Unsupported UTC instant input." };
}

export function addDaysToCivilDate(date: CivilDate, deltaDays: number): CivilDate {
  return civilFromDays(daysFromCivil(date.year, date.month, date.day) + deltaDays);
}
