import { t, tk } from "../../core/i18n";
import { setOnboardingDone } from "../../model/settings";
import type { Command } from "../types";
import { row } from "./settings";

// The welcome tour (onboarding spec, docs/specs/2026-11-30-onboarding-design.md): `onboarding.open` shows it any time
// from `⌘K` without touching the flag; `onboarding.done` is what every way of closing it runs (Start planning, ×, Esc, the
// scrim, a scene's button), first, so a button that leaves the page cannot bring it back. A preference: not
// undoable (ADR 0011); only ever set.

export const open: Command<"onboarding.open"> = {
  id: "onboarding.open",
  searchOnly: true,
  title: t("Welcome tour"),
  keywords: tk("onboarding, tour, welcome, intro, help, features, guide, tutorial, what's new"),
  when: (ctx) => row(ctx) !== undefined,
  run(ctx) {
    ctx.ui.showOverlay("onboarding");
    return { kind: "effect" };
  },
};

export const done: Command<"onboarding.done"> = {
  id: "onboarding.done",
  title: t("Close the welcome tour"),
  internal: true,
  when: (ctx) => row(ctx) !== undefined,
  run(ctx) {
    const m = setOnboardingDone(row(ctx)!, true);
    return m === null ? null : { kind: "data", mutations: [m], undo: false };
  },
};
