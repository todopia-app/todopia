import { describe, expect, it } from "vitest";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { AttachmentKind, EntityKind, Op, RejectCode, UploadState } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeEngine } from "../../../test/commands-fixtures";
import { attachment } from "../../../test/sync-fixtures";
import {
  attachmentRefs,
  KIND_AUDIO,
  KIND_FILE,
  KIND_IMAGE,
  ENTITY_ATTACHMENT,
  OP_CREATE,
  REJECT_QUOTA,
  UPLOAD_READY,
  classify,
  fits,
  formatSize,
  markdownFor,
  parseRefTarget,
  usage,
} from "./attachment";
import { createAttachment } from "./attachment-create";

const ID = "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d";
const HOUR = 3_600_000;
const NOW = Date.parse("2026-11-18T12:00:00Z");

describe("the numeric enum values (typed by their member; checked here too)", () => {
  it("equal the pb enums", () => {
    expect([KIND_IMAGE, KIND_AUDIO, KIND_FILE]).toEqual([AttachmentKind.IMAGE, AttachmentKind.AUDIO, AttachmentKind.FILE]);
    expect([UPLOAD_READY, ENTITY_ATTACHMENT, OP_CREATE, REJECT_QUOTA]).toEqual([UploadState.READY, EntityKind.ATTACHMENT, Op.CREATE, RejectCode.QUOTA_EXCEEDED]);
  });
});

describe("markdownFor", () => {
  it("writes an image as an image and a voice note or file as a link", () => {
    expect(markdownFor({ id: ID, name: "shot.png", kind: AttachmentKind.IMAGE })).toBe(`![shot.png](att:${ID})`);
    expect(markdownFor({ id: ID, name: "Voice note · 0:42", kind: AttachmentKind.AUDIO })).toBe(`[Voice note · 0:42](att:${ID})`);
    expect(markdownFor({ id: ID, name: "a.pdf", kind: AttachmentKind.FILE })).toBe(`[a.pdf](att:${ID})`);
  });

  it("writes the size as ?w= on an image only", () => {
    expect(markdownFor({ id: ID, name: "s.png", kind: AttachmentKind.IMAGE }, 50)).toBe(`![s.png](att:${ID}?w=50)`);
    expect(markdownFor({ id: ID, name: "a.pdf", kind: AttachmentKind.FILE }, 50)).toBe(`[a.pdf](att:${ID})`);
  });

  it("escapes brackets and backslashes in the name and flattens newlines", () => {
    expect(markdownFor({ id: ID, name: "a ] b [c] (d).png", kind: AttachmentKind.IMAGE })).toBe(`![a \\] b \\[c\\] (d).png](att:${ID})`);
    expect(markdownFor({ id: ID, name: "x\\y](z", kind: AttachmentKind.FILE })).toBe(`[x\\\\y\\](z](att:${ID})`);
    expect(markdownFor({ id: ID, name: "one\ntwo\r\nthree", kind: AttachmentKind.FILE })).toBe(`[one two three](att:${ID})`);
  });

  it("escapes the punctuation that would start inline syntax in link text", () => {
    expect(markdownFor({ id: ID, name: "*draft*_v2_.pdf", kind: AttachmentKind.FILE })).toBe(`[\\*draft\\*\\_v2\\_.pdf](att:${ID})`);
    expect(markdownFor({ id: ID, name: "a`b`&amp;<x>~s~.png", kind: AttachmentKind.IMAGE })).toBe("![a\\`b\\`\\&amp;\\<x>\\~s\\~.png](att:" + ID + ")");
  });

  it("round-trips through the scan: an odd name never hides or adds a reference", () => {
    const name = '😀 "quoted" [x](att:01937c20-1111-7222-8333-444455556666) \\';
    // a name that itself contains a reference counts (over-counting only keeps a file alive), the id is first
    expect(attachmentRefs(markdownFor({ id: ID, name: "😀 \"q\" ](", kind: AttachmentKind.IMAGE }))).toEqual([ID]);
    expect(attachmentRefs(markdownFor({ id: ID, name, kind: AttachmentKind.FILE }))).toContain(ID);
  });
});

describe("parseRefTarget", () => {
  it("reads att:<id>", () => expect(parseRefTarget(`att:${ID}`)).toEqual({ id: ID }));
  it("reads ?w= 20 to 100", () => {
    expect(parseRefTarget(`att:${ID}?w=20`)).toEqual({ id: ID, width: 20 });
    expect(parseRefTarget(`att:${ID}?w=50`)).toEqual({ id: ID, width: 50 });
    expect(parseRefTarget(`att:${ID}?w=100`)).toEqual({ id: ID, width: 100 });
  });
  it("ignores an out-of-range or malformed width: still a reference", () => {
    for (const w of ["19", "101", "0", "-5", "5x", "", "50.5", "050", "9999"]) {
      expect(parseRefTarget(`att:${ID}?w=${w}`)).toEqual({ id: ID });
    }
    expect(parseRefTarget(`att:${ID}?h=50`)).toEqual({ id: ID });
    expect(parseRefTarget(`att:${ID}#frag`)).toEqual({ id: ID });
    expect(parseRefTarget(`att:${ID}?w=50&x=1`)).toEqual({ id: ID });
  });
  it("is null for anything that is not a canonical att: target", () => {
    expect(parseRefTarget(`att:${ID.toUpperCase()}`)).toBeNull();
    expect(parseRefTarget(`ATT:${ID}`)).toBeNull();
    expect(parseRefTarget(`att:${ID.slice(1)}`)).toBeNull();
    expect(parseRefTarget(`att:${ID.replaceAll("-", "")}`)).toBeNull();
    expect(parseRefTarget(`https://example.com/att:${ID}`)).toBeNull();
    expect(parseRefTarget(` att:${ID}`)).toBeNull();
    expect(parseRefTarget("att:")).toBeNull();
    expect(parseRefTarget("")).toBeNull();
  });
});

describe("classify", () => {
  const f = (type: string, name = "f", size = 10) => classify({ type, name, size });
  it("a png is an image with a preview", () => expect(f("image/png", "a.png")).toEqual({ kind: AttachmentKind.IMAGE, preview: true, mime: "image/png" }));
  it("the other rasters are images; heic is decided at decode", () => {
    for (const t of ["image/jpeg", "image/webp", "image/gif", "image/avif", "image/bmp", "image/heic", "image/heif"]) {
      expect(f(t)).toMatchObject({ kind: AttachmentKind.IMAGE, preview: true, mime: t });
    }
  });
  it("svg is a file card", () => expect(f("image/svg+xml", "a.svg")).toEqual({ kind: AttachmentKind.FILE, preview: false, mime: "image/svg+xml" }));
  it("an image type this build cannot decode is a file", () => expect(f("image/tiff")).toMatchObject({ kind: AttachmentKind.FILE, preview: false }));
  it("no type is application/octet-stream, a file", () => expect(f("", "x.bin")).toEqual({ kind: AttachmentKind.FILE, preview: false, mime: "application/octet-stream" }));
  it("no type but a known image extension reads as that image (browsers leave heic untyped)", () => {
    expect(f("", "IMG_1.HEIC")).toEqual({ kind: AttachmentKind.IMAGE, preview: true, mime: "image/heic" });
    expect(f("", "a.png")).toMatchObject({ kind: AttachmentKind.IMAGE, mime: "image/png" });
  });
  it("audio is audio, parameters kept", () => {
    expect(f("audio/mpeg", "a.mp3")).toEqual({ kind: AttachmentKind.AUDIO, preview: false, mime: "audio/mpeg" });
    expect(f("audio/webm;codecs=opus")).toEqual({ kind: AttachmentKind.AUDIO, preview: false, mime: "audio/webm;codecs=opus" });
  });
  it("anything else is a file; the type is lower-cased", () => {
    expect(f("application/pdf", "a.pdf")).toEqual({ kind: AttachmentKind.FILE, preview: false, mime: "application/pdf" });
    expect(f("Application/PDF")).toMatchObject({ mime: "application/pdf" });
    expect(f("video/mp4")).toMatchObject({ kind: AttachmentKind.FILE });
  });
  it("a type the server would refuse is application/octet-stream", () => {
    expect(f("nonsense")).toMatchObject({ mime: "application/octet-stream", kind: AttachmentKind.FILE });
    expect(f("image/" + "x".repeat(130))).toMatchObject({ mime: "application/octet-stream", kind: AttachmentKind.FILE });
    expect(f("text/é")).toMatchObject({ mime: "application/octet-stream" });
  });
  it("a name without a dot has no extension (Task 7 ruling)", () => {
    expect(f("", "png")).toEqual({ kind: AttachmentKind.FILE, preview: false, mime: "application/octet-stream" });
    expect(f("", "jpeg")).toMatchObject({ mime: "application/octet-stream" });
    expect(f("", ".png")).toMatchObject({ mime: "image/png" }); // a dot file's suffix is still its extension
  });
  it("parameters the server's ParseMediaType would refuse are dropped; the type stays (Task 7 ruling)", () => {
    expect(f("text/plain; charset=utf-8")).toMatchObject({ mime: "text/plain; charset=utf-8" });
    expect(f('text/plain;name="a b.txt"')).toMatchObject({ mime: 'text/plain;name="a b.txt"' });
    expect(f("audio/webm;codecs=opus;rate=48000")).toMatchObject({ kind: AttachmentKind.AUDIO, mime: "audio/webm;codecs=opus;rate=48000" });
    expect(f("text/plain;")).toMatchObject({ mime: "text/plain" });
    expect(f("text/plain; ")).toMatchObject({ mime: "text/plain" });
    expect(f("text/plain;charset")).toMatchObject({ mime: "text/plain" });
    expect(f("text/plain;=utf-8")).toMatchObject({ mime: "text/plain" });
    expect(f("text/plain;a=b;a=c")).toMatchObject({ mime: "text/plain" }); // a duplicate parameter
    expect(f('text/plain;a="unterminated')).toMatchObject({ mime: "text/plain" });
    expect(f("text/plain;a=b c")).toMatchObject({ mime: "text/plain" });
    expect(f("audio/webm;codecs")).toMatchObject({ kind: AttachmentKind.AUDIO, mime: "audio/webm" });
  });
  it("a type that is not type/subtype syntax is application/octet-stream, whatever its parameters", () => {
    expect(f("image /png")).toMatchObject({ mime: "application/octet-stream" });
    expect(f("image/png extra;a=b")).toMatchObject({ mime: "application/octet-stream" });
    expect(f("/png")).toMatchObject({ mime: "application/octet-stream" });
    expect(f(";a=b")).toMatchObject({ mime: "application/octet-stream" });
  });
});

describe("usage and fits (A6)", () => {
  const row = (id: string, over: Parameters<typeof attachment>[1]) => attachment(id, { createdAt: timestampFromMs(NOW - 3 * 24 * HOUR), ...over });

  it("counts size + preview of referenced rows", () => {
    const e = fakeEngine({ attachments: [row("a", { referenced: true, sizeBytes: 1000n, previewBytes: 50n }), row("b", { referenced: true, sizeBytes: 20n })] });
    expect(usage(e, NOW)).toBe(1070);
  });
  it("counts a never-referenced row created 2 hours ago", () => {
    const e = fakeEngine({ attachments: [row("a", { createdAt: timestampFromMs(NOW - 2 * HOUR), sizeBytes: 500n, previewBytes: 5n })] });
    expect(usage(e, NOW)).toBe(505);
  });
  it("does not count one created 2 days ago, nor one that lost its reference", () => {
    const e = fakeEngine({
      attachments: [row("old", { createdAt: timestampFromMs(NOW - 48 * HOUR), sizeBytes: 500n }), row("lost", { referenced: false, sizeBytes: 900n })],
    });
    expect(usage(e, NOW)).toBe(0);
  });
  it("the fresh window is 24 hours", () => {
    const at = (h: number) => fakeEngine({ attachments: [row("a", { createdAt: timestampFromMs(NOW - h * HOUR), sizeBytes: 10n })] });
    expect(usage(at(23.9), NOW)).toBe(10);
    expect(usage(at(24), NOW)).toBe(0);
  });
  it("counts a pending client row (no createdAt yet) as fresh", () => {
    const e = fakeEngine({ attachments: [attachment("p", { sizeBytes: 7n })] });
    expect(usage(e, NOW)).toBe(7);
  });
  it("fits: usage + bytes within the quota", () => {
    const e = fakeEngine({ attachments: [row("a", { referenced: true, sizeBytes: 900n })] });
    expect(fits(e, 100, 1000, NOW)).toBe(true);
    expect(fits(e, 101, 1000, NOW)).toBe(false);
    expect(fits(fakeEngine(), 1000, 1000, NOW)).toBe(true);
    expect(fits(fakeEngine(), 1001, 1000, NOW)).toBe(false);
  });
});

describe("createAttachment", () => {
  it("is a CREATE with the client's fields masked, nothing the server writes", () => {
    const m = createAttachment({ id: ID, taskId: "t1", kind: AttachmentKind.IMAGE, name: "s.png", mime: "image/png", sizeBytes: 1234 });
    expect(m.entity).toBe(EntityKind.ATTACHMENT);
    expect(m.op).toBe(Op.CREATE);
    expect(m.id).toBe(ID);
    expect(m.clientMutId).toBe("");
    expect(m.patch.case).toBe("attachment");
    const v = m.patch.value!;
    expect(v).toMatchObject({ id: ID, taskId: "t1", kind: AttachmentKind.IMAGE, name: "s.png", mime: "image/png", sizeBytes: 1234n });
    expect([...m.mask!.paths].sort()).toEqual(["kind", "mime", "name", "size_bytes", "task_id"]);
  });
  it("an audio note carries its duration and waveform", () => {
    const waveform = new Uint8Array(48).fill(7);
    const m = createAttachment({ id: ID, taskId: "t1", kind: AttachmentKind.AUDIO, name: "Voice", mime: "audio/webm;codecs=opus", sizeBytes: 9, durationMs: 42_000, waveform });
    expect([...m.mask!.paths].sort()).toEqual(["duration_ms", "kind", "mime", "name", "size_bytes", "task_id", "waveform"]);
    const v = m.patch.value as { durationMs: number; waveform: Uint8Array };
    expect(v.durationMs).toBe(42_000);
    expect([...v.waveform]).toEqual([...waveform]);
  });
});

describe("formatSize", () => {
  it("writes binary units, GB from 1000 MB, one decimal under 10", () => {
    expect([0, 512, 999, 1000].map(formatSize)).toEqual(["0 B", "512 B", "999 B", "1 KB"]);
    expect([12 * 1024, 1.2 * 1024 * 1024, 120 * 1024 * 1024].map(formatSize)).toEqual(["12 KB", "1.2 MB", "120 MB"]);
    expect([1000 * 1024 * 1024, 1024 ** 3, 10 * 1024 ** 3].map(formatSize)).toEqual(["0.98 GB", "1 GB", "10 GB"]);
  });
});
