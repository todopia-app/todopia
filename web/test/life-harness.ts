import type { Component } from "svelte";
import { vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { page } from "vitest/browser";
import type { Go, Read } from "../src/lib/features/life/go";
import { PAGES } from "../src/lib/features/life/pages";
import { blankState } from "../src/lib/life/domain/blank";
import { dayOf } from "../src/lib/life/domain/dates";
import { sampleState } from "../src/lib/life/domain/sample";
import type { State } from "../src/lib/life/domain/types";
import type { LifeArea, LifePage } from "../src/lib/life/pages";
import { Planner, type BookFiles, type Photos } from "../src/lib/life/planner.svelte";
import { memoryPhotos } from "../src/lib/life/memory-photos";
import { ENGLISH_PLANNER } from "../src/lib/life/words/en/speech";
import LifeFrame from "./LifeFrame.svelte";
import { MemoryPlan, SAMPLE_GOALS, SAMPLE_NOTES } from "./memory-plan.svelte";

/** A Sunday afternoon. */
export const NOW = new Date(2026, 11, 27, 14, 15);
export const PHONE = [360, 740] as const;
export const DESKTOP = [1280, 900] as const;

interface Options<Props> {
  props?: Props;
  as?: "sample" | "blank";
  state?: Partial<State> | ((sample: State) => Partial<State>);
  plan?: ConstructorParameters<typeof MemoryPlan>[1];
  photos?: Photos;
  files?: BookFiles;
  now?: () => Date;
  size?: readonly [number, number];
  /** Drawn as a whole page is, not as a piece of one. */
  isPage?: boolean;
  /** Whose scene and plants it wears; the colours stay Light's. */
  theme?: string;
}

/** Files of books for a planner that keeps nothing. */
export function memoryFiles(files: Record<string, Blob> = {}): BookFiles {
  const kept = new Map(Object.entries(files));
  return {
    add(file) {
      const id = crypto.randomUUID();
      kept.set(id, file);
      return Promise.resolve(id);
    },
    read: (id) => Promise.resolve(kept.has(id) ? { file: kept.get(id)! } : { missing: "absent" }),
  };
}

/** One piece of the life pages, on a filled planner or on a new one, with todopia's tasks and the way to other pages faked. */
export async function show<Props extends object>(
  piece: Component<Props>,
  { props, as = "sample", state = {}, plan: tasks, photos = memoryPhotos(), files = memoryFiles(), now = () => NOW, size = DESKTOP, isPage = false, theme = "light" }: Options<Props> = {},
) {
  await page.viewport(...size);
  const initial = as === "sample" ? sampleState(now()) : blankState(now());
  const plan = new MemoryPlan(dayOf(now()), { ...(as === "sample" && { goals: SAMPLE_GOALS, notes: SAMPLE_NOTES }), ...tasks });
  const go = vi.fn<Go>();
  const read = vi.fn<Read>();
  const planner = new Planner({
    initial: { ...initial, ...(typeof state === "function" ? state(initial) : state) },
    now,
    plan,
    photos,
    files,
    speech: ENGLISH_PLANNER,
  });
  const screen = await render(LifeFrame, { props: { planner, piece: piece as Component, given: props ?? {}, go, read, isPage, theme } });
  return { planner, plan, go, read, screen };
}

/** A whole life page: `openPage("money")`, `openPage("area", { area: "work" })`. */
export async function openPage(id: LifePage, { area, ...options }: Omit<Options<object>, "props" | "isPage"> & { area?: LifeArea } = {}) {
  const { default: Page } = await PAGES[id].load();
  return show(Page, { ...options, props: { ...(area && { area }) }, isPage: true });
}
