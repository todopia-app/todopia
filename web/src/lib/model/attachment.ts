import type { AttachmentKind, EntityKind, Op, RejectCode, UploadState } from "../core/pb/todopia/sync/v1/entities_pb";
import { formatNumber, t } from "../core/i18n";
import type { SyncEngine } from "../sync";

// Attachments (M5d spec §4, §6.1, ADR 0022): the pure part. The references a description holds,
// the markdown that makes one, the kind of a file, the quota estimate and the CREATE mutation.
// Mirrors `server/internal/planner/attachment` (Refs, ValidMime) and
// `server/internal/sync/entity/attachment.go` (the create-only mask, in `attachment-create.ts`).
// Attachments are never trashed and a client never updates one. Only the lazy attachments chunks use
// this module (a lazy chunk's import of a shell module's export would put the whole module in the
// shell's `ui` chunk), and `attachment-create.ts`, which the shell reaches only through
// `ctx.attachments.mutation`.

// The values of the pb enums the lazy attachment modules compare with, as numbers typed by their enum
// member (a renumbering fails to compile): importing an enum's value from `entities_pb`, a shell
// module, would put that enum's code in the shell's chunk, and every value a lazy chunk imports from
// the shell is one more export of the shell's shared chunk (R-S1).
export const KIND_IMAGE: AttachmentKind.IMAGE = 1;
export const KIND_AUDIO: AttachmentKind.AUDIO = 2;
export const KIND_FILE: AttachmentKind.FILE = 3;
export const UPLOAD_READY: UploadState.READY = 2;
export const ENTITY_ATTACHMENT: EntityKind.ATTACHMENT = 6;
export const OP_CREATE: Op.CREATE = 1;
export const REJECT_QUOTA: RejectCode.QUOTA_EXCEEDED = 9;

const PREFIX = "att:";
const UUID_LEN = 36;
const CANONICAL = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The smallest and largest `?w=` of a sized image, in per cent of the text column (A39). */
const WIDTH_MIN = 20;
const WIDTH_MAX = 100;

/** The target of a reference: the attachment id and, on an image, its width in per cent. */
export interface AttRef {
  id: string;
  width?: number;
}

/**
 * The attachments a description refers to: every `att:` followed by a canonical lowercase UUID,
 * wherever it stands (code spans and fences included: over-counting only keeps a file alive, A3),
 * unique, in order of first occurrence. What follows the UUID (`?w=50`, `)`) is not part of it;
 * upper case is not a reference. Shares `proto/testdata/attachments/refs.json` with the server's
 * `attachment.Refs`.
 */
export function attachmentRefs(md: string): string[] {
  const out: string[] = [];
  for (let i = 0; ; ) {
    const j = md.indexOf(PREFIX, i);
    if (j < 0) return out;
    const start = j + PREFIX.length;
    i = start;
    const id = md.slice(start, start + UUID_LEN);
    if (!CANONICAL.test(id)) continue;
    if (!out.includes(id)) out.push(id);
    i = start + UUID_LEN;
  }
}

/**
 * Reads the target of a link or image, `att:<uuid>[?w=n]`; null for anything else (an ordinary URL,
 * upper case, a short or braced id). A width outside 20-100, or anything else after the id, is
 * ignored: the target is still a reference, shown at its default size (R-P1).
 */
export function parseRefTarget(href: string): AttRef | null {
  if (!href.startsWith(PREFIX)) return null;
  const id = href.slice(PREFIX.length, PREFIX.length + UUID_LEN);
  if (!CANONICAL.test(id)) return null;
  const w = /^\?w=([1-9]\d{0,2})$/.exec(href.slice(PREFIX.length + UUID_LEN));
  const width = w === null ? NaN : Number(w[1]);
  return width >= WIDTH_MIN && width <= WIDTH_MAX ? { id, width } : { id };
}

/**
 * A name as markdown link text that reads back as the same name (CommonMark, GFM): a line break a
 * space (the text stays one line); `\`, `[`, `]` and the punctuation that would start inline syntax
 * in link text (`` ` `` code, `*` `_` emphasis, `~` strikethrough, `<` HTML or an autolink, `&` an
 * entity) backslash-escaped (Task 8 ruling).
 */
function escapeName(name: string): string {
  return name.replace(/\r\n|[\r\n]/g, " ").replace(/[\\[\]`*_~<&]/g, "\\$&");
}

/**
 * The markdown of a reference (A4): an image `![name](att:id)` or `![name](att:id?w=n)`, a voice
 * note or a file `[name](att:id)`. `width` applies to an image only.
 */
export function markdownFor(a: { id: string; name: string; kind: AttachmentKind }, width?: number): string {
  const image = a.kind === KIND_IMAGE;
  const size = image && width !== undefined ? `?w=${width}` : "";
  return `${image ? "!" : ""}[${escapeName(a.name)}](${PREFIX}${a.id}${size})`;
}

// Raster types the client tries to preview (A14); HEIC is decided at decode, where it is supported.
const RASTER = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "image/bmp", "image/heic", "image/heif"]);
// Browsers leave `File.type` empty for some of these (HEIC on most desktops).
const IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  bmp: "image/bmp",
  heic: "image/heic",
  heif: "image/heif",
};
const OCTET_STREAM = "application/octet-stream";
const MAX_MIME = 127;
// type/subtype of RFC 6838 restricted names: what `planner/attachment.ValidMime` accepts before the parameters.
const BASE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;
// One `;`-led parameter as Go's `mime.ParseMediaType` reads it: a token, `=`, a token or a quoted string.
const PARAM = / *([!#$%&'*+.^_`|~0-9a-z-]+) *= *(?:[!#$%&'*+.^_`|~0-9a-z-]+|"(?:[^"\\]|\\[\x20-\x7e])*")/y;

/**
 * A lower-cased type as the server's `ValidMime` accepts it (Task 7 ruling): a base that is not
 * `type/subtype` syntax is `application/octet-stream`; parameters that do not all parse as
 * `token=value` (none, an empty one, a duplicate name, a stray character) are dropped.
 */
function normalizeMime(m: string): string {
  const cut = m.indexOf(";");
  const base = cut < 0 ? m : m.slice(0, cut);
  if (base.length > MAX_MIME || !BASE.test(base)) return OCTET_STREAM;
  if (cut < 0 || m.length > MAX_MIME || /[^\x20-\x7e]/.test(m)) return base;
  const names = new Set<string>();
  for (let at = cut; at < m.length; ) {
    if (m[at] !== ";") return base;
    PARAM.lastIndex = at + 1;
    const p = PARAM.exec(m);
    if (p === null || names.has(p[1]!)) return base;
    names.add(p[1]!);
    at = PARAM.lastIndex;
  }
  return m;
}

/** What a file becomes: its kind, whether a preview is due, and the mime to store. */
export interface Classified {
  kind: AttachmentKind;
  preview: boolean;
  mime: string;
}

/**
 * Classifies a file (A14): a raster image is an image with a preview; SVG and any other image type
 * a file card; `audio/*` audio; the rest a file. A missing type reads from the name's extension (the
 * part after its last dot; none without a dot) for the images, else is `application/octet-stream`;
 * the type is then normalized as the server's `ValidMime` wants it (`normalizeMime`).
 */
export function classify(f: { type: string; name: string; size: number }): Classified {
  let mime = f.type.trim().toLowerCase();
  const dot = f.name.lastIndexOf(".");
  if (mime === "") mime = (dot < 0 ? undefined : IMAGE_EXTENSIONS[f.name.slice(dot + 1).toLowerCase()]) ?? OCTET_STREAM;
  mime = normalizeMime(mime);
  const base = mime.split(";", 1)[0]!;
  if (RASTER.has(base)) return { kind: KIND_IMAGE, preview: true, mime };
  if (base.startsWith("audio/")) return { kind: KIND_AUDIO, preview: false, mime };
  return { kind: KIND_FILE, preview: false, mime };
}

/** The span in which a never-referenced attachment counts against the quota (A6): one day. */
const FRESH_MS = 24 * 3_600_000;

/**
 * The client's estimate of the space in use (A6): `size + preview` of every row that is referenced,
 * or that was never referenced and is under a day old. The rows carry no `unreferenced_since`, so a
 * row that lost its reference within its first day counts until that day ends: a small
 * over-estimate, the server is the authority. A row without `createdAt` (a local CREATE not
 * confirmed yet) is fresh. O(attachments), no description scan.
 */
export function usage(engine: Pick<SyncEngine, "attachments">, now: number): number {
  let sum = 0;
  for (const a of engine.attachments()) {
    // `timestampMs` inlined (the same arithmetic): one import fewer from the shell's shared chunk.
    const fresh = a.createdAt === undefined || now - (Number(a.createdAt.seconds) * 1000 + Math.round(a.createdAt.nanos / 1e6)) < FRESH_MS;
    if (a.referenced || fresh) sum += Number(a.sizeBytes) + Number(a.previewBytes);
  }
  return sum;
}

/** Whether `bytes` more fit under `quota` (what the server checks at the CREATE, against `size_bytes`). */
export function fits(engine: Pick<SyncEngine, "attachments">, bytes: number, quota: number, now: number): boolean {
  return usage(engine, now) + bytes <= quota;
}

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

/**
 * A size as text: "0.98 GB", "120 MB", "1.2 MB", "12 KB", "512 B" (binary units; GB from 1000 MB; two decimals in GB,
 * one under 10 in MB and KB). The number and the unit in the UI language ("1,2 МБ", localization spec §6.5).
 */
export function formatSize(n: number): string {
  const amount = (v: number, digits: number) => formatNumber(+v.toFixed(digits));
  if (n >= 1000 * MB) return t("{n} GB", { n: amount(n / GB, 2) });
  if (n >= 1000 * KB) return t("{n} MB", { n: amount(n / MB, n < 10 * MB ? 1 : 0) });
  if (n >= 1000) return t("{n} KB", { n: amount(n / KB, n < 10 * KB ? 1 : 0) });
  return t("{n} B", { n: amount(n, 0) });
}
