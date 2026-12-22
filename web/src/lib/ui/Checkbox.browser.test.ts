import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, server } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "./tokens.css";
import "./themes/paper.css";
import Checkbox from "./Checkbox.svelte";
import { loadMoments } from "./moments-chunk";
import { COMPLETE_MS } from "./motion";

// The completion moment "Sparks" (spec 2026-11-18-completion-moment §1): the spring, the check draw
// and eight rays on the unchecked -> checked change of a mounted box, and the flash (`flash`'s rising
// edge plays it once, also on an unchecked box). Chromium and WebKit (`browser-webkit`).

type Props = { checked: boolean; label: string; tone?: "red" | "amber" | "blue"; flash?: boolean; mark?: "check" | "cross"; onchange: (c: boolean) => void };

/** `ms` pass on the page's clock, which runs by itself too. */
const sleep = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r)));
/** The colours have arrived: every CSS transition is at its end. */
const settled = (el: Element) => el.getAnimations({ subtree: true }).forEach((a) => a instanceof CSSTransition && a.finish());
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true }));
afterEach(() => void vi.useRealTimers());
/** Past the moment: its length and a frame. */
const pastMoment = async () => {
  await sleep(COMPLETE_MS);
  await frame();
};

async function setup(props: Partial<Props> = {}) {
  let current: Props = { checked: false, label: "Complete Walk", onchange: () => {}, ...props };
  const screen = await render(Checkbox, { props: current });
  const input = screen.getByRole("checkbox").element() as HTMLInputElement;
  const label = input.closest("label")!;
  const update = async (next: Partial<Props>) => {
    current = { ...current, ...next };
    await screen.rerender(current);
  };
  return { screen, input, label, update };
}

/** The computed colour of a CSS colour expression in the page's theme. */
function resolved(color: string): string {
  const probe = document.createElement("div");
  probe.style.backgroundColor = color;
  document.body.append(probe);
  const value = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return value;
}

const rays = (label: HTMLElement) => [...label.querySelectorAll<HTMLElement>(".ray")];

afterEach(async () => {
  if (server.browser === "chromium") await cdp().send("Emulation.setEmulatedMedia", { features: [] });
});

describe("Checkbox completion", () => {
  it("lasts 540 ms", () => {
    expect(COMPLETE_MS).toBe(540);
  });

  it("unchecked -> checked plays the moment, which ends after COMPLETE_MS", async () => {
    const s = await setup();
    await s.update({ checked: true });
    expect(s.label.classList.contains("completing")).toBe(true);
    expect(s.label.classList.contains("flash")).toBe(false);
    await sleep(COMPLETE_MS);
    await frame();
    expect(s.label.classList.contains("completing")).toBe(false);
    expect(s.input.checked).toBe(true);
  });

  it("a box that mounts checked does not play", async () => {
    const s = await setup({ checked: true });
    await frame();
    expect(s.label.classList.contains("completing")).toBe(false);
    expect(rays(s.label)).toHaveLength(0);
  });

  it("un-checking during the moment stops it at once, the input unchecked", async () => {
    const s = await setup();
    await s.update({ checked: true });
    expect(s.label.classList.contains("completing")).toBe(true);
    await s.update({ checked: false });
    expect(s.label.classList.contains("completing")).toBe(false);
    expect(s.input.checked).toBe(false);
    expect(rays(s.label)).toHaveLength(0);
  });

  it("the box springs for 460 ms ease-in-out; the check draws 240 ms after 100 ms", async () => {
    const s = await setup();
    await s.update({ checked: true });
    const box = getComputedStyle(s.label);
    expect(box.animationName).toMatch(/spring/);
    expect(box.animationDuration).toBe("0.46s");
    expect(box.animationTimingFunction).toBe("ease-in-out");
    const check = getComputedStyle(s.label.querySelector("polyline")!);
    expect(check.animationName).toMatch(/draw/);
    expect(check.animationDuration).toBe("0.24s");
    expect(check.animationDelay).toBe("0.1s");
  });

  it("eight rays exist only while completing, offset 22.5 deg, alternating the box's colour and the brand", async () => {
    const s = await setup();
    expect(rays(s.label)).toHaveLength(0); // no DOM at rest
    await s.update({ checked: true });
    const all = rays(s.label);
    expect(all).toHaveLength(8);
    expect(all.map((r) => getComputedStyle(r).rotate)).toEqual(["22.5deg", "67.5deg", "112.5deg", "157.5deg", "202.5deg", "247.5deg", "292.5deg", "337.5deg"]);
    const primary = resolved("var(--primary)");
    const brand = resolved("var(--brand)");
    expect(all.map((r) => getComputedStyle(r).backgroundColor)).toEqual([primary, brand, primary, brand, primary, brand, primary, brand]);
    const ray = getComputedStyle(all[0]!);
    expect(ray.animationName).toMatch(/ray/);
    expect(ray.animationDuration).toBe("0.46s");
    expect(ray.animationDelay).toBe("0.07s");
    expect(ray.animationTimingFunction).toBe("cubic-bezier(0.15, 0.75, 0.35, 1)");
    expect([ray.width, ray.height]).toEqual(["2px", "6px"]);
    await sleep(COMPLETE_MS);
    await frame();
    expect(rays(s.label)).toHaveLength(0);
  });

  it("a priority box's rays take its tone", async () => {
    const s = await setup({ tone: "red" });
    await s.update({ checked: true });
    const red = resolved("var(--pop-red-ink)");
    const brand = resolved("var(--brand)");
    expect(rays(s.label).map((r) => getComputedStyle(r).backgroundColor)).toEqual([red, brand, red, brand, red, brand, red, brand]);
  });

  it("a flash on an unchecked box plays the moment with the box filled and checked, then shows it unchecked", async () => {
    const s = await setup();
    const box = s.label.querySelector<HTMLElement>(".check")!;
    const unchecked = getComputedStyle(box).backgroundColor;
    await s.update({ flash: true });
    expect(s.label.classList.contains("completing")).toBe(true);
    expect(s.label.classList.contains("flash")).toBe(true);
    expect(s.input.checked).toBe(false);
    expect(rays(s.label)).toHaveLength(8);
    expect(getComputedStyle(s.label.querySelector(".mark")!).visibility).toBe("visible");
    settled(s.label);
    expect(getComputedStyle(box).backgroundColor).toBe(resolved("var(--primary)"));
    await pastMoment();
    expect(s.label.classList.contains("completing")).toBe(false);
    expect(s.label.classList.contains("flash")).toBe(false);
    expect(s.input.checked).toBe(false);
    settled(s.label);
    expect(getComputedStyle(box).backgroundColor).toBe(unchecked);
    expect(getComputedStyle(s.label.querySelector(".mark")!).visibility).toBe("hidden");
  });

  it("checked and flash turning true in one update play once", async () => {
    const s = await setup();
    let starts = 0;
    s.label.addEventListener("animationstart", (e) => {
      if (e.target === s.label) starts++;
    });
    await s.update({ checked: true, flash: true });
    expect(s.label.classList.contains("flash")).toBe(false); // checked: the real fill, no flash hold
    await expect.poll(() => starts).toBe(1);
    // The flash ending later (the celebration window) changes nothing.
    await s.update({ flash: false });
    await pastMoment();
    expect(starts).toBe(1);
  });

  it("a flash while the transition's moment plays does not restart it", async () => {
    const s = await setup();
    await s.update({ checked: true });
    await sleep(COMPLETE_MS / 2);
    await s.update({ flash: true });
    await sleep(COMPLETE_MS / 2 + 20);
    await frame();
    expect(s.label.classList.contains("completing")).toBe(false);
  });

  it("a box that mounts with flash plays it (the calendar's done copy mounts celebrating)", async () => {
    const unchecked = await setup({ flash: true });
    expect(unchecked.label.classList.contains("completing")).toBe(true);
    expect(unchecked.label.classList.contains("flash")).toBe(true);
    await unchecked.screen.unmount();
    const checked = await setup({ checked: true, flash: true });
    expect(checked.label.classList.contains("completing")).toBe(true);
    expect(checked.label.classList.contains("flash")).toBe(false);
  });

  it("a second rising edge of flash after the moment plays again", async () => {
    const s = await setup({ flash: true });
    await s.update({ flash: false });
    await pastMoment();
    expect(s.label.classList.contains("completing")).toBe(false);
    await s.update({ flash: true });
    expect(s.label.classList.contains("completing")).toBe(true);
  });

  it("under reduced motion nothing animates and no ray shows; the flash still holds the fill", async ({ skip }) => {
    if (server.browser !== "chromium") skip(); // media emulation through CDP; WebKit: the stylesheet test below
    await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    expect(matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
    const s = await setup();
    await s.update({ checked: true });
    expect(s.label.classList.contains("completing")).toBe(true);
    expect(getComputedStyle(s.label).animationName).toBe("none");
    expect(getComputedStyle(s.label.querySelector("polyline")!).animationName).toBe("none");
    for (const r of rays(s.label)) expect(getComputedStyle(r.parentElement!).display).toBe("none");
    await s.screen.unmount();
    const f = await setup({ flash: true });
    expect(f.label.classList.contains("flash")).toBe(true);
    expect(getComputedStyle(f.label.querySelector(".mark")!).visibility).toBe("visible");
  });

  it("its animations are declared only under prefers-reduced-motion: no-preference", async () => {
    await setup();
    const rules = [...document.styleSheets].flatMap((sheet) => {
      try {
        return [...sheet.cssRules];
      } catch {
        return [];
      }
    });
    const declaring: CSSStyleRule[] = [];
    const walk = (list: CSSRule[]) => {
      for (const rule of list) {
        if (rule instanceof CSSStyleRule && /\.(completing|ray)\b/.test(rule.selectorText) && (rule.style.animationName !== "" || rule.style.getPropertyValue("animation") !== "")) declaring.push(rule);
        if (rule instanceof CSSGroupingRule) walk([...rule.cssRules]);
      }
    };
    walk(rules);
    expect(declaring.length).toBeGreaterThanOrEqual(3); // the spring, the check draw, the rays
    for (const rule of declaring) {
      const parent = rule.parentRule;
      expect(parent instanceof CSSMediaRule && parent.conditionText.replace(/\s+/g, "")).toBe("(prefers-reduced-motion:no-preference)");
    }
  });
});

// A won't-do task's box (Won't do 2026-11-22, spec §5.4): checked with `mark="cross"` it draws the ✕ in the box's own
// geometry, not the done fill; turning a box into ✕ never plays the completion moment (Review Focus 2).
describe("Checkbox cross mark (Won't do)", () => {
  it("checked with mark=cross draws the ✕, not the check, and the input says data-mark=cross; the default is check", async () => {
    const s = await setup({ checked: true, mark: "cross" });
    expect(s.input.dataset.mark).toBe("cross");
    const cross = s.label.querySelector<SVGElement>(".mark.cross")!;
    expect(cross).not.toBeNull();
    expect(getComputedStyle(cross).visibility).toBe("visible");
    expect(s.label.querySelector("polyline")).toBeNull();
    // Not the done fill: the box keeps its resting surface and corner.
    expect(getComputedStyle(s.input).backgroundColor).not.toBe(resolved("var(--primary)"));
    expect(getComputedStyle(s.input).backgroundColor).toBe(resolved("var(--input)"));
    await s.screen.unmount();
    const c = await setup({ checked: true });
    expect(c.input.dataset.mark).toBe("check");
    expect(c.label.querySelector(".mark.cross")).toBeNull();
    expect(c.label.querySelector("polyline")).not.toBeNull();
  });

  it("an unchecked box with mark=cross hides the ✕", async () => {
    const s = await setup({ checked: false, mark: "cross" });
    expect(getComputedStyle(s.label.querySelector(".mark.cross")!).visibility).toBe("hidden");
  });

  it("the ✕ box takes the theme's checkbox corner (--radius-check)", async () => {
    const s = await setup({ checked: true, mark: "cross" });
    const probe = document.createElement("div");
    probe.style.borderRadius = "var(--radius-check)";
    document.body.append(probe);
    const want = getComputedStyle(probe).borderTopLeftRadius;
    probe.remove();
    expect(getComputedStyle(s.input).borderTopLeftRadius).toBe(want);
  });

  it("unchecked -> checked with mark=cross plays no completion moment (no spring, no rays, no flash)", async () => {
    const s = await setup({ mark: "cross" });
    await s.update({ checked: true });
    expect(s.label.classList.contains("completing")).toBe(false);
    expect(s.label.classList.contains("flash")).toBe(false);
    expect(rays(s.label)).toHaveLength(0);
    await frame();
    expect(s.label.classList.contains("completing")).toBe(false);
    expect(rays(s.label)).toHaveLength(0);
  });

  it("a flash on a cross box plays nothing; with mark=check the same change still plays", async () => {
    const s = await setup({ mark: "cross" });
    await s.update({ checked: true, flash: true });
    expect(s.label.classList.contains("completing")).toBe(false);
    await s.screen.unmount();
    const c = await setup({ mark: "check" });
    await c.update({ checked: true });
    expect(c.label.classList.contains("completing")).toBe(true);
    expect(rays(c.label)).toHaveLength(8);
  });

  // A theme's own moment (`--moment`, Paper's ink blot here) is a completion too: a ✕ box never reads it, never imports
  // the moments chunk for it and never draws its layer; the same box with mark=check still does.
  it("under a theme with its own moment (Paper's blot) a ✕ box plays and loads nothing; a check box plays the theme's", async () => {
    await import("./moments"); // cached, so the check box's import beats the 150 ms drop
    const root = document.documentElement;
    const before = root.dataset.theme;
    root.dataset.theme = "paper";
    try {
      expect(getComputedStyle(root).getPropertyValue("--moment").trim()).not.toBe("rays");
      const layers = () => document.querySelectorAll(".tp-moment");
      const s = await setup({ mark: "cross" });
      await s.update({ checked: true });
      await s.update({ flash: true });
      await frame();
      expect(s.label.classList.contains("completing")).toBe(false);
      expect(s.label.classList.contains("own")).toBe(false);
      await sleep(50);
      expect(layers()).toHaveLength(0);
      await s.screen.unmount();
      const c = await setup({ mark: "check" });
      await c.update({ checked: true });
      expect(c.label.classList.contains("completing")).toBe(true);
      expect(c.label.classList.contains("own")).toBe(true);
      expect(rays(c.label)).toHaveLength(0);
      await expect.poll(() => layers().length).toBe(1);
      // The layer is named as moments.css styles it (`.tp-<moment>`): unstyled, a dial or a blot draws as a black disc.
      const name = getComputedStyle(root).getPropertyValue("--moment").trim();
      expect(layers()[0]!.classList.contains(`tp-${name}`)).toBe(true);
    } finally {
      if (before === undefined) delete root.dataset.theme;
      else root.dataset.theme = before;
      await pastMoment();
    }
  });

  // The owner (2026-12-11): a click on a box looked like two completions. With the chunk loaded (the app preloads it at
  // idle), a theme's moment starts in the flush that checks the box: a fresh `import()` answers about a frame late, and
  // that frame painted the box's own fill before the moment drew over it (Christmas's snowball covers the box and fills it
  // again on its hit; Olive's oil the same), so the box filled twice.
  it("with its chunk loaded, a theme's moment is drawn in the first frame the box shows checked", async () => {
    await loadMoments(); // as the app preloads it at idle
    const root = document.documentElement;
    const before = root.dataset.theme;
    root.dataset.theme = "paper";
    try {
      const s = await setup();
      const firstFrame = new Promise<{ checked: boolean; layers: number }>((r) =>
        requestAnimationFrame(() => r({ checked: s.input.checked, layers: document.querySelectorAll(".tp-moment").length })),
      );
      void s.update({ checked: true });
      expect(await firstFrame).toEqual({ checked: true, layers: 1 });
    } finally {
      if (before === undefined) delete root.dataset.theme;
      else root.dataset.theme = before;
      await pastMoment();
    }
  });
});

// When the same task has checkboxes in more than one place (a calendar card + an open task popover or full-screen
// dialog, or a card + a sidebar row), completing it plays one completion moment, never two: in the open popover/modal
// when one is open, else on the box the user clicked. Applies to every theme (default rays and themed moments alike).
describe("Checkbox single completion moment across views and overlays", () => {
  async function mountIn(container: HTMLElement, props: Partial<Props> = {}) {
    let current: Props = { checked: false, label: "Complete Dentist", onchange: () => {}, ...props };
    const screen = await render(Checkbox, { target: container, props: current });
    const input = container.querySelector<HTMLInputElement>("input[type='checkbox']")!;
    const label = input.closest("label")!;
    const update = async (next: Partial<Props>) => {
      current = { ...current, ...next };
      await screen.rerender(current);
    };
    return { screen, input, label, update };
  }

  it("when a task popover is open, only the popover's checkbox celebrates (default rays and themed moment)", async () => {
    await import("./moments");
    const bgHost = document.createElement("div");
    const popHost = document.createElement("div");
    popHost.setAttribute("data-popover", "");
    document.body.append(bgHost, popHost);
    const root = document.documentElement;
    const before = root.dataset.theme;
    try {
      // Default theme (rays)
      const card = await mountIn(bgHost);
      const pop = await mountIn(popHost);
      await Promise.all([card.update({ checked: true }), pop.update({ checked: true })]);
      expect(pop.label.classList.contains("completing")).toBe(true);
      expect(rays(pop.label)).toHaveLength(8);
      expect(card.label.classList.contains("completing")).toBe(false);
      expect(rays(card.label)).toHaveLength(0);
      await Promise.all([card.screen.unmount(), pop.screen.unmount()]);

      // Themed moment (paper's blot -> only one .tp-moment layer, anchored to the popover's box)
      root.dataset.theme = "paper";
      for (const stale of document.querySelectorAll(".tp-moment")) stale.remove();
      const cardT = await mountIn(bgHost);
      const popT = await mountIn(popHost);
      await Promise.all([cardT.update({ checked: true }), popT.update({ checked: true })]);
      expect(popT.label.classList.contains("completing")).toBe(true);
      expect(cardT.label.classList.contains("completing")).toBe(false);
      await expect.poll(() => document.querySelectorAll(".tp-moment").length).toBe(1);
      await Promise.all([cardT.screen.unmount(), popT.screen.unmount()]);
    } finally {
      if (before === undefined) delete root.dataset.theme;
      else root.dataset.theme = before;
      bgHost.remove();
      popHost.remove();
      await pastMoment();
    }
  });

  it("when a modal dialog is open, only checkboxes inside the modal celebrate and background ones never do", async () => {
    await import("./moments");
    const bgHost = document.createElement("div");
    const modalHost = document.createElement("div");
    modalHost.setAttribute("role", "dialog");
    modalHost.setAttribute("aria-modal", "true");
    document.body.append(bgHost, modalHost);
    const root = document.documentElement;
    const before = root.dataset.theme;
    root.dataset.theme = "paper";
    try {
      for (const stale of document.querySelectorAll(".tp-moment")) stale.remove();
      const card = await mountIn(bgHost);
      const modal = await mountIn(modalHost);
      await Promise.all([card.update({ checked: true }), modal.update({ checked: true })]);
      expect(modal.label.classList.contains("completing")).toBe(true);
      expect(card.label.classList.contains("completing")).toBe(false);
      await expect.poll(() => document.querySelectorAll(".tp-moment").length).toBe(1);
      await Promise.all([card.screen.unmount(), modal.screen.unmount()]);

      // Even a lone background box behind a modal scrim stays quiet
      for (const stale of document.querySelectorAll(".tp-moment")) stale.remove();
      const loneBg = await mountIn(bgHost);
      await loneBg.update({ checked: true });
      expect(loneBg.label.classList.contains("completing")).toBe(false);
      await sleep(30);
      expect(document.querySelectorAll(".tp-moment")).toHaveLength(0);
      await loneBg.screen.unmount();
    } finally {
      if (before === undefined) delete root.dataset.theme;
      else root.dataset.theme = before;
      bgHost.remove();
      modalHost.remove();
      await pastMoment();
    }
  });

  it("with no overlay open, clicking one of two synced checkboxes celebrates only the clicked one", async () => {
    const aHost = document.createElement("div");
    const bHost = document.createElement("div");
    document.body.append(aHost, bHost);
    try {
      const pair: Awaited<ReturnType<typeof mountIn>>[] = [];
      const updateBoth = () => {
        for (const s of pair) void s.update({ checked: true });
      };
      const a = await mountIn(aHost, { onchange: updateBoth });
      const b = await mountIn(bHost, { onchange: updateBoth });
      pair.push(a, b);
      a.input.click();
      await frame();
      expect(a.label.classList.contains("completing")).toBe(true);
      expect(b.label.classList.contains("completing")).toBe(false);
      await Promise.all([a.screen.unmount(), b.screen.unmount()]);
    } finally {
      aHost.remove();
      bHost.remove();
      await pastMoment();
    }
  });
});
