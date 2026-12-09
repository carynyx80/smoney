/**
 * Minimal MessagePack encoder, enough for Hyperliquid action hashing. Matches Python msgpack.packb
 * defaults (smallest int encoding, str types, maps in insertion order). Floats are not supported on
 * purpose: Hyperliquid wire formats send prices and sizes as strings.
 */
export type Packable = null | boolean | number | bigint | string | Packable[] | { [k: string]: Packable | undefined };

export function msgpackEncode(value: Packable): Uint8Array {
  const out: number[] = [];
  write(out, value);
  return Uint8Array.from(out);
}

function u16(out: number[], n: number) { out.push((n >>> 8) & 0xff, n & 0xff); }
function u32(out: number[], n: number) { out.push((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff); }
function u64(out: number[], n: bigint) { for (let i = 7; i >= 0; i--) out.push(Number((n >> BigInt(i * 8)) & 0xffn)); }

function writeInt(out: number[], v: bigint) {
  if (v >= 0n) {
    if (v < 128n) out.push(Number(v));
    else if (v < 0x100n) out.push(0xcc, Number(v));
    else if (v < 0x10000n) { out.push(0xcd); u16(out, Number(v)); }
    else if (v < 0x100000000n) { out.push(0xce); u32(out, Number(v)); }
    else if (v < 0x10000000000000000n) { out.push(0xcf); u64(out, v); }
    else throw new Error('integer too large for msgpack');
  } else {
    if (v >= -32n) out.push(Number(v) & 0xff);
    else if (v >= -128n) out.push(0xd0, Number(v) & 0xff);
    else if (v >= -32768n) { out.push(0xd1); u16(out, Number(v) & 0xffff); }
    else if (v >= -2147483648n) { out.push(0xd2); u32(out, Number(v) >>> 0); }
    else if (v >= -9223372036854775808n) { out.push(0xd3); u64(out, BigInt.asUintN(64, v)); }
    else throw new Error('integer too small for msgpack');
  }
}

function write(out: number[], v: Packable | undefined): void {
  if (v === null || v === undefined) { out.push(0xc0); return; }
  if (typeof v === 'boolean') { out.push(v ? 0xc3 : 0xc2); return; }
  if (typeof v === 'bigint') { writeInt(out, v); return; }
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) throw new Error('msgpackEncode: floats are not supported; send numbers as strings');
    writeInt(out, BigInt(v));
    return;
  }
  if (typeof v === 'string') {
    const b = new TextEncoder().encode(v);
    if (b.length < 32) out.push(0xa0 | b.length);
    else if (b.length < 0x100) out.push(0xd9, b.length);
    else if (b.length < 0x10000) { out.push(0xda); u16(out, b.length); }
    else { out.push(0xdb); u32(out, b.length); }
    for (const x of b) out.push(x);
    return;
  }
  if (Array.isArray(v)) {
    if (v.length < 16) out.push(0x90 | v.length);
    else if (v.length < 0x10000) { out.push(0xdc); u16(out, v.length); }
    else { out.push(0xdd); u32(out, v.length); }
    for (const x of v) write(out, x);
    return;
  }
  const entries = Object.entries(v).filter(([, x]) => x !== undefined);
  if (entries.length < 16) out.push(0x80 | entries.length);
  else if (entries.length < 0x10000) { out.push(0xde); u16(out, entries.length); }
  else { out.push(0xdf); u32(out, entries.length); }
  for (const [k, x] of entries) { write(out, k); write(out, x); }
}
