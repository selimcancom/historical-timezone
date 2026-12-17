import type { LocalTimeType, ParsedTzifZone, TimeZoneErrorResult } from "./types.js";

const MAGIC_0 = 0x54; // 'T'
const MAGIC_1 = 0x5a; // 'Z'
const MAGIC_2 = 0x69; // 'i'
const MAGIC_3 = 0x66; // 'f'
const HEADER_SIZE = 44;

function readAscii(bytes: Uint8Array, start: number, end: number): string {
  let out = "";
  for (let i = start; i < end; i += 1) {
    out += String.fromCharCode(bytes[i]!);
  }
  return out;
}

function readCString(bytes: Uint8Array, base: number, length: number, offset: number): string | null {
  if (offset < 0 || offset >= length) return null;
  let end = offset;
  while (end < length && bytes[base + end] !== 0) {
    end += 1;
  }
  return readAscii(bytes, base + offset, base + end);
}

interface BlockResult {
  readonly ok: true;
  readonly transitions: number[];
  readonly typeIndices: number[];
  readonly types: LocalTimeType[];
  readonly nextOffset: number;
  readonly version: string;
}

function parseBlock(
  bytes: Uint8Array,
  view: DataView,
  offset: number,
  is64Bit: boolean,
): BlockResult | TimeZoneErrorResult {
  if (offset + HEADER_SIZE > bytes.byteLength) {
    return { ok: false, code: "corrupt_tzif", message: "TZif header is truncated." };
  }
  if (
    bytes[offset] !== MAGIC_0 ||
    bytes[offset + 1] !== MAGIC_1 ||
    bytes[offset + 2] !== MAGIC_2 ||
    bytes[offset + 3] !== MAGIC_3
  ) {
    return { ok: false, code: "corrupt_tzif", message: "Invalid TZif magic header." };
  }
  const versionByte = bytes[offset + 4]!;
  const version = versionByte === 0 ? "1" : String.fromCharCode(versionByte);
  const isutcnt = view.getUint32(offset + 20, false);
  const isstdcnt = view.getUint32(offset + 24, false);
  const leapcnt = view.getUint32(offset + 28, false);
  const timecnt = view.getUint32(offset + 32, false);
  const typecnt = view.getUint32(offset + 36, false);
  const charcnt = view.getUint32(offset + 40, false);

  if (typecnt === 0) {
    return { ok: false, code: "corrupt_tzif", message: "TZif block has zero local time type records." };
  }
  if (isutcnt !== 0 && isutcnt !== typecnt) {
    return { ok: false, code: "corrupt_tzif", message: "TZif isutcnt must be 0 or equal to typecnt." };
  }
  if (isstdcnt !== 0 && isstdcnt !== typecnt) {
    return { ok: false, code: "corrupt_tzif", message: "TZif isstdcnt must be 0 or equal to typecnt." };
  }

  const timeSize = is64Bit ? 8 : 4;
  const leapEntrySize = is64Bit ? 12 : 8;
  const bodySize =
    timecnt * timeSize +
    timecnt +
    typecnt * 6 +
    charcnt +
    leapcnt * leapEntrySize +
    isstdcnt +
    isutcnt;

  if (offset + HEADER_SIZE + bodySize > bytes.byteLength) {
    return { ok: false, code: "corrupt_tzif", message: "TZif data block exceeds input byte length." };
  }

  let pos = offset + HEADER_SIZE;
  const transitions: number[] = [];
  for (let i = 0; i < timecnt; i += 1) {
    const t = is64Bit ? Number(view.getBigInt64(pos, false)) : view.getInt32(pos, false);
    if (!Number.isSafeInteger(t) && is64Bit) {
      // Clamp extreme sentinel values far outside safe integer range (e.g., -2^59)
      const big = view.getBigInt64(pos, false);
      transitions.push(big < 0n ? -62167219200 : 253402300799);
    } else {
      transitions.push(t);
    }
    pos += timeSize;
  }

  const typeIndices: number[] = [];
  for (let i = 0; i < timecnt; i += 1) {
    const idx = bytes[pos + i]!;
    if (idx >= typecnt) {
      return { ok: false, code: "corrupt_tzif", message: `TZif transition type index ${idx} out of bounds.` };
    }
    typeIndices.push(idx);
  }
  pos += timecnt;

  const ttinfoBase = pos;
  pos += typecnt * 6;
  const charBase = pos;
  pos += charcnt;

  const types: LocalTimeType[] = [];
  for (let i = 0; i < typecnt; i += 1) {
    const off = ttinfoBase + i * 6;
    const offsetSeconds = view.getInt32(off, false);
    const dstFlag = bytes[off + 4]!;
    if (dstFlag !== 0 && dstFlag !== 1) {
      return { ok: false, code: "corrupt_tzif", message: `TZif invalid isdst byte ${dstFlag}.` };
    }
    const desigIdx = bytes[off + 5]!;
    const abbr = readCString(bytes, charBase, charcnt, desigIdx);
    if (abbr === null) {
      return { ok: false, code: "corrupt_tzif", message: `TZif abbreviation index ${desigIdx} out of bounds.` };
    }
    types.push({
      offsetSeconds,
      isDst: dstFlag === 1,
      abbreviation: abbr,
    });
  }

  pos += leapcnt * leapEntrySize + isstdcnt + isutcnt;
  return {
    ok: true,
    transitions,
    typeIndices,
    types,
    nextOffset: pos,
    version,
  };
}

/**
 * Parses an RFC 8536 TZif binary file (versions 1, 2, 3, or 4) from ArrayBuffer or Uint8Array.
 */
export function parseTzif(
  input: ArrayBuffer | Uint8Array,
): { readonly ok: true; readonly zone: ParsedTzifZone } | TimeZoneErrorResult {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < HEADER_SIZE) {
    return { ok: false, code: "corrupt_tzif", message: "Input is shorter than a 44-byte TZif header." };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const v1 = parseBlock(bytes, view, 0, false);
  if (!v1.ok) return v1;

  if (v1.version === "1") {
    return {
      ok: true,
      zone: {
        version: "1",
        transitions: v1.transitions,
        typeIndices: v1.typeIndices,
        types: v1.types,
        posixFooter: "",
      },
    };
  }

  if (v1.version !== "2" && v1.version !== "3" && v1.version !== "4") {
    return { ok: false, code: "corrupt_tzif", message: `Unsupported TZif version "${v1.version}".` };
  }

  const v2 = parseBlock(bytes, view, v1.nextOffset, true);
  if (!v2.ok) return v2;

  let posixFooter = "";
  if (v2.nextOffset < bytes.byteLength) {
    const rest = readAscii(bytes, v2.nextOffset, bytes.byteLength);
    if (!rest.startsWith("\n") || !rest.endsWith("\n")) {
      return { ok: false, code: "corrupt_tzif", message: "TZif footer must be enclosed in newline bytes." };
    }
    posixFooter = rest.slice(1, -1).trim();
  }

  return {
    ok: true,
    zone: {
      version: v2.version,
      transitions: v2.transitions,
      typeIndices: v2.typeIndices,
      types: v2.types,
      posixFooter,
    },
  };
}
