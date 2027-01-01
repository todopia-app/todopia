import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { cruise } from "dependency-cruiser";
import { checkLayers, sentinelProblems } from "./check-layers.mjs";
import { LAYERS, buildForbiddenRules } from "./layers.mjs";

const fixtureDir = fileURLToPath(new URL("../test/fixtures/layering", import.meta.url));

type Rule = { name: string; from: { path?: string; pathNot?: string }; to: { path?: string; pathNot?: string } };

describe("buildForbiddenRules", () => {
  it("core-not-upward forbids every higher layer", () => {
    const rules = buildForbiddenRules(LAYERS) as unknown as Rule[];
    const core = rules.find((r) => r.name === "core-not-upward");
    expect(core).toBeDefined();
    const to = new RegExp(core!.to.path!);
    expect(to.test("src/lib/features/a/x.ts")).toBe(true);
    expect(to.test("src/app/main.ts")).toBe(true);
    expect(to.test("src/lib/core/id.ts")).toBe(false);
  });

  it("auth (rank 2) may import only core", () => {
    expect(LAYERS.auth).toBe(2);
    const rules = buildForbiddenRules(LAYERS) as unknown as Rule[];
    const auth = rules.find((r) => r.name === "auth-not-upward");
    expect(auth).toBeDefined();
    const to = new RegExp(auth!.to.path!);
    for (const other of ["sync", "ui", "model", "commands", "widgets"]) {
      expect(to.test(`src/lib/${other}/x.ts`), other).toBe(true);
    }
    expect(to.test("src/lib/features/a/x.ts")).toBe(true);
    expect(to.test("src/app/main.ts")).toBe(true);
    expect(to.test("src/lib/core/id.ts")).toBe(false);
    expect(to.test("src/lib/auth/client.ts")).toBe(false);
    // and nothing else at rank 2 may import auth
    const sync = new RegExp(rules.find((r) => r.name === "sync-not-upward")!.to.path!);
    expect(sync.test("src/lib/auth/client.ts")).toBe(true);
  });

  it("push (rank 2) may import only core, and model may import it", () => {
    expect(LAYERS.push).toBe(2);
    const rules = buildForbiddenRules(LAYERS) as unknown as Rule[];
    const push = new RegExp(rules.find((r) => r.name === "push-not-upward")!.to.path!);
    for (const other of ["sync", "auth", "ui", "model", "commands", "widgets"]) {
      expect(push.test(`src/lib/${other}/x.ts`), other).toBe(true);
    }
    expect(push.test("src/app/main.ts")).toBe(true);
    expect(push.test("src/lib/core/id.ts")).toBe(false);
    const model = new RegExp(rules.find((r) => r.name === "model-not-upward")!.to.path!);
    expect(model.test("src/lib/push/index.ts")).toBe(false);
    // nothing else at rank 2 may import push
    for (const name of ["sync-not-upward", "auth-not-upward"]) {
      expect(new RegExp(rules.find((r) => r.name === name)!.to.path!).test("src/lib/push/index.ts"), name).toBe(true);
    }
  });

  it("blob (rank 2, M5d) may import only core, and model may import it", () => {
    expect(LAYERS.blob).toBe(2);
    const rules = buildForbiddenRules(LAYERS) as unknown as Rule[];
    const blob = new RegExp(rules.find((r) => r.name === "blob-not-upward")!.to.path!);
    for (const other of ["sync", "auth", "ui", "push", "model", "commands", "widgets"]) {
      expect(blob.test(`src/lib/${other}/x.ts`), other).toBe(true);
    }
    expect(blob.test("src/app/main.ts")).toBe(true);
    expect(blob.test("src/lib/core/id.ts")).toBe(false);
    const model = new RegExp(rules.find((r) => r.name === "model-not-upward")!.to.path!);
    expect(model.test("src/lib/blob/index.ts")).toBe(false);
    // nothing else at rank 2 may import blob
    for (const name of ["sync-not-upward", "auth-not-upward", "push-not-upward"]) {
      expect(new RegExp(rules.find((r) => r.name === name)!.to.path!).test("src/lib/blob/index.ts"), name).toBe(true);
    }
  });

  it("imports (rank 2, TickTick import) may import only core, and commands and features may import it", () => {
    expect(LAYERS.imports).toBe(2);
    const rules = buildForbiddenRules(LAYERS) as unknown as Rule[];
    const imports = new RegExp(rules.find((r) => r.name === "imports-not-upward")!.to.path!);
    for (const other of ["sync", "auth", "ui", "push", "blob", "model", "commands", "widgets", "features/account"]) {
      expect(imports.test(`src/lib/${other}/x.ts`), other).toBe(true);
    }
    expect(imports.test("src/lib/core/id.ts")).toBe(false);
    expect(new RegExp(rules.find((r) => r.name === "commands-not-upward")!.to.path!).test("src/lib/imports/client.ts")).toBe(false);
    // nothing else at rank 2 may import it
    for (const name of ["sync-not-upward", "auth-not-upward", "push-not-upward", "blob-not-upward"]) {
      expect(new RegExp(rules.find((r) => r.name === name)!.to.path!).test("src/lib/imports/client.ts"), name).toBe(true);
    }
  });

  it("assistants (rank 2, the AI assistants' client and catalogue) may import only core, and commands and features may import it", () => {
    expect(LAYERS.assistants).toBe(2);
    const rules = buildForbiddenRules(LAYERS) as unknown as Rule[];
    const assistants = new RegExp(rules.find((r) => r.name === "assistants-not-upward")!.to.path!);
    for (const other of ["sync", "auth", "ui", "push", "blob", "imports", "calendars", "model", "commands", "widgets", "features/account"]) {
      expect(assistants.test(`src/lib/${other}/x.ts`), other).toBe(true);
    }
    expect(assistants.test("src/lib/core/id.ts")).toBe(false);
    expect(new RegExp(rules.find((r) => r.name === "commands-not-upward")!.to.path!).test("src/lib/assistants/client.ts")).toBe(false);
    expect(new RegExp(rules.find((r) => r.name === "features-not-upward")!.to.path!).test("src/lib/assistants/client.ts")).toBe(false);
    for (const name of ["sync-not-upward", "auth-not-upward", "push-not-upward", "blob-not-upward", "imports-not-upward"]) {
      expect(new RegExp(rules.find((r) => r.name === name)!.to.path!).test("src/lib/assistants/client.ts"), name).toBe(true);
    }
  });

  it("calendars (rank 2, external calendars' HTTP client) may import only core, and commands may import it", () => {
    expect(LAYERS.calendars).toBe(2);
    const rules = buildForbiddenRules(LAYERS) as unknown as Rule[];
    const calendars = new RegExp(rules.find((r) => r.name === "calendars-not-upward")!.to.path!);
    for (const other of ["sync", "auth", "ui", "push", "blob", "imports", "model", "commands", "widgets"]) {
      expect(calendars.test(`src/lib/${other}/x.ts`), other).toBe(true);
    }
    expect(calendars.test("src/lib/core/id.ts")).toBe(false);
    expect(new RegExp(rules.find((r) => r.name === "commands-not-upward")!.to.path!).test("src/lib/calendars/client.ts")).toBe(false);
    for (const name of ["sync-not-upward", "auth-not-upward", "push-not-upward", "blob-not-upward", "imports-not-upward"]) {
      expect(new RegExp(rules.find((r) => r.name === name)!.to.path!).test("src/lib/calendars/client.ts"), name).toBe(true);
    }
  });

  it("mascot (rank 2, the 3D theme mascot) may import only core, and the app and the landing may import it", () => {
    expect(LAYERS.mascot).toBe(2);
    const rules = buildForbiddenRules(LAYERS) as unknown as Rule[];
    const mascot = new RegExp(rules.find((r) => r.name === "mascot-not-upward")!.to.path!);
    for (const other of ["sync", "auth", "ui", "push", "blob", "imports", "calendars", "model", "commands", "widgets"]) {
      expect(mascot.test(`src/lib/${other}/x.ts`), other).toBe(true);
    }
    expect(mascot.test("src/lib/core/id.ts")).toBe(false);
    expect(new RegExp(rules.find((r) => r.name === "app-not-upward")?.to.path ?? "^$").test("src/lib/mascot/index.ts")).toBe(false);
  });

  it("weather (rank 2, the weather client and store) may import only core, and commands may import it", () => {
    expect(LAYERS.weather).toBe(2);
    const rules = buildForbiddenRules(LAYERS) as unknown as Rule[];
    const weather = new RegExp(rules.find((r) => r.name === "weather-not-upward")!.to.path!);
    for (const other of ["sync", "auth", "ui", "push", "blob", "imports", "calendars", "mascot", "model", "commands", "widgets"]) {
      expect(weather.test(`src/lib/${other}/x.ts`), other).toBe(true);
    }
    expect(weather.test("src/lib/core/id.ts")).toBe(false);
    expect(new RegExp(rules.find((r) => r.name === "commands-not-upward")!.to.path!).test("src/lib/weather/client.ts")).toBe(false);
  });
  it("stats (rank 2, the first-party tracker) may import only core, and features may import it", () => {
    expect(LAYERS.stats).toBe(2);
    const rules = buildForbiddenRules(LAYERS) as unknown as Rule[];
    const stats = new RegExp(rules.find((r) => r.name === "stats-not-upward")!.to.path!);
    for (const other of ["sync", "auth", "ui", "push", "blob", "imports", "calendars", "mascot", "weather", "model", "commands", "widgets", "features"]) {
      expect(stats.test(`src/lib/${other}/x.ts`), other).toBe(true);
    }
    expect(stats.test("src/lib/core/id.ts")).toBe(false);
    expect(new RegExp(rules.find((r) => r.name === "features-not-upward")!.to.path!).test("src/lib/stats/stats.ts")).toBe(false);
  });

  it("billing (rank 2, the billing client, Paddle.js and the export) may import only core, and commands may import it", () => {
    expect(LAYERS.billing).toBe(2);
    const rules = buildForbiddenRules(LAYERS) as unknown as Rule[];
    const billing = new RegExp(rules.find((r) => r.name === "billing-not-upward")!.to.path!);
    for (const other of ["sync", "auth", "ui", "push", "blob", "imports", "calendars", "mascot", "weather", "model", "commands", "widgets"]) {
      expect(billing.test(`src/lib/${other}/x.ts`), other).toBe(true);
    }
    expect(billing.test("src/lib/core/id.ts")).toBe(false);
    expect(new RegExp(rules.find((r) => r.name === "commands-not-upward")!.to.path!).test("src/lib/billing/api.ts")).toBe(false);
  });

  it("sw-is-standalone: src/sw/ imports nothing from src/lib, src/app or src/landing, and nothing there imports it", () => {
    const rules = (buildForbiddenRules(LAYERS) as unknown as Rule[]).filter((r) => r.name === "sw-is-standalone");
    expect(rules.length).toBeGreaterThan(0);
    const forbidden = (from: string, to: string) =>
      rules.some((r) => new RegExp(r.from.path!).test(from) && new RegExp(r.to.path!).test(to));
    expect(forbidden("src/sw/x.ts", "src/lib/core/id.ts")).toBe(true);
    expect(forbidden("src/sw/sw.ts", "src/app/main.ts")).toBe(true);
    expect(forbidden("src/sw/sw.ts", "src/landing/landing.css")).toBe(true);
    expect(forbidden("src/app/main.ts", "src/sw/sw.ts")).toBe(true);
    expect(forbidden("src/lib/push/worker.ts", "src/sw/click.ts")).toBe(true);
    expect(forbidden("src/sw/sw.ts", "src/sw/click.ts")).toBe(false);
  });

  it("landing-chill-is-a-root: chillplanner.com's page imports src/lib only, and nothing imports it", () => {
    const rules = (buildForbiddenRules(LAYERS) as unknown as Rule[]).filter((r) => r.name === "landing-chill-is-a-root");
    const forbidden = (from: string, to: string) =>
      rules.some((r) => new RegExp(r.from.path!).test(from) && !(r.from.pathNot && new RegExp(r.from.pathNot).test(from)) && new RegExp(r.to.path!).test(to));
    expect(forbidden("src/app/main.ts", "src/landing-chill/places.ts")).toBe(true);
    expect(forbidden("src/landing/stats.ts", "src/landing-chill/links.ts")).toBe(true);
    expect(forbidden("src/landing-chill/live/index.ts", "src/app/Shell.svelte")).toBe(true);
    expect(forbidden("src/landing-chill/page.ts", "src/landing/stats.ts")).toBe(true);
    expect(forbidden("src/landing-chill/live/Care.svelte", "src/lib/features/life/today/Water.svelte")).toBe(false);
    expect(forbidden("src/landing-chill/page.ts", "src/landing-chill/places.ts")).toBe(false);
  });

  it("fixture run reports exactly the expected violations (incl. .svelte)", async () => {
    const result = await cruise(["src"], {
      ruleSet: { forbidden: buildForbiddenRules(LAYERS) as never },
      validate: true,
      baseDir: fixtureDir,
      // As in .dependency-cruiser.mjs: type-only imports are seen (and typed `type-only`).
      tsPreCompilationDeps: true,
    });
    const out = result.output as {
      summary: { violations: { rule: { name: string }; from: string; to: string }[] };
    };
    const got = out.summary.violations
      // A package resolves into web/node_modules (a pnpm path): name it by the package.
      .map((v) => `${v.rule.name}: ${v.from} -> ${v.to.replace(/^.*\/node_modules\/(@[^/]+\/[^/]+)\/.*$/, "$1")}`)
      .sort();
    expect(got).toEqual(
      [
        "auth-not-upward: src/lib/auth/a.ts -> src/lib/sync/s.ts",
        "auth-not-upward: src/lib/auth/a.ts -> src/lib/ui/z.ts",
        "sync-not-upward: src/lib/sync/t.ts -> src/lib/auth/a.ts",
        "core-not-upward: src/lib/core/bad.ts -> src/lib/features/a/x.ts",
        "core-not-upward: src/lib/core/Bad.svelte -> src/lib/features/a/x.ts",
        "no-cross-feature: src/lib/features/a/x.ts -> src/lib/features/b/y.ts",
        "ui-is-data-agnostic: src/lib/ui/z.ts -> src/lib/sync/s.ts",
        "no-unregistered-dir: src/lib/utils/u.ts -> src/lib/utils/u.ts",
        "no-import-of-unregistered-dir: src/lib/core/uses-util.ts -> src/lib/utils/w.ts",
        "no-unregistered-dir: src/lib/index.ts -> src/lib/index.ts",
        "no-unregistered-dir: src/lib/features/index.ts -> src/lib/features/index.ts",
        // widgets/editor/ only through a dynamic import (src/app/lazy.ts is fine), @tiptap only there;
        // type-only imports of either are fine (features/a/editor-types.ts)
        "editor-only-dynamic: src/lib/features/a/editor-static.ts -> src/lib/widgets/editor/index.ts",
        "tiptap-only-in-editor: src/lib/widgets/uses-tiptap.ts -> @tiptap/core",
      ].sort(),
    );
  });

  it("sentinel fails on a scan that sees no source files", async () => {
    const emptyDir = fileURLToPath(new URL("../test/fixtures/layering-empty", import.meta.url));
    const r = await checkLayers({ baseDir: emptyDir });
    expect(r.modules).toBe(0);
    expect(r.problems).toHaveLength(2);
    expect(r.problems.join("\n")).toMatch(/no \.ts modules/);
    expect(r.problems.join("\n")).toMatch(/no \.svelte modules/);
  });

  // Cruises the whole src tree: under make check's parallel jobs (load ~25) it outlasts the 20 s default.
  it("sentinel passes on the real src tree", { timeout: 60_000 }, async () => {
    const r = await checkLayers();
    expect(r.problems).toEqual([]);
    expect(r.violations).toEqual([]);
  });

  describe("sentinelProblems", () => {
    it("ignores node_modules and .d.ts files", () => {
      const p = sentinelProblems(["node_modules/svelte/index.d.ts", "node_modules/x/Y.svelte"]);
      expect(p).toHaveLength(2);
    });
    it("accepts src .ts and .svelte modules", () => {
      expect(sentinelProblems(["src/app/main.ts", "src/app/App.svelte"])).toEqual([]);
    });
    it("names the missing kind", () => {
      const p = sentinelProblems(["src/app/main.ts"]);
      expect(p).toHaveLength(1);
      expect(p[0]).toMatch(/\.svelte/);
    });
  });
});
