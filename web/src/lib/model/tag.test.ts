import { describe, expect, it } from "vitest";
import { EntityKind, Op } from "../core/pb/todopia/sync/v1/entities_pb";
import {
  cleanTagName,
  createTag,
  findTagByName,
  liveTags,
  liveTagsOf,
  nextTagHue,
  renameTag,
  setTagColor,
  TAG_NAME_MAX,
  trashTag,
} from "./tag";
import { fakeEngine } from "../../../test/commands-fixtures";
import { tag, taskTag, ts } from "../../../test/sync-fixtures";

const paths = (m: { mask?: { paths: string[] } }) => [...(m.mask?.paths ?? [])].sort();

describe("cleanTagName", () => {
  it("trims", () => expect(cleanTagName(" work ")).toBe("work"));
  it("drops NUL", () => expect(cleanTagName("wo\u0000rk")).toBe("work"));
  it("rejects whitespace inside and an empty name", () => {
    expect(cleanTagName("to do")).toBeNull();
    expect(cleanTagName("to\tdo")).toBeNull();
    expect(cleanTagName("")).toBeNull();
    expect(cleanTagName("   ")).toBeNull();
    expect(cleanTagName("\u0000")).toBeNull();
    // U+0085 is space to the server (Go unicode.IsSpace) but not to JS trim() or \s.
    expect(cleanTagName("wo\u0085rk")).toBeNull();
    expect(cleanTagName("\u0085work\u0085")).toBe("work");
  });
  it("accepts 64 runes and rejects 65 (runes, not UTF-16 units)", () => {
    expect(TAG_NAME_MAX).toBe(64);
    expect(cleanTagName("a".repeat(64))).toBe("a".repeat(64));
    expect(cleanTagName("a".repeat(65))).toBeNull();
    expect(cleanTagName("🙂".repeat(64))).toBe("🙂".repeat(64));
    expect(cleanTagName("🙂".repeat(65))).toBeNull();
  });
});

describe("findTagByName", () => {
  it("finds a live tag case-insensitively and skips trashed ones", () => {
    const e = fakeEngine({
      tags: [tag("g1", { name: "work", deletedAt: ts(1) }), tag("g2", { name: "work" }), tag("g3", { name: "home" })],
    });
    expect(findTagByName(e, "WORK")?.id).toBe("g2");
    expect(findTagByName(e, "Home")?.id).toBe("g3");
    expect(findTagByName(e, "none")).toBeUndefined();
  });

  it("picks the lowest id among live duplicates", () => {
    const e = fakeEngine({ tags: [tag("g2", { name: "Work" }), tag("g1", { name: "work" })] });
    expect(findTagByName(e, "work")?.id).toBe("g1");
  });
});

describe("liveTags / liveTagsOf", () => {
  const e = fakeEngine({
    tags: [
      tag("g1", { name: "work" }),
      tag("g2", { name: "alpha" }),
      tag("g3", { name: "gone", deletedAt: ts(1) }),
      tag("g4", { name: "work" }),
    ],
    taskTags: [taskTag("t1", "g1"), taskTag("t1", "g2"), taskTag("t1", "g3"), taskTag("t1", "missing")],
  });

  it("liveTags is alphabetical, then by id, without trashed tags", () => {
    expect(liveTags(e).map((g) => g.id)).toEqual(["g2", "g1", "g4"]);
  });

  it("liveTagsOf hides links to trashed or absent tags", () => {
    expect(liveTagsOf(e, "t1").map((g) => g.id)).toEqual(["g2", "g1"]);
    expect(liveTagsOf(e, "t2")).toEqual([]);
  });
});

describe("nextTagHue", () => {
  it("starts at blue", () => expect(nextTagHue(fakeEngine())).toBe("blue"));

  it("follows the newest live tag's hue round robin, wrapping after neutral", () => {
    const e = fakeEngine({
      tags: [
        tag("g1", { color: "green", createdAt: ts(1) }),
        tag("g2", { color: "red", createdAt: ts(2) }),
        tag("g3", { color: "neutral", createdAt: ts(3), deletedAt: ts(9) }),
      ],
    });
    expect(nextTagHue(e)).toBe("orange");
    expect(nextTagHue(fakeEngine({ tags: [tag("g", { color: "neutral" })] }))).toBe("blue");
  });

  it("a tag without createdAt (just created here) is the newest; an unknown colour gives blue", () => {
    const e = fakeEngine({
      tags: [tag("g1", { color: "red", createdAt: ts(5) }), tag("g2", { color: "pink" })],
    });
    expect(nextTagHue(e)).toBe("amber");
    expect(nextTagHue(fakeEngine({ tags: [tag("g", { color: "" })] }))).toBe("blue");
  });
});

describe("tag builders", () => {
  it("createTag builds a CREATE with its own id, or the given one", () => {
    const m = createTag({ name: "work", color: "red", sortKey: "a" });
    expect(m.op).toBe(Op.CREATE);
    expect(m.entity).toBe(EntityKind.TAG);
    expect(m.clientMutId).toBe("");
    expect(m.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
    expect(m.patch.case).toBe("tag");
    expect(m.patch.value).toMatchObject({ id: m.id, name: "work", color: "red", sortKey: "a" });
    expect(paths(m)).toEqual(["color", "name", "sort_key"]);
    expect(createTag({ id: "g9", name: "x", color: "blue", sortKey: "a" }).id).toBe("g9");
  });

  it("renameTag and setTagColor mask one field each", () => {
    const r = renameTag(tag("g1"), "new");
    expect(r.op).toBe(Op.UPDATE);
    expect(r.entity).toBe(EntityKind.TAG);
    expect(r.id).toBe("g1");
    expect(paths(r)).toEqual(["name"]);
    expect(r.patch.value).toMatchObject({ id: "g1", name: "new" });
    const c = setTagColor(tag("g1"), "pink");
    expect(paths(c)).toEqual(["color"]);
    expect(c.patch.value).toMatchObject({ id: "g1", color: "pink" });
  });

  it("trashTag is a DELETE with the batch id left for the runner", () => {
    const m = trashTag(tag("g1"));
    expect(m.op).toBe(Op.DELETE);
    expect(m.entity).toBe(EntityKind.TAG);
    expect(m.id).toBe("g1");
    expect(m.clientMutId).toBe("");
    expect(m.trashBatchId).toBe("");
  });
});
