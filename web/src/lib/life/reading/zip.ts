import { BookError } from "./types";

// Reads a zip file (EPUB, a packed FB2): the directory at its end, then an entry at a time, inflated by the browser.

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const LOCAL = 0x04034b50;
/** The end record with the longest comment. */
const END_MAX = 22 + 0xffff;
/** No chapter and no picture is larger: what says so is a bomb. */
const LARGEST_ENTRY = 128 * 1024 * 1024;

interface Entry {
  at: number;
  packed: number;
  size: number;
  method: number;
}

export interface Zip {
  readonly names: readonly string[];
  has(name: string): boolean;
  /** Its size once inflated. */
  size(name: string): number;
  /** Rejects with `damaged` when it is not there or does not inflate. */
  bytes(name: string): Promise<Uint8Array<ArrayBuffer>>;
}

const view = async (blob: Blob): Promise<DataView<ArrayBuffer>> => new DataView(await blob.arrayBuffer());

export async function openZip(file: Blob): Promise<Zip> {
  const tailAt = Math.max(0, file.size - END_MAX);
  const tail = await view(file.slice(tailAt));
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== END) end--;
  if (end < 0) throw new BookError("damaged");
  const [count, length, at] = [tail.getUint16(end + 10, true), tail.getUint32(end + 12, true), tail.getUint32(end + 16, true)];
  const list = await view(file.slice(at, at + length));
  if (list.byteLength < length) throw new BookError("damaged");

  const entries = new Map<string, Entry>();
  const utf8 = new TextDecoder();
  for (let n = 0, p = 0; n < count; n++) {
    if (p + 46 > list.byteLength || list.getUint32(p, true) !== ENTRY) throw new BookError("damaged");
    const [nameLength, extra, comment] = [list.getUint16(p + 28, true), list.getUint16(p + 30, true), list.getUint16(p + 32, true)];
    const name = utf8.decode(new Uint8Array(list.buffer, p + 46, Math.min(nameLength, list.byteLength - p - 46)));
    entries.set(name, { at: list.getUint32(p + 42, true), packed: list.getUint32(p + 20, true), size: list.getUint32(p + 24, true), method: list.getUint16(p + 10, true) });
    p += 46 + nameLength + extra + comment;
  }

  return {
    names: [...entries.keys()],
    has: (name) => entries.has(name),
    size: (name) => entries.get(name)?.size ?? 0,
    async bytes(name) {
      const entry = entries.get(name);
      if (!entry || entry.size > LARGEST_ENTRY) throw new BookError("damaged");
      const head = await view(file.slice(entry.at, entry.at + 30));
      if (head.byteLength < 30 || head.getUint32(0, true) !== LOCAL) throw new BookError("damaged");
      const from = entry.at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
      const packed = file.slice(from, from + entry.packed);
      if (entry.method === 0) return new Uint8Array(await packed.arrayBuffer());
      if (entry.method !== 8) throw new BookError("damaged");
      return inflate(packed, entry.size);
    },
  };
}

/** Never more than the directory promised: a file may lie about what is in it. */
async function inflate(packed: Blob, size: number): Promise<Uint8Array<ArrayBuffer>> {
  const out = new Uint8Array(size);
  let at = 0;
  try {
    const reader = packed.stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      if (at + part.value.length > size) throw new RangeError("longer than it says");
      out.set(part.value, at);
      at += part.value.length;
    }
  } catch (cause) {
    throw new BookError("damaged", { cause });
  }
  return out.subarray(0, at);
}
