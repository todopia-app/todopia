import { describe, expect, it, vi } from "vitest";

// Catalog themes whose sheets load when the test says so.
const gates = new Map<string, { resolve: () => void; reject: (e: Error) => void }>();
vi.mock("../lib/ui/themes/catalog", async (orig) => {
  const real = await orig<typeof import("../lib/ui/themes/catalog")>();
  const gated = (id: string) => ({
    id,
    title: id,
    scheme: "light" as const,
    background: "#fff",
    load: () => new Promise<void>((resolve, reject) => gates.set(id, { resolve, reject })),
  });
  const THEMES = [...real.THEMES, gated("a"), gated("b")];
  return { ...real, THEMES, themeById: (id: string) => THEMES.find((t) => t.id === id) };
});

const { applyTheme } = await import("./theme-apply");
const fakeRoot = () => ({ dataset: {} as Record<string, string>, style: { background: "#123" } }) as unknown as HTMLElement;
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("applyTheme", () => {
  it("fast try-on: a later theme whose sheet loads first wins over an earlier, slower one", async () => {
    const root = fakeRoot();
    const a = applyTheme("a", root);
    const b = applyTheme("b", root);
    await tick();
    gates.get("b")!.resolve();
    await b;
    gates.get("a")!.resolve();
    expect(await a).toBe(false);
    expect(root.dataset.theme).toBe("b");
  });

  it("a sheet that fails keeps the current theme; the next call tries again", async () => {
    const root = fakeRoot();
    root.dataset.theme = "light";
    const first = applyTheme("a", root);
    await tick();
    gates.get("a")!.reject(new Error("404"));
    expect(await first).toBe(false);
    expect(root.dataset.theme).toBe("light");
    const second = applyTheme("a", root);
    await tick();
    gates.get("a")!.resolve();
    expect(await second).toBe(true);
    expect(root.dataset.theme).toBe("a");
  });

  it("a default theme applies at once and drops the boot script's inline background", async () => {
    const root = fakeRoot();
    expect(await applyTheme("dark", root)).toBe(true);
    expect(root.dataset.theme).toBe("dark");
    expect(root.style.background).toBe("");
  });
});
