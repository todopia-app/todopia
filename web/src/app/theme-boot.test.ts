import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The inline boot script of app/index.html (themes spec, Boot): it paints the mirrored theme before anything
// else runs. Its text is what the CSP's sha256 covers, so the Caddyfile must carry exactly its hash.
const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, "../../app/index.html"), "utf8");
// Production's Caddyfile and the self-host's carry the same policy text for the script.
const caddyfiles = ["../../../deploy/Caddyfile", "../../../selfhost/Caddyfile"].map((p) => ({ p, text: readFileSync(join(here, p), "utf8") }));
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);

function run(o: { mirror?: string | null; dark?: boolean; throws?: boolean; path?: string }) {
  const root = { dataset: {} as Record<string, string>, style: { background: "" }, meta: { content: "" } };
  const localStorage = {
    getItem: () => {
      if (o.throws) throw new Error("blocked");
      return o.mirror ?? null;
    },
  };
  const matchMedia = () => ({ matches: o.dark ?? false });
  const location = { pathname: o.path ?? "/app/" };
  new Function("localStorage", "matchMedia", "document", "location", scripts[0]!)(
    localStorage,
    matchMedia,
    // The page's `<meta name="theme-color">` (ADR 0079): the boot gives it the theme's page background.
    { documentElement: root, querySelector: (q: string) => (q === "meta[name=theme-color]" ? root.meta : null) },
    location,
  );
  return root;
}

describe("the inline boot script", () => {
  it("is one classic inline script", () => {
    expect(scripts).toHaveLength(1);
  });

  it("leaves the device's theme alone on the live demo (ADR 0042)", () => {
    const mirror = JSON.stringify({ theme: "paper", light: "light", dark: "dark", bg: { paper: "#fff" } });
    expect(run({ mirror, path: "/app/demo" }).dataset.theme).toBeUndefined();
    expect(run({ mirror, path: "/app/demo/" }).dataset.theme).toBeUndefined();
    expect(run({ mirror, path: "/app/" }).dataset.theme).toBe("paper");
  });

  it.each(caddyfiles)("is allowed by its sha256 in $p's CSP", ({ text }) => {
    const hash = createHash("sha256").update(scripts[0]!).digest("base64");
    expect(text, `script-src needs 'sha256-${hash}'`).toContain(`'sha256-${hash}'`);
    expect(text).toMatch(/script-src 'self' 'sha256-/);
  });

  it("sets nothing without a mirror (the OS's default applies)", () => {
    expect(run({}).dataset.theme).toBeUndefined();
    expect(run({ mirror: "{" }).dataset.theme).toBeUndefined();
  });

  it("never throws on blocked storage", () => {
    expect(() => run({ throws: true })).not.toThrow();
  });

  it("a Single theme: its id and page background, whatever the OS", () => {
    const root = run({ mirror: JSON.stringify({ theme: "dark", light: "light", dark: "dark", bg: { dark: "oklch(0.2 0.009 70)" } }) });
    expect(root.dataset.theme).toBe("dark");
    expect(root.style.background).toBe("oklch(0.2 0.009 70)");
    expect(root.meta.content).toBe("oklch(0.2 0.009 70)");
  });

  it("Match system: the pick of the OS's scheme", () => {
    const mirror = JSON.stringify({ theme: "", light: "light", dark: "dark", bg: {} });
    expect(run({ mirror, dark: true }).dataset.theme).toBe("dark");
    expect(run({ mirror, dark: false }).dataset.theme).toBe("light");
  });
});
