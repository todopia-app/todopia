import { beforeAll, describe, expect, it } from "vitest";
import { playMoment } from "./moments";

// Every theme's completion moment draws under the app's CSP (deploy/Caddyfile: `style-src 'self'`, no
// `'unsafe-inline'`), which refuses a `style` attribute parsed from markup. A moment that put its particles' offsets
// and delays in `innerHTML` drew nothing on todopia.app (Christmas's snow stayed a dot in the box) while every test
// without the CSP passed. This file's page enforces the same refusal (`style-src-attr 'none'`, a meta policy: it
// stays for the page, which is this file's own), so such a moment fails here.

/** Each theme's own moment (`--moment`), read from the theme sheets: a new theme's moment is checked too. */
const sheets = import.meta.glob<string>("./themes/*.css", { query: "?raw", import: "default", eager: true });
const MOMENTS = [
  ...new Set(
    Object.values(sheets)
      .flatMap((css) => [...css.matchAll(/--moment:\s*([a-z-]+)/g)].map((m) => m[1]!))
      .filter((name) => name !== "rays"),
  ),
];

const violations: SecurityPolicyViolationEvent[] = [];

beforeAll(() => {
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = "style-src-attr 'none'";
  document.head.append(meta);
  document.addEventListener("securitypolicyviolation", (e) => violations.push(e));
});

/** A checkbox's label to centre a moment on: 18 px, as the Checkbox's. */
function box(): HTMLElement {
  const label = document.createElement("label");
  label.style.cssText = "position:fixed;left:100px;top:100px;width:18px;height:18px";
  label.append(document.createElement("input"));
  document.body.append(label);
  return label;
}

describe("theme moments under the app's CSP", () => {
  it("knows the themes' moments", () => {
    expect(MOMENTS).toEqual(expect.arrayContaining(["snowball", "blot", "leaves", "fireflies", "petals", "sparkle"]));
  });

  it.each(MOMENTS)("%s draws without a refused inline style", async (name) => {
    violations.length = 0;
    // The policy holds in this page: a style attribute in markup is refused (the check's own premise).
    const probe = document.createElement("div");
    probe.innerHTML = `<span style="--probe:1px"></span>`;
    document.body.append(probe);
    expect(getComputedStyle(probe.firstElementChild!).getPropertyValue("--probe")).toBe("");
    probe.remove();
    await new Promise((r) => setTimeout(r, 0));
    violations.length = 0;

    playMoment(name, box());
    const layer = document.querySelector<HTMLElement>(`.tp-moment.tp-${name}`);
    expect(layer, "the moment's layer").not.toBeNull();
    expect(layer!.childElementCount).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 0));
    expect(violations.map((v) => v.violatedDirective)).toEqual([]);
    layer!.remove();
  });

  it("snowball draws its cover, looming ball, ring, twelve chunks and frost rim without CSP violations", async () => {
    for (const stale of document.querySelectorAll(".tp-moment")) stale.remove();
    violations.length = 0;
    playMoment("snowball", box());
    expect(document.querySelectorAll(".tp-snowball .cover")).toHaveLength(1);
    expect(document.querySelectorAll(".tp-snowball .ball svg")).toHaveLength(1);
    expect(document.querySelectorAll(".tp-snowball .ring")).toHaveLength(1);
    expect(document.querySelectorAll(".tp-snowball .chunk")).toHaveLength(12);
    expect(document.querySelectorAll(".tp-snowball .frost")).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(violations.map((v) => v.violatedDirective)).toEqual([]);
    for (const stale of document.querySelectorAll(".tp-moment")) stale.remove();
  });
});
