import { describe, expect, it } from "vitest";
import { auditFiles, auditSource, notAllowed, parseAllowlist } from "./i18n-audit.mjs";

describe("auditSource", () => {
  it("finds English copy in string literals and templates, not inside t / tc / tn, keys, types, tags, console or errors", () => {
    const code = [
      `import { t, tc, tk, tn } from "../core/i18n";`,
      `type Kind = "Plain text";`,
      `export const a = "Add task";`,
      `export const b = t("Wrapped text");`,
      `export const c = { "Content type": 1, title: "Move to list…" };`,
      `console.warn("Some developer note");`,
      `throw new Error("Not for users");`,
      `export const d = tc("menu", "Open file"), e = tn(2, "One day", "Two days"), w = tk("Bin, trash");`,
      `export const f = ["task-row", "id", "UTC", "ArrowUp", "Today", "Won't do"];`,
      "export const g = `Template copy`;",
      "export const h = `Move ${2} tasks to ${b}`, i = `${1 > 0 ? \"Mark done\" : \"x\"}px`, j = css`Not copy here`;",
      `export const k = "Delete forever? This can't be undone, ever.", l = "Inter Variable, sans-serif", m = "X";`,
    ].join("\n");
    expect(auditSource({ file: "src/lib/x/a.ts", code })).toEqual([
      { file: "src/lib/x/a.ts", line: 3, literal: "Add task" },
      { file: "src/lib/x/a.ts", line: 5, literal: "Move to list…" },
      { file: "src/lib/x/a.ts", line: 9, literal: "Today" },
      { file: "src/lib/x/a.ts", line: 9, literal: "Won't do" },
      { file: "src/lib/x/a.ts", line: 10, literal: "Template copy" },
      { file: "src/lib/x/a.ts", line: 11, literal: "Move {} tasks to {}" },
      { file: "src/lib/x/a.ts", line: 11, literal: "Mark done" },
      { file: "src/lib/x/a.ts", line: 12, literal: "Delete forever? This can't be undone, ever." },
      { file: "src/lib/x/a.ts", line: 12, literal: "Inter Variable, sans-serif" },
    ]);
  });

  it("finds English copy in a Svelte component's text, attributes and script", () => {
    const code = [
      `<script lang="ts">`,
      `  import { t } from "../core/i18n";`,
      `  const hint = "Press a key";`,
      `</script>`,
      ``,
      `<button aria-label="Close panel" class="row">Save changes</button>`,
      `<p>{t("Wrapped")} and more</p>`,
      `<style>.row { font-family: "Inter Variable"; }</style>`,
    ].join("\n");
    expect(auditSource({ file: "src/lib/w/W.svelte", code }).map((f) => [f.line, f.literal])).toEqual([
      [3, "Press a key"],
      [6, "Close panel"],
      [6, "Save changes"],
    ]);
  });
});

describe("the allowlist", () => {
  it("drops the file:literal lines it lists and *:literal in every file, with comments and blank lines", () => {
    const allow = parseAllowlist(["# Key names are never translated.", "", "src/lib/a.ts:Escape  # a key name", "src/lib/b.ts:Inter", "*:Tab"].join("\n"));
    const findings = [
      { file: "src/lib/a.ts", line: 1, literal: "Escape" },
      { file: "src/lib/a.ts", line: 2, literal: "Enter" },
      { file: "src/lib/b.ts", line: 1, literal: "Inter" },
      { file: "src/lib/c.ts", line: 1, literal: "Escape" },
      { file: "src/lib/c.ts", line: 2, literal: "Tab" },
    ];
    expect(notAllowed(findings, allow)).toEqual([findings[1], findings[3]]);
  });
});

describe("auditFiles", () => {
  it("takes the app's code under src/lib and src/app, not tests, the landing, the worker, the life pages, the demo's plan or generated code", () => {
    expect(
      auditFiles([
        "src/lib/a.ts",
        "src/lib/a.test.ts",
        "src/lib/B.svelte",
        "src/lib/B.browser.test.ts",
        "src/app/main.ts",
        "src/landing/x.ts",
        "src/sw/sw.ts",
        "src/lib/core/pb/todopia/sync/v1/sync_pb.ts",
        "src/lib/core/i18n/keys.gen.ts",
        "src/lib/core/i18n/catalogs/ru.ts",
        "src/lib/life/words/ru.ts",
        "src/lib/features/life/Today.svelte",
        "src/app/demo/seed.ts",
        "src/lib/core/i18n/index.ts",
        "src/lib/d.d.ts",
      ]),
    ).toEqual(["src/lib/a.ts", "src/lib/B.svelte", "src/app/main.ts", "src/lib/core/i18n/index.ts"]);
  });
});
