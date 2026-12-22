import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isDark, poster, WIDE } from "../lib/surf/splash";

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

describe("the inline scripts", () => {
  it("are the theme boot and the surf's splash", () => {
    expect(scripts).toHaveLength(2);
  });
  it.each(caddyfiles)("the splash is allowed by its sha256 in every policy of $p", ({ text }) => {
    const hash = createHash("sha256").update(scripts[1]!).digest("base64");
    const policies = text.split("\n").filter((l) => l.includes("Content-Security-Policy") && l.includes("script-src"));
    expect(policies.length).toBeGreaterThan(0);
    for (const p of policies) expect(p, `script-src needs 'sha256-${hash}'`).toContain(`'sha256-${hash}'`);
  });
  it("the page has no inline style: the CSP would drop it", () => {
    expect(html).not.toMatch(/<style|\sstyle=/);
  });
});

/** Runs the splash's script on a page of the given path: what it put into the body. */
function splash(o: { path: string; account?: string; wide?: boolean; blocked?: boolean; theme?: string; dark?: boolean }) {
  const element = (tag: string) => {
    const el = { tag, id: "", src: "", style: {} as Record<string, string>, dataset: {} as Record<string, string>, children: [] as unknown[], setAttribute() {}, append: (...c: unknown[]) => void el.children.push(...c) };
    return el;
  };
  const [body, head] = [element("body"), element("head")];
  const root = element("html");
  if (o.theme) root.dataset.theme = o.theme;
  const document = { body, head, documentElement: root, createElement: element };
  const localStorage = {
    getItem: () => {
      if (o.blocked) throw new Error("blocked");
      return o.account ?? null;
    },
  };
  const matchMedia = (q: string) => ({ matches: q.includes("min-width") ? (o.wide ?? true) : (o.dark ?? false) });
  function Image() {
    return element("img");
  }
  new Function("localStorage", "matchMedia", "document", "location", "Image", scripts[1]!)(localStorage, matchMedia, document, { pathname: o.path }, Image);
  vi.stubGlobal("document", document);
  vi.stubGlobal("matchMedia", matchMedia);
  return { boxes: body.children as { id: string; children: { src: string }[] }[], scripts: head.children as { src: string }[] };
}

describe("the surf's splash", () => {
  afterEach(() => vi.unstubAllGlobals());

  // The picture, the screen's own and the game's mascot must be of one scheme, or the mascot changes colour as it starts.
  it.each([
    [undefined, true, true],
    [undefined, false, false],
    ["light", true, false],
    ["dark", false, true],
    ["mint", false, true],
  ])("theme %s on a system that is dark: %s", (theme, dark, night) => {
    const { boxes } = splash({ path: "/app/signin", theme, dark });
    expect(boxes[0]!.children[1]!.src).toBe(poster(night));
    expect(isDark()).toBe(night);
  });

  it.each(["/app/signin", "/app/signup", "/app/reset", "/app/signup/"])("paints a thumbnail of its own and asks for the picture on %s", (path) => {
    const { boxes, scripts: asked } = splash({ path });
    expect(boxes.map((b) => b.id)).toEqual(["surf-splash"]);
    expect(boxes[0]!.children[0]!.src).toMatch(/^data:image\/webp;base64,/);
    expect(boxes[0]!.children[1]!.src).toBe(poster(false));
    expect(asked.map((s) => s.src)).toEqual(["/app/surf/splash.js"]);
  });

  it("asks for the width the screens ask for", () => {
    expect(scripts[1]).toContain(`matchMedia("${WIDE}")`);
  });

  it.each([
    ["the app itself", { path: "/app/" }],
    ["the demo", { path: "/app/demo" }],
    ["a device that knows its account", { path: "/app/signin", account: "{}" }],
    ["a narrow window", { path: "/app/signin", wide: false }],
    ["blocked storage", { path: "/app/signin", blocked: true }],
  ])("leaves %s alone", (_, o) => {
    expect(splash(o)).toEqual({ boxes: [], scripts: [] });
  });
});

describe("the inline boot script", () => {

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
