import { describe, expect, it } from "vitest";
import { extractKeys, renderKeys, sourceFiles } from "./i18n-extract.mjs";

const TS = [
  `import { t, tc, tk, tn } from "./core/i18n";`,
  `const n = 2;`,
  `export const A = t("A {x}", { x: 1 });`,
  `export const B = tc("m", "Open");`,
  `export const C = tn(n, "{n} task", "{n} tasks");`,
  `export const D = tk("bin, remove");`,
  ``,
].join("\n");

describe("extractKeys", () => {
  it("collects the literal keys of t, tc (context|text), tn (one|other, plural) and tk (search words)", () => {
    const { keys, errors } = extractKeys([{ file: "src/lib/x.ts", code: TS }]);
    expect(errors).toEqual([]);
    expect(keys).toEqual([
      { key: "A {x}", kind: "text", in: "lib/x.ts" },
      { key: "bin, remove", kind: "words", in: "lib/x.ts" },
      { key: "m|Open", kind: "text", in: "lib/x.ts" },
      { key: "{n} task|{n} tasks", kind: "plural", in: "lib/x.ts" },
    ]);
  });

  it("fails a non-literal argument with its file and line", () => {
    const code = [`import { t, tn } from "../lib/core/i18n";`, `const name = "Undo";`, `t(name);`, "tn(2, `{n} ${name}`, \"{n} tasks\");"].join("\n");
    const { keys, errors } = extractKeys([{ file: "src/app/y.ts", code }]);
    expect(keys).toEqual([]);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatch(/^src\/app\/y\.ts:3: /);
    expect(errors[1]).toMatch(/^src\/app\/y\.ts:4: /);
  });

  it("accepts a template literal without expressions and resolves an aliased import", () => {
    const code = [`import { t as tr } from "../../core/i18n/index";`, "tr(`Undo`);"].join("\n");
    expect(extractKeys([{ file: "src/lib/model/sub/z.ts", code }]).keys).toEqual([{ key: "Undo", kind: "text", in: "lib/model/sub/z.ts" }]);
  });

  it("ignores a function named t that is not the i18n one", () => {
    const code = [`const t = (s: string) => s;`, `t(String(1));`, `import { tn } from "./elsewhere";`, `tn(1);`].join("\n");
    expect(extractKeys([{ file: "src/lib/x.ts", code }])).toEqual({ keys: [], errors: [] });
  });

  it("reads a Svelte component's script and template", () => {
    const code = [
      `<script lang="ts">`,
      `  import { t, tn } from "../../core/i18n";`,
      `  let { count }: { count: number } = $props();`,
      `  const label: string = t("Add task");`,
      `</script>`,
      ``,
      `<button title={t("New task")}>{label} {tn(count, "{n} day", "{n} days")}</button>`,
      `<p>{t(label)}</p>`,
    ].join("\n");
    const { keys, errors } = extractKeys([{ file: "src/lib/widgets/sub/W.svelte", code }]);
    expect(keys.map((k) => k.key)).toEqual(["Add task", "New task", "{n} day|{n} days"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^src\/lib\/widgets\/sub\/W\.svelte:8: /);
  });

  it("merges a key used in several files (the first is named) and sorts the keys by code unit", () => {
    const a = `import { t } from "./core/i18n";\nt("b");\nt("B");`;
    const b = `import { t } from "../core/i18n";\nt("b");\nt("a {y} {x} {y}");`;
    const { keys } = extractKeys([
      { file: "src/lib/a.ts", code: a },
      { file: "src/lib/m/b.ts", code: b },
    ]);
    expect(keys).toEqual([
      { key: "B", kind: "text", in: "lib/a.ts" },
      { key: "a {y} {x} {y}", kind: "text", in: "lib/m/b.ts" },
      { key: "b", kind: "text", in: "lib/a.ts" },
    ]);
  });

  it("fails one key used both as a plain text and as a plural", () => {
    const code = `import { t, tn } from "./core/i18n";\nt("a|b");\ntn(1, "a", "b");`;
    const { errors } = extractKeys([{ file: "src/lib/a.ts", code }]);
    expect(errors).toEqual([expect.stringMatching(/^src\/lib\/a\.ts:3: .*"a\|b"/)]);
  });
});

describe("renderKeys", () => {
  it("writes each key with its kind and where it is shown, quotes and backslashes escaped", () => {
    const out = renderKeys([
      { key: "{n} task|{n} tasks", kind: "plural", in: "lib/x.ts" },
      { key: `Say "hi" \\ go`, kind: "text", in: "app/y.svelte" },
    ]);
    expect(out).toContain(`  "{n} task|{n} tasks": { kind: "plural", in: "lib/x.ts" },`);
    expect(out).toContain(`  "Say \\"hi\\" \\\\ go": { kind: "text", in: "app/y.svelte" },`);
  });
});

describe("sourceFiles", () => {
  it("takes .ts and .svelte under src/, not tests, declarations or the service worker", () => {
    expect(
      sourceFiles([
        "src/lib/a.ts",
        "src/lib/a.test.ts",
        "src/lib/A.browser.test.ts",
        "src/lib/b.svelte",
        "src/lib/c.svelte.ts",
        "src/lib/d.d.ts",
        "src/sw/sw.ts",
        "src/landing/x.ts",
        "src/app/main.ts",
        "src/lib/e.css",
      ]),
    ).toEqual(["src/lib/a.ts", "src/lib/b.svelte", "src/lib/c.svelte.ts", "src/landing/x.ts", "src/app/main.ts"]);
  });
});
