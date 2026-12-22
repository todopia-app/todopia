import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildGraph, reach } from "./graph.mjs";

function tree(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "tp-graph-"));
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  return dir;
}

const web = tree({
  "src/a.ts": "export const a = 1;",
  "src/b.ts": 'import { a } from "./a";\nexport { a };',
  "src/c.test.ts": 'import "./b";',
  "src/lazy.ts": "export default 1;",
  "src/host.ts": 'export const load = () => import("./lazy");',
  "src/host.test.ts": 'import { load } from "./host";',
  "src/worker.ts": "",
  "src/client.ts": 'new Worker(new URL("./worker.ts", import.meta.url));',
  "src/Row.svelte": '<script lang="ts">\n  import {\n    a,\n  } from "./a";\n</script>',
  "src/ui/index.ts": 'export { default as Row } from "../Row.svelte";',
  "src/uses-index.ts": 'import { Row } from "./ui";',
  "src/look.css": "",
  "src/Look.svelte": '<script>import "./look.css";</script>',
  "src/mocked.test.ts": 'vi.mock("./lazy", () => ({}));',
  "src/orphan.test.ts": 'import { gone } from "./gone";',
  "src/loop1.ts": 'import "./loop2";',
  "src/loop2.ts": 'import "./loop1";',
});
const graph = buildGraph(web);

describe("the import graph", () => {
  it("counts the steps from the nearest changed file", () => {
    const r = reach(graph, ["src/a.ts"]);
    expect(r.get("src/a.ts")).toBe(0);
    expect(r.get("src/b.ts")).toBe(1);
    expect(r.get("src/c.test.ts")).toBe(2);
    expect(reach(graph, ["src/a.ts", "src/b.ts"]).get("src/c.test.ts")).toBe(1);
  });

  it.each([
    ["a dynamic import", "src/lazy.ts", "src/host.test.ts"],
    ["a worker's URL", "src/worker.ts", "src/client.ts"],
    ["a multi-line import of a component, through a directory's index", "src/a.ts", "src/uses-index.ts"],
    ["a style sheet", "src/look.css", "src/Look.svelte"],
    ["a mock", "src/lazy.ts", "src/mocked.test.ts"],
    ["a file that is gone but still imported", "src/gone.ts", "src/orphan.test.ts"],
  ])("follows %s", (_what, changed, reached) => {
    expect(reach(graph, [changed]).has(reached)).toBe(true);
  });

  it("ends on an import cycle", () => {
    expect([...reach(graph, ["src/loop1.ts"]).keys()].sort()).toEqual(["src/loop1.ts", "src/loop2.ts"]);
  });
});
