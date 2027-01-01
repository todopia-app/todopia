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

function run(o: { mirror?: string | null; icon?: string | null; dark?: boolean; throws?: boolean; path?: string }) {
  const root = { dataset: {} as Record<string, string>, style: { background: "" }, meta: { content: "" }, manifest: { href: "/app/manifest.webmanifest" } };
  const localStorage = {
    getItem: (key: string) => {
      if (o.throws) throw new Error("blocked");
      return key === "tp.appIcon" ? (o.icon ?? null) : (o.mirror ?? null);
    },
  };
  const matchMedia = () => ({ matches: o.dark ?? false });
  const location = { pathname: o.path ?? "/app/" };
  new Function("localStorage", "matchMedia", "document", "location", scripts[0]!)(
    localStorage,
    matchMedia,
    // The page's `<meta name="theme-color">` (ADR 0079): the boot gives it the theme's page background.
    { documentElement: root, querySelector: (q: string) => (q === "meta[name=theme-color]" ? root.meta : q === "link[rel=manifest]" ? root.manifest : null) },
    location,
  );
  return root;
}

describe("the inline boot script", () => {
  it("is the page's one inline script, and there is no inline style: the CSP would drop either", () => {
    expect(scripts).toHaveLength(1);
    expect(html).not.toMatch(/<style|\sstyle=/);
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

  it("links the remembered app icon's manifest (ADR 0079), with or without a theme mirror", () => {
    expect(run({ icon: "plastic-sakura" }).manifest.href).toBe("/app/manifest-plastic-sakura.webmanifest");
    expect(run({ icon: "standard", mirror: JSON.stringify({ theme: "dark", light: "light", dark: "dark", bg: {} }) }).manifest.href).toBe(
      "/app/manifest-standard.webmanifest",
    );
  });

  it("keeps the base manifest without a remembered icon, for a name it does not trust, and on the demo", () => {
    expect(run({}).manifest.href).toBe("/app/manifest.webmanifest");
    expect(run({ icon: "../x" }).manifest.href).toBe("/app/manifest.webmanifest");
    expect(run({ icon: "plastic-sakura", path: "/app/demo" }).manifest.href).toBe("/app/manifest.webmanifest");
  });
});
