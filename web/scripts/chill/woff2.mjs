// Cuts a woff2 font down to some letters, without a tool beside Node: a woff2 file is a list of tables and one Brotli stream, and
// its outlines (`glyf`, in the form the format gives them) are seven streams read glyph by glyph. Every glyph keeps its number, so the
// other tables stay as they are; the outlines of the unused are left out. Kerning, ligatures and vertical writing go: the
// headlines they are cut for (`letters.mjs`) need none. https://www.w3.org/TR/WOFF2/
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";

const KNOWN = ["cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep", "CFF ", "VORG", "EBDT", "EBLC", "gasp", "hdmx", "kern", "LTSH", "PCLT", "VDMX", "vhea", "vmtx", "BASE", "GDEF", "GPOS", "GSUB", "EBSC", "JSTF", "MATH", "CBDT", "CBLC", "COLR", "CPAL", "SVG ", "sbix", "acnt", "avar", "bdat", "bloc", "bsln", "cvar", "fdsc", "feat", "fmtx", "fvar", "gvar", "hsty", "just", "lcar", "mort", "morx", "opbd", "prop", "trak", "Zapf", "Silf", "Glat", "Gloc", "Feat", "Sill"];
const KEPT = new Set(["cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep", "gasp"]);

/** Bytes read one after another. */
function reader(bytes) {
  let at = 0;
  const u8 = () => bytes[at++];
  const u16 = () => (u8() << 8) | u8();
  return {
    u8,
    u16,
    u32: () => u16() * 65536 + u16(),
    /** The format's short numbers: 255UInt16 and UIntBase128. */
    short() {
      const code = u8();
      return code === 253 ? u16() : code === 254 ? 506 + u8() : code === 255 ? 253 + u8() : code;
    },
    long() {
      let value = 0;
      for (;;) {
        const byte = u8();
        value = value * 128 + (byte & 127);
        if (byte < 128) return value;
      }
    },
    take: (count) => bytes.subarray(at, (at += count)),
    get at() {
      return at;
    },
  };
}
const u16 = (...values) => Buffer.from(values.flatMap((value) => [(value >> 8) & 255, value & 255]));
const u32 = (value) => u16(Math.floor(value / 65536), value % 65536);
const long = (value) => {
  const parts = [value % 128];
  while ((value = Math.floor(value / 128)) > 0) parts.unshift((value % 128) + 128);
  return Buffer.from(parts);
};

function unpack(file) {
  const r = reader(file);
  if (r.take(4).toString("latin1") !== "wOF2") throw new Error("not a woff2 file");
  const flavour = r.take(4);
  r.u32();
  const count = r.u16();
  r.u16();
  r.u32();
  const packed = r.u32();
  r.take(24);
  const list = Array.from({ length: count }, () => {
    const flags = r.u8();
    const tag = (flags & 63) === 63 ? r.take(4).toString("latin1") : KNOWN[flags & 63];
    const version = flags >> 6;
    const original = r.long();
    const isPacked = tag === "glyf" || tag === "loca" ? version !== 3 : version !== 0;
    return { tag, version, original, isPacked, length: isPacked ? r.long() : original };
  });
  const stream = reader(brotliDecompressSync(r.take(packed)));
  return { flavour, tables: list.map((table) => ({ ...table, data: stream.take(table.length) })) };
}

/** Letter → glyph. */
function readLetters(cmap) {
  const letters = new Map();
  const count = cmap.readUInt16BE(2);
  for (let i = 0; i < count; i++) {
    const at = cmap.readUInt32BE(8 + i * 8);
    const format = cmap.readUInt16BE(at);
    if (format === 4) {
      const segments = cmap.readUInt16BE(at + 6) / 2;
      const of = (part, j) => cmap.readUInt16BE(at + 14 + part * segments * 2 + (part > 0 ? 2 : 0) + j * 2);
      for (let j = 0; j < segments; j++) {
        const [end, start, delta, offset] = [of(0, j), of(1, j), of(2, j), of(3, j)];
        for (let code = start; code <= end && code !== 0xffff; code++) {
          const glyph = offset === 0 ? code + delta : cmap.readUInt16BE(at + 16 + 6 * segments + j * 2 + offset + (code - start) * 2);
          if (glyph !== 0) letters.set(code, (offset === 0 ? glyph : glyph + delta) & 0xffff);
        }
      }
    } else if (format === 12) {
      const groups = cmap.readUInt32BE(at + 12);
      for (let j = 0; j < groups; j++) {
        const [start, end, glyph] = [0, 4, 8].map((more) => cmap.readUInt32BE(at + 16 + j * 12 + more));
        for (let code = start; code <= end; code++) letters.set(code, glyph + code - start);
      }
    }
  }
  return letters;
}
/** The letters a font has. */
export const lettersOf = (file) => new Set(readLetters(unpack(file).tables.find(({ tag }) => tag === "cmap").data).keys());

function writeLetters(letters) {
  const groups = [...letters].sort(([a], [b]) => a - b).map(([code, glyph]) => Buffer.concat([u32(code), u32(code), u32(glyph)]));
  return Buffer.concat([u16(0, 1, 3, 10), u32(12), u16(12, 0), u32(16 + groups.length * 12), u32(0), u32(groups.length), ...groups]);
}

/** The outlines: `wanted` says of a glyph whether it stays; what a composed one is made of stays with it. */
function cutOutlines(data, wanted) {
  const head = reader(data);
  const start = head.take(8);
  const glyphs = start.readUInt16BE(4);
  const sizes = Array.from({ length: 7 }, () => head.u32());
  const [contours, points, flags, outlines, composed, boxes, hints] = sizes.map((size) => reader(head.take(size)));
  const overlap = (start.readUInt16BE(2) & 1) === 1 ? head.take((glyphs + 7) >> 3) : Buffer.alloc(0);
  const hasBox = boxes.take(((glyphs + 31) >> 5) << 2);
  const all = [];
  for (let glyph = 0; glyph < glyphs; glyph++) {
    const count = contours.u16();
    const one = { count, points: [], flags: [], outlines: [], composed: [], hints: [], box: [], parts: [] };
    if (count === 0xffff) {
      const from = composed.at;
      const more = [];
      let isLast = false;
      let hasHints = false;
      while (!isLast) {
        const flag = composed.u16();
        one.parts.push(composed.u16());
        const size = (flag & 1 ? 4 : 2) + (flag & 8 ? 2 : flag & 64 ? 4 : flag & 128 ? 8 : 0);
        more.push(u16(flag, one.parts.at(-1)), composed.take(size));
        hasHints ||= (flag & 256) !== 0;
        isLast = (flag & 32) === 0;
      }
      if (composed.at - from !== more.reduce((sum, { length }) => sum + length, 0)) throw new Error("a composed glyph was read wrongly");
      one.composed = more;
      if (hasHints) {
        const size = outlines.short();
        one.outlines = [Buffer.from([253]), u16(size)];
        one.hints = [hints.take(size)];
      }
    } else if (count > 0) {
      let total = 0;
      for (let i = 0; i < count; i++) {
        const own = points.short();
        one.points.push(Buffer.from([253]), u16(own));
        total += own;
      }
      const own = flags.take(total);
      one.flags = [own];
      const bytes = own.reduce((sum, flag) => sum + ((flag & 127) < 84 ? 1 : (flag & 127) < 120 ? 2 : (flag & 127) < 124 ? 3 : 4), 0);
      one.outlines = [outlines.take(bytes)];
      const size = outlines.short();
      one.outlines.push(Buffer.from([253]), u16(size));
      one.hints = [hints.take(size)];
    }
    if (hasBox[glyph >> 3] & (128 >> (glyph & 7))) one.box = [boxes.take(8)];
    all.push(one);
  }
  const stay = new Set();
  const keep = (glyph) => {
    if (stay.has(glyph)) return;
    stay.add(glyph);
    all[glyph].parts.forEach(keep);
  };
  keep(0);
  for (const glyph of wanted) keep(glyph);
  const bits = Buffer.alloc(hasBox.length);
  const out = { contours: [], points: [], flags: [], outlines: [], composed: [], boxes: [bits], hints: [] };
  all.forEach((one, glyph) => {
    const stays = stay.has(glyph);
    out.contours.push(u16(stays ? one.count : 0));
    if (!stays) return;
    for (const part of ["points", "flags", "outlines", "composed", "hints"]) out[part].push(...one[part]);
    if (one.box.length === 0) return;
    bits[glyph >> 3] |= 128 >> (glyph & 7);
    out.boxes.push(...one.box);
  });
  const streams = ["contours", "points", "flags", "outlines", "composed", "boxes", "hints"].map((part) => Buffer.concat(out[part]));
  return { data: Buffer.concat([start, ...streams.map(({ length }) => u32(length)), ...streams, overlap]), stay };
}

/** The font with no other letters than those of `text`; one it does not have is told to `onmissing`. */
export function cutFont(file, text, onmissing = (letter) => console.warn(`no ${letter} in the font`)) {
  const { flavour, tables } = unpack(file);
  const known = readLetters(tables.find(({ tag }) => tag === "cmap").data);
  const letters = new Map();
  for (const letter of new Set(text)) {
    const glyph = known.get(letter.codePointAt(0));
    if (glyph === undefined) onmissing(letter);
    else letters.set(letter.codePointAt(0), glyph);
  }
  const glyf = tables.find(({ tag }) => tag === "glyf");
  if (!glyf?.isPacked) throw new Error("only fonts with packed TrueType outlines");
  const { data, stay } = cutOutlines(glyf.data, letters.values());
  const kept = tables.filter(({ tag }) => KEPT.has(tag)).map((table) => {
    if (table.tag === "glyf") return { ...table, data };
    if (table.tag === "cmap") {
      const cmap = writeLetters(letters);
      return { ...table, data: cmap, original: cmap.length };
    }
    if (table.tag === "hmtx" && !table.isPacked) {
      // The width of a glyph nobody sees says nothing: the last one's for all of them packs to nothing.
      const hmtx = Buffer.from(table.data);
      const wide = tables.find(({ tag }) => tag === "hhea").data.readUInt16BE(34);
      for (let glyph = 0; glyph < wide - 1; glyph++) if (!stay.has(glyph)) hmtx.writeUInt32BE(0, glyph * 4);
      for (let at = wide * 4, glyph = wide; at < hmtx.length; at += 2, glyph++) if (!stay.has(glyph)) hmtx.writeUInt16BE(0, at);
      return { ...table, data: hmtx };
    }
    if (table.tag === "post") {
      // Without the glyphs' names: version 3.
      const post = Buffer.concat([u32(0x00030000), table.data.subarray(4, 32)]);
      return { ...table, data: post, original: 32 };
    }
    return table;
  });
  const list = kept.flatMap(({ tag, version, original, isPacked, data }) => [Buffer.from([(version << 6) | KNOWN.indexOf(tag)]), long(original), ...(isPacked ? [long(data.length)] : [])]);
  const body = Buffer.concat(kept.map(({ data }) => data));
  const packed = brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_FONT, [constants.BROTLI_PARAM_SIZE_HINT]: body.length } });
  const directory = Buffer.concat(list);
  const length = 48 + directory.length + packed.length;
  const whole = 12 + 16 * kept.length + kept.reduce((sum, { original }) => sum + ((original + 3) & ~3), 0);
  const padding = Buffer.alloc((4 - (length % 4)) % 4);
  return Buffer.concat([Buffer.from("wOF2"), flavour, u32(length + padding.length), u16(kept.length, 0), u32(whole), u32(packed.length), u16(1, 0), Buffer.alloc(20), directory, packed, padding]);
}
