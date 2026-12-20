import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../ui/tokens.css";
import type { Goal } from "../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry } from "../commands";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { goal, list } from "../../../test/sync-fixtures";
import ListRow from "./ListRow.svelte";

// A list's goal from its row's menu (ADR 0076): a Goal group after the Colour line, one radio per live goal in the goals' order
// and None, the list's own checked; no group without goals or for a set of lists. A click runs `list.setGoal`.

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.restoreAllMocks();
});

async function setup(o: { goals?: Goal[]; goalId?: string; set?: string[] } = {}) {
  const row = list("w", { name: "Launch", goalId: o.goalId ?? "" });
  const goals = o.goals ?? [];
  const engine = fakeEngine({ reactive: true, lists: [row, list("x", { name: "Other" })], goals });
  const commands = createCommands(fakeContext(engine), createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const target = document.createElement("div");
  target.style.cssText = "width:300px";
  document.body.append(target);
  const screen = await render(ListRow, { target, props: { list: row, depth: 0, collapsed: false, openCount: 3, inbox: false, commands, goals, set: o.set } });
  cleanup = () => {
    screen.unmount();
    target.remove();
  };
  return { el: screen.container.querySelector<HTMLElement>(".row")!, run };
}

const groupOf = (name: string) => document.querySelector<HTMLElement>(`[role="group"][aria-label="${name}"]`);
const radios = (g: HTMLElement) => [...g.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
const labelOf = (el: HTMLElement) => el.querySelector(".label")?.textContent?.trim() ?? "";

async function openMenu(el: HTMLElement) {
  el.querySelector<HTMLElement>("[data-list-name]")!.focus();
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  await expect.poll(() => document.querySelectorAll('[role="menuitem"], [role="menuitemradio"]').length).toBeGreaterThan(0);
}

describe("a list row's menu and its goal", () => {
  const two = [goal("g1", { title: "todopia", sortKey: "a" }), goal("g2", { title: "Run", sortKey: "b" })];

  it("offers the goals and None in a Goal group after the Colour line, the list's own checked", async () => {
    const { el } = await setup({ goals: two, goalId: "g2" });
    await openMenu(el);
    const g = groupOf("Goal")!;
    expect(radios(g).map(labelOf)).toEqual(["todopia", "Run", "None"]);
    expect(radios(g).map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    const all = [...document.querySelectorAll('[role="group"]')].map((x) => x.getAttribute("aria-label"));
    expect(all.indexOf("Goal")).toBeGreaterThan(all.indexOf("Colour"));
  });

  it("checks None without a goal; a click runs list.setGoal", async () => {
    const { el, run } = await setup({ goals: two });
    await openMenu(el);
    const g = groupOf("Goal")!;
    expect(radios(g).at(-1)!.getAttribute("aria-checked")).toBe("true");
    await userEvent.click(radios(g)[0]!);
    expect(run).toHaveBeenCalledWith("list.setGoal", { id: "w", goalId: "g1" });
  });

  it("has no Goal group without goals, nor for a set of lists", async () => {
    const { el } = await setup();
    await openMenu(el);
    expect(groupOf("Goal")).toBeNull();
    cleanup?.();
    const s = await setup({ goals: two, set: ["w", "x"] });
    await openMenu(s.el);
    expect(groupOf("Goal")).toBeNull();
  });
});
