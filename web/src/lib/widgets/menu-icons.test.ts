import { describe, expect, it } from "vitest";
import { TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import { repeating, task } from "../../../test/sync-fixtures";
import { FLAG, FLAG_OFF, MENU_ICONS, ROTATE } from "./menu-icons";
import { setMenuEntries, taskMenuEntries } from "./TaskRow.svelte";

describe("menu icons (lazy: the menu chunk only)", () => {
  it.each([...Object.entries(MENU_ICONS), ["FLAG", FLAG], ["FLAG_OFF", FLAG_OFF], ["ROTATE", ROTATE]])("%s is plain Tabler shape markup", (_name, markup) => {
    const tags = [...markup!.matchAll(/<\/?([a-zA-Z][\w-]*)/g)].map((m) => m[1]);
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) expect(["path", "line", "polyline", "circle", "rect", "polygon"]).toContain(tag);
    expect(markup).not.toMatch(/<script|style\s*=|\bon\w+\s*=/i);
  });

  it("has an icon for every action of the task's and the set's menus", () => {
    const menus = [
      taskMenuEntries(task("a")),
      taskMenuEntries(task("n", { status: TaskStatus.NOTE })),
      taskMenuEntries(repeating("r", "FREQ=DAILY", "2026-11-16"), "2026-11-18"),
      setMenuEntries([{ id: "a" }, { id: "b" }]),
    ];
    for (const e of menus.flat()) if ("id" in e) expect(MENU_ICONS[e.id], e.id).toBeDefined();
  });

  it("gives an action the same icon on a task, a list, a tag and a goal", () => {
    expect(new Set(["task.delete", "list.delete", "tag.delete", "goal.delete"].map((id) => MENU_ICONS[id as keyof typeof MENU_ICONS])).size).toBe(1);
    expect(new Set(["task.startRename", "list.startRename", "tag.startRename"].map((id) => MENU_ICONS[id as keyof typeof MENU_ICONS])).size).toBe(1);
    expect(MENU_ICONS["list.pickCover"]).toBe(MENU_ICONS["task.pickCover"]);
    expect(MENU_ICONS["list.pickParent"]).toBe(MENU_ICONS["task.pickList"]);
  });
});
