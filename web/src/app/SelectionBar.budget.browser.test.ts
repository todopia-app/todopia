import { afterEach, beforeEach, expect, it } from "vitest";
import { page, server } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../lib/ui/tokens.css";
import { ListKind, ScheduleKind, TaskStatus } from "../lib/core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry } from "../lib/commands";
import { fakeContext, fakeEngine } from "../../test/commands-fixtures";
import { list, task } from "../../test/sync-fixtures";
import SelectionBar from "./SelectionBar.svelte";

// The selection bar's share of a set change (multi-selection spec §10: toggle / range / day select → paint
// ≤ 16 ms p95 with 10 000 tasks; e2e `selection-budget.spec.ts`). The bar opens over a 50-item set (a range of
// rows) and re-derives every button from the registry's set forms, in a document as large as the app's (10 000
// elements): the open plus the forced style and layout ≤ 4 ms p95. A style written on `<html>` (the toast lift once
// was) recalculates the whole document and fails it. Chromium, alone (`browser-budget`, production runtime, ADR 0009).

const CHROMIUM = server.browser === "chromium";
const ITEMS = 50;
const ELEMENTS = 10_000;
const RUNS = 30;
const WARMUP = 3;
const P95_MS = 4;

const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]!;

let target: HTMLElement;
let crowd: HTMLElement;
beforeEach(async () => {
  await page.viewport(1440, 900);
  // The app's document in miniature: many styled elements reading the theme's custom properties.
  crowd = document.body.appendChild(document.createElement("div"));
  const style = crowd.appendChild(document.createElement("style"));
  style.textContent = ".c{display:flex;gap:var(--space-1);color:var(--foreground);border-bottom:1px solid var(--border)}.c>span{padding:var(--space-1);font-size:var(--text-15)}";
  const rows: string[] = [];
  for (let i = 0; i < ELEMENTS / 2; i++) rows.push(`<div class="c"><span>Task ${i}</span></div>`);
  crowd.insertAdjacentHTML("beforeend", rows.join(""));
  target = document.body.appendChild(document.createElement("div"));
});
afterEach(() => {
  target.remove();
  crowd.remove();
});

it.runIf(CHROMIUM)(`opening over a ${ITEMS}-item set: the bar's update plus style and layout ≤ ${P95_MS} ms p95`, async () => {
  const tasks = Array.from({ length: ITEMS }, (_, i) =>
    task(`t${i}`, { title: `t${i}`, listId: "w", status: TaskStatus.TODO, scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-11-16", endDate: "2026-11-16" }),
  );
  const engine = fakeEngine({ reactive: true, lists: [list("inbox", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a" }), list("w", { name: "Work", sortKey: "b" })], tasks });
  const ctx = fakeContext(engine, { inboxId: () => "inbox" });
  const items = tasks.map((t) => ({ id: t.id, surface: "sidebar" as const, key: `t:${t.id}` }));
  ctx.ui.setSelection({ ...items[0]!, items });
  const commands = createCommands(ctx, createRegistry(commandDefs));
  const screen = await render(SelectionBar, { props: { commands, engine, count: 1 }, target });
  const bar = target.querySelector<HTMLElement>(".bar")!;
  const times: number[] = [];
  for (let i = 0; i < WARMUP + RUNS; i++) {
    const t0 = performance.now();
    await screen.rerender({ commands, engine, count: ITEMS });
    bar.getBoundingClientRect(); // style and layout of everything the open changed
    if (i >= WARMUP) times.push(performance.now() - t0);
    expect(bar.classList.contains("open")).toBe(true);
    await screen.rerender({ commands, engine, count: 1 });
    bar.getBoundingClientRect();
    await new Promise((r) => requestAnimationFrame(r));
  }
  expect(target.textContent).toContain(`${ITEMS} selected`);
  console.info(`selection bar open over ${ITEMS} items: p95 ${p95(times).toFixed(2)} ms, max ${Math.max(...times).toFixed(2)} ms`);
  expect(p95(times)).toBeLessThanOrEqual(P95_MS);
});
