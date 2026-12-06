import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { CoverSource, TaskCoverSchema, type TaskCover } from "../core/pb/todopia/sync/v1/entities_pb";
import { clampFocus, coversEqual, coverStyle, coverUrl, listCoverOf, ownCover, shownCover, unsplashRendition } from "./cover";
import { list, task } from "../../../test/sync-fixtures";
import { unsplashCredit, UTM } from "./cover-credit";

const RAW = "https://images.unsplash.com/photo-1?ixlib=rb-4.1.0&ixid=M3w1";

function cover(over: Partial<TaskCover> = {}): TaskCover {
  return create(TaskCoverSchema, {
    source: CoverSource.UNSPLASH,
    ref: RAW,
    color: "#336699",
    focusX: 50,
    focusY: 50,
    photoId: "p1",
    authorName: "Ada Lovelace",
    authorUsername: "ada",
    ...over,
  });
}

describe("unsplashRendition", () => {
  it("keeps the raw URL's query (ixid) and appends the width, quality and format", () => {
    expect(unsplashRendition(RAW, 480)).toBe("https://images.unsplash.com/photo-1?ixlib=rb-4.1.0&ixid=M3w1&w=480&q=60&auto=format");
  });

  it("replaces an existing w, q and auto, and starts the query when there is none", () => {
    expect(unsplashRendition(`${RAW}&w=1080&q=80&auto=compress`, 200)).toBe("https://images.unsplash.com/photo-1?ixlib=rb-4.1.0&ixid=M3w1&w=200&q=60&auto=format");
    expect(unsplashRendition("https://images.unsplash.com/photo-1", 200)).toBe("https://images.unsplash.com/photo-1?w=200&q=60&auto=format");
    expect(unsplashRendition("https://images.unsplash.com/photo-1?", 200)).toBe("https://images.unsplash.com/photo-1?w=200&q=60&auto=format");
  });
});

describe("coverUrl", () => {
  it("is 480 px for a card, bar or row and 1080 px for the editor's strip", () => {
    expect(coverUrl(cover(), "card")).toContain("&w=480&");
    expect(coverUrl(cover(), "editor")).toContain("&w=1080&");
  });

  it("is undefined for an upload (no image until M5d) and for an unspecified source", () => {
    expect(coverUrl(cover({ source: CoverSource.UPLOAD, ref: "attachment-id" }), "card")).toBeUndefined();
    expect(coverUrl(cover({ source: CoverSource.UNSPECIFIED }), "card")).toBeUndefined();
  });
});

describe("coverStyle", () => {
  it("is undefined without a cover", () => {
    expect(coverStyle(undefined)).toBeUndefined();
  });

  it("sets the four custom properties", () => {
    expect(coverStyle(cover({ focusX: 30, focusY: 28 }))).toBe(
      `--cover-img:url("https://images.unsplash.com/photo-1?ixlib=rb-4.1.0&ixid=M3w1&w=480&q=60&auto=format");--cover-color:#336699;--cover-x:30%;--cover-y:28%`,
    );
  });

  it("uses the 1080 px rendition for the editor's strip", () => {
    expect(coverStyle(cover(), "editor")).toMatch(/^--cover-img:url\("https:\/\/images\.unsplash\.com\/photo-1\?ixlib=rb-4\.1\.0&ixid=M3w1&w=1080&q=60&auto=format"\);/);
  });

  it("paints the colour only for an upload", () => {
    expect(coverStyle(cover({ source: CoverSource.UPLOAD }))).toMatch(/^--cover-img:none;--cover-color:#336699;/);
  });

  it("escapes quotes, backslashes and line breaks in the URL, so it cannot end its declaration", () => {
    const style = coverStyle(cover({ ref: 'https://images.unsplash.com/a"); background: red; x:("b\\c\nd' }))!;
    expect(style).toContain(String.raw`url("https://images.unsplash.com/a\"); background: red; x:(\"b\\c\a d?`);
    // Every unescaped quote is the string's own: exactly two.
    expect(style.replace(/\\./g, "").match(/"/g)).toHaveLength(2);
  });

  it("refuses a colour that is not hex, and clamps the focal point", () => {
    expect(coverStyle(cover({ color: "red; background: blue" }))).toContain("--cover-color:transparent;");
    expect(coverStyle(cover({ focusX: 250, focusY: 0 }))).toMatch(/--cover-x:100%;--cover-y:0%$/);
  });
});

describe("unsplashCredit", () => {
  it("links the photographer's profile and Unsplash, both with the UTM parameters", () => {
    expect(unsplashCredit(cover())).toEqual({
      name: "Ada Lovelace",
      profile: `https://unsplash.com/@ada?${UTM}`,
      unsplash: `https://unsplash.com/?${UTM}`,
    });
    expect(UTM).toBe("utm_source=todopia&utm_medium=referral");
  });
});

describe("clampFocus", () => {
  it("rounds to a whole percent and clamps to 0..100; a broken number is the centre", () => {
    expect([clampFocus(-5), clampFocus(0), clampFocus(33.6), clampFocus(100), clampFocus(101)]).toEqual([0, 0, 34, 100, 100]);
    expect([clampFocus(NaN), clampFocus(Infinity)]).toEqual([50, 50]);
  });
});

describe("coversEqual", () => {
  it("compares every field; none equals none, never a cover", () => {
    expect(coversEqual(undefined, undefined)).toBe(true);
    expect(coversEqual(cover(), undefined)).toBe(false);
    expect(coversEqual(undefined, cover())).toBe(false);
    expect(coversEqual(cover(), cover())).toBe(true);
    for (const over of [
      { source: CoverSource.UPLOAD },
      { ref: `${RAW}&x` },
      { color: "#000000" },
      { focusX: 40 },
      { focusY: 40 },
      { photoId: "p2" },
      { authorName: "Grace" },
      { authorUsername: "grace" },
    ]) {
      expect(coversEqual(cover(), cover(over)), JSON.stringify(over)).toBe(false);
    }
  });
});

describe("ownCover / shownCover / listCoverOf", () => {
  const own = cover({ photoId: "own" });
  const listCover = cover({ photoId: "list" });
  const none = create(TaskCoverSchema, { source: CoverSource.NONE });
  const l = list("l1", { cover: listCover });
  const bare = list("l2");

  it("ownCover is the task's photo or upload, never NONE or absent", () => {
    expect(ownCover(task("a", { cover: own }))).toBe(own);
    expect(ownCover(task("a", { cover: none }))).toBeUndefined();
    expect(ownCover(task("a"))).toBeUndefined();
  });

  it("shownCover: own wins, NONE hides the list's, absent falls back to the list's", () => {
    expect(shownCover(task("a", { cover: own }), l)).toBe(own);
    expect(shownCover(task("a", { cover: none }), l)).toBeUndefined();
    expect(shownCover(task("a"), l)).toBe(listCover);
    expect(shownCover(task("a"), bare)).toBeUndefined();
    expect(shownCover(task("a"), undefined)).toBeUndefined();
    expect(shownCover(task("a", { cover: none }), bare)).toBeUndefined();
  });

  it("listCoverOf reads the task's list", () => {
    const lists = new Map([[l.id, l]]);
    expect(listCoverOf(task("a", { listId: "l1" }), lists)).toBe(listCover);
    expect(listCoverOf(task("a", { listId: "zz" }), lists)).toBeUndefined();
  });
});
