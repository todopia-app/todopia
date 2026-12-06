import { describe, expect, it } from "vitest";
import { flushSync } from "svelte";
import type { Route } from "../lib/commands";
import type { SyncEngine } from "../lib/sync";
import { Cell } from "../../test/reactive.svelte";
import { createPanel, guardPanel } from "./panel.svelte";

// The side panel's state (M5a spec §4.4, A1, R15): app UI state, never persisted; reset to the lists
// when the route leaves home and on an engine change; entering home keeps it.

const engineA = {} as SyncEngine;
const engineB = {} as SyncEngine;

describe("createPanel", () => {
  it("starts on the lists and shows what it is given", () => {
    const p = createPanel();
    expect(p.current).toBe("lists");
    p.show("backlog");
    expect(p.current).toBe("backlog");
    p.show("trash");
    expect(p.current).toBe("trash");
    p.show("lists");
    expect(p.current).toBe("lists");
  });
});

describe("guardPanel", () => {
  function setup() {
    const p = createPanel();
    const route = new Cell<Route>({ name: "home" });
    const engine = new Cell<SyncEngine | undefined>(engineA);
    const stop = $effect.root(() => guardPanel(p, () => route.value, () => engine.value));
    flushSync();
    return { p, route, engine, stop };
  }

  it("keeps the panel on its first run and while nothing changes", () => {
    const { p, stop } = setup();
    try {
      p.show("backlog");
      flushSync();
      expect(p.current).toBe("backlog");
    } finally {
      stop();
    }
  });

  it("resets to the lists when the route leaves home", () => {
    const { p, route, stop } = setup();
    try {
      p.show("trash");
      flushSync();
      route.value = { name: "settings" };
      flushSync();
      expect(p.current).toBe("lists");
    } finally {
      stop();
    }
  });

  it("keeps a panel shown in the same turn as entering home (nav.backlog from the settings screen)", () => {
    const { p, route, stop } = setup();
    try {
      route.value = { name: "settings" };
      flushSync();
      route.value = { name: "home" };
      p.show("backlog");
      flushSync();
      expect(p.current).toBe("backlog");
    } finally {
      stop();
    }
  });

  it("resets to the lists on an engine change, also to none", () => {
    const { p, engine, stop } = setup();
    try {
      p.show("backlog");
      flushSync();
      engine.value = engineB;
      flushSync();
      expect(p.current).toBe("lists");
      p.show("trash");
      flushSync();
      engine.value = undefined;
      flushSync();
      expect(p.current).toBe("lists");
    } finally {
      stop();
    }
  });
});
