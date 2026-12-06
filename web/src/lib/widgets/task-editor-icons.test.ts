import { describe, expect, it } from "vitest";
import { BELL, EDIT_2, EXTERNAL_LINK, FLAG, MAXIMIZE_2, TAG } from "./task-editor-icons";

describe("task editor icons (lazy: the task-editor chunk only)", () => {
  it.each([
    ["FLAG", FLAG],
    ["MAXIMIZE_2", MAXIMIZE_2],
    ["BELL", BELL],
    ["TAG", TAG],
    ["EDIT_2", EDIT_2],
    ["EXTERNAL_LINK", EXTERNAL_LINK],
  ])("%s is plain Feather shape markup", (_name, markup) => {
    expect(markup.length).toBeGreaterThan(0);
    const tags = [...markup.matchAll(/<\/?([a-zA-Z][\w-]*)/g)].map((m) => m[1]);
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) expect(["path", "line", "polyline", "circle", "rect", "polygon"]).toContain(tag);
    expect(markup).not.toMatch(/<script|style\s*=|\bon\w+\s*=/i);
  });
});
