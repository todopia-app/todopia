import { expect, type Page } from "@playwright/test";
import ceilings from "../perf/ceilings.json" with { type: "json" };

/** What a scenario made the browser and the app do. The same on every machine, unlike its time (ADR 0091). */
export interface Work {
  /** Elements whose style was computed again. */
  restyled: number;
  /** Objects that were dirty when a layout began. */
  laidOut: number;
  /** Elements put into or taken out of the page, descendants included. */
  elements: number;
  /** Attributes and texts changed inside calendar cards and task rows that were there before and after. */
  touched: number;
  /** Writes to the sync engine's stores in IndexedDB. */
  writes: number;
}

/** What changed in the page during a count, and why the browser restyled and laid out: a count over its ceiling prints it. */
const changes = new WeakMap<Partial<Work>, string[]>();

type Counters = { changed: Map<string, number>; elements: number; touched: number; writes: number; observer: MutationObserver };
type Win = Window & { __work?: Counters };

/** A frame has been drawn, and what the change left for the next ones too. */
const drawn = (page: Page) => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => r())))));

/**
 * Counts what `run` makes the page do, up to the frames after it. Chromium only (its trace says what a frame restyled).
 * `reasons`: the browser also says why it restyled and laid out each element, for a scenario of a few dozen elements: over
 * a whole week of cards that takes longer than the scenario (a scroll of 30 days: 29 s on a CI runner, not 14).
 */
export async function countWork(page: Page, run: () => Promise<unknown>, { reasons: explained = false } = {}): Promise<Work> {
  await drawn(page);
  await page.evaluate(() => {
    const w = window as Win;
    if (w.__work === undefined) {
      const proto = IDBObjectStore.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
      for (const method of ["put", "add", "delete", "clear"]) {
        const native = proto[method]!;
        proto[method] = function (this: IDBObjectStore, ...args: unknown[]) {
          if (this.name === "entities" || this.name === "outbox") w.__work!.writes++;
          return native.apply(this, args);
        };
      }
    }
    const size = (n: Node) => (n instanceof Element ? 1 + n.getElementsByTagName("*").length : 0);
    const name = (n: Node | null | undefined) => (n instanceof Element ? `${n.localName}.${[...n.classList].filter((c) => !c.startsWith("svelte-")).join(".")}` : String(n?.nodeName));
    const counters: Counters = {
      changed: new Map(),
      elements: 0,
      touched: 0,
      writes: 0,
      observer: new MutationObserver((records) => {
        for (const r of records) {
          const [added, removed] = [r.addedNodes[0], r.removedNodes[0]];
          const what = `${name(r.target)} ${r.type === "childList" ? `${added ? `+${name(added)}` : ""}${removed ? `-${name(removed)}` : ""}` : (r.attributeName ?? "text")}`;
          counters.changed.set(what, (counters.changed.get(what) ?? 0) + 1);
          for (const n of [...r.addedNodes, ...r.removedNodes]) counters.elements += size(n);
          const at = r.target instanceof Element ? r.target : r.target.parentElement;
          if (r.type !== "childList" && at?.closest(".card, .ribbon .bar, [data-task-id]")) counters.touched++;
        }
      }),
    };
    counters.observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    w.__work = counters;
  });
  const cdp = await page.context().newCDPSession(page);
  type Traced = { name: string; ts: number; args: { elementCount?: number; beginData?: { frame?: string; dirtyObjects?: number }; data?: { frame?: string; isMainFrame?: boolean; reason?: string; nodeName?: string; extraData?: string } } };
  const traced: Traced[] = [];
  cdp.on("Tracing.dataCollected", ({ value }) => {
    for (const e of value as unknown as Traced[]) if (/^(UpdateLayoutTree|Layout|CommitLoad|StyleRecalcInvalidationTracking|LayoutInvalidationTracking)$/.test(e.name)) traced.push(e);
  });
  // The trace is the whole browser's: a page another test left open moves its now line every minute, and is not counted.
  const { frameTree } = await cdp.send("Page.getFrameTree");
  const complete = new Promise<void>((r) => cdp.once("Tracing.tracingComplete", () => r()));
  await cdp.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["devtools.timeline", ...(explained ? ["disabled-by-default-devtools.timeline.invalidationTracking"] : [])], excludedCategories: ["*"] } });
  await run();
  await drawn(page);
  await cdp.send("Tracing.end");
  await complete;
  await cdp.detach();
  // Of a reload the new page counts: the one that goes may be laid out once more on its way.
  const own = traced.filter((e) => (e.args.beginData ?? e.args.data)?.frame === frameTree.frame.id);
  const opened = Math.max(0, ...own.filter((e) => e.name === "CommitLoad" && e.args.data?.isMainFrame).map((e) => e.ts));
  let restyled = 0;
  let laidOut = 0;
  const frames: string[] = [];
  const reasons = new Map<string, number>();
  for (const e of own) {
    if (e.ts < opened) continue;
    if (e.name === "UpdateLayoutTree") {
      restyled += e.args.elementCount ?? 0;
      frames.push(`${e.args.elementCount ?? 0} restyled`);
    }
    if (e.name === "Layout") {
      laidOut += e.args.beginData?.dirtyObjects ?? 0;
      frames.push(`${e.args.beginData?.dirtyObjects ?? 0} laid out`);
    }
    if (e.name.endsWith("InvalidationTracking")) {
      const { reason, nodeName, extraData } = e.args.data ?? {};
      const why = `${e.name.startsWith("Style") ? "restyle" : "layout"}: ${reason}${extraData ? ` (${extraData})` : ""}, ${nodeName}`;
      reasons.set(why, (reasons.get(why) ?? 0) + 1);
    }
  }
  const why = [...reasons].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([what, n]) => `${n} × ${what}`);
  const { changed, ...seen } = await page.evaluate(() => {
    const w = (window as Win).__work;
    w?.observer.disconnect();
    const changed = [...(w?.changed ?? [])].sort((a, b) => b[1] - a[1]).map(([what, n]) => `${n} × ${what}`);
    return { changed, elements: w?.elements ?? 0, touched: w?.touched ?? 0, writes: w?.writes ?? 0 }; // `run` reloaded the page: only the trace saw it
  });
  const work = { restyled, laidOut, ...seen };
  // Not every restyle has a change of the page behind it (a stylesheet that arrives, a hover), so the browser's own reasons too.
  changes.set(work, [...changed.slice(0, 20), ...(explained ? ["why the browser worked:", ...why] : []), `frame by frame: ${frames.slice(0, 80).join(", ")}`]);
  return work;
}

/** How far under its ceiling a count may be before the ceiling should come down. */
const SLACK = 0.6;

/** `work` against the ceilings of `perf/ceilings.json`: what the scenario may cost, set from what it cost when written. */
export function expectWithin(name: string, work: Partial<Work>): void {
  if (process.env.TP_WORK_PRINT) return console.info(`[work] ${JSON.stringify({ [name]: work })}`); // the numbers for perf/ceilings.json
  const ceiling = (ceilings as Record<string, Partial<Work>>)[name];
  expect(ceiling, `"${name}" has no ceiling in perf/ceilings.json; it cost ${JSON.stringify(work)}`).toBeDefined();
  for (const [what, most] of Object.entries(ceiling!) as [keyof Work, number][]) {
    const n = work[what]!;
    expect.soft(n, `${name}: ${what}; what changed in the page:\n  ${(changes.get(work) ?? []).join("\n  ")}\n`).toBeLessThanOrEqual(most);
    if (most > 50 && n < most * SLACK) console.info(`${name}: ${what} is ${n}, well under its ceiling of ${most}: lower it in perf/ceilings.json`);
  }
}
