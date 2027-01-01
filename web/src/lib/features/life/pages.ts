import type { Component } from "svelte";
import { createLazyChunk } from "../../core/lazy";
import type { LifeArea, LifePage } from "../../life/pages";

// Each life page is a chunk of its own (ADR 0097): a person who reads and never counts money never loads Money.

// Only a life area reads the prop; the other pages take none and ignore it.
type PageModule = { default: Component<{ area?: LifeArea }> };

export const PAGES: Record<LifePage, ReturnType<typeof createLazyChunk<PageModule>>> = {
  today: createLazyChunk(() => import("./today/Today.svelte") as Promise<PageModule>),
  goals: createLazyChunk(() => import("./pages/goals/Goals.svelte") as Promise<PageModule>),
  journal: createLazyChunk(() => import("./pages/journal/Journal.svelte") as Promise<PageModule>),
  library: createLazyChunk(() => import("./pages/library/Library.svelte") as Promise<PageModule>),
  money: createLazyChunk(() => import("./pages/money/Money.svelte") as Promise<PageModule>),
  vision: createLazyChunk(() => import("./pages/vision/Vision.svelte") as Promise<PageModule>),
  notes: createLazyChunk(() => import("./pages/notes/Notes.svelte") as Promise<PageModule>),
  reset: createLazyChunk(() => import("./pages/reset/Reset.svelte") as Promise<PageModule>),
  trophies: createLazyChunk(() => import("./pages/trophies/Trophies.svelte") as Promise<PageModule>),
  area: createLazyChunk(() => import("./pages/area/Area.svelte") as unknown as Promise<PageModule>),
};
