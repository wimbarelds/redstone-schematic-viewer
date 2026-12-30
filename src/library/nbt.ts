// Writes NBT, the format that Minecraft and its mods keep their data in.

/** A number of another type than the usual whole number. */
class Sized {
  constructor(
    readonly type: 1 | 5 | 6,
    readonly value: number,
  ) {}
}
export const byte = (value: number) => new Sized(1, value);
export const float = (value: number) => new Sized(5, value);
export const double = (value: number) => new Sized(6, value);

/** A plain number is an int, and a bigint a long. */
export type Nbt = number | bigint | string | Sized | Int32Array | BigInt64Array | Nbt[] | Compound;
export interface Compound {
  /** What is undefined is left out. */
  [name: string]: Nbt | undefined;
}

function typeOf(value: Nbt): number {
  if (typeof value === "number") return 3;
  if (typeof value === "bigint") return 4;
  if (typeof value === "string") return 8;
  if (value instanceof Sized) return value.type;
  if (value instanceof Int32Array) return 11;
  if (value instanceof BigInt64Array) return 12;
  return Array.isArray(value) ? 9 : 10;
}

/** Java writes text as UTF-8, except that it does so for each half of an emoji by itself. */
function encode(text: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 0 && code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
  }
  return bytes;
}

/** The bytes of a whole file, not compressed yet. */
export function writeNbt(root: Compound): Uint8Array<ArrayBuffer> {
  let view = new DataView(new ArrayBuffer(1 << 16));
  let length = 0;
  /** Makes room for this many bytes, and gives the place where they go. */
  const room = (size: number) => {
    const start = length;
    length += size;
    if (length > view.byteLength) {
      const larger = new Uint8Array(Math.max(length, view.byteLength * 2));
      larger.set(new Uint8Array(view.buffer, 0, start));
      view = new DataView(larger.buffer);
    }
    return start;
  };
  const u8 = (value: number) => {
    const at = room(1);
    view.setUint8(at, value);
  };
  const i32 = (value: number) => {
    const at = room(4);
    view.setInt32(at, value);
  };
  const i64 = (value: bigint) => {
    const at = room(8);
    view.setBigInt64(at, value);
  };
  const text = (value: string) => {
    const bytes = encode(value);
    if (bytes.length > 0xffff) throw new Error("This text is too long for a Minecraft file.");
    const at = room(2 + bytes.length);
    view.setUint16(at, bytes.length);
    new Uint8Array(view.buffer).set(bytes, at + 2);
  };
  const write = (value: Nbt) => {
    if (typeof value === "number") return i32(value);
    if (typeof value === "bigint") return i64(value);
    if (typeof value === "string") return text(value);
    if (value instanceof Sized) {
      if (value.type === 1) return u8(value.value & 0xff);
      const at = room(value.type === 5 ? 4 : 8);
      if (value.type === 5) view.setFloat32(at, value.value);
      else view.setFloat64(at, value.value);
      return;
    }
    if (value instanceof Int32Array) {
      i32(value.length);
      return value.forEach(i32);
    }
    if (value instanceof BigInt64Array) {
      i32(value.length);
      return value.forEach(i64);
    }
    if (Array.isArray(value)) {
      u8(value.length ? typeOf(value[0]!) : 0);
      i32(value.length);
      return value.forEach(write);
    }
    for (const [name, part] of Object.entries(value)) {
      if (part === undefined) continue;
      u8(typeOf(part));
      text(name);
      write(part);
    }
    u8(0);
  };
  u8(10);
  text("");
  write(root);
  return new Uint8Array(view.buffer as ArrayBuffer, 0, length);
}

export async function gzip(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const zipped = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(zipped).arrayBuffer());
}
