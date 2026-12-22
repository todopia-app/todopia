import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELAY_MS, installTooltips, WARM_MS } from "./tooltip";

// The app's tooltip (spec 2026-11-30-tooltips): real timers (Floating UI places it on animation frames), synthetic
// pointer and focus events on buttons marked `data-tip`. Asserts what shows, never how it looks.

let uninstall: () => void;
let a: HTMLButtonElement;
let b: HTMLButtonElement;

const button = (label: string, key?: string): HTMLButtonElement => {
  const el = document.createElement("button");
  el.setAttribute("aria-label", label);
  el.dataset.tip = label;
  if (key) el.dataset.tipKey = key;
  el.innerHTML = `<svg width="16" height="16"><rect width="16" height="16" /></svg>`;
  document.body.append(el);
  return el;
};
const tip = () => document.querySelector<HTMLElement>(".tp-tooltip");
const visible = () => {
  const t = tip();
  return t !== null && !t.hidden;
};
const text = () => tip()?.querySelector("span")?.textContent;
/** `ms` pass on the page's clock, which runs by itself too. */
const sleep = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const over = (el: Element, pointerType = "mouse", from?: Element) =>
  el.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType, relatedTarget: from ?? null }));
const out = (el: Element, to?: Element) => el.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse", relatedTarget: to ?? null }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance"], shouldAdvanceTime: true });
  // The browser's own pointer rests where the file before left it: over a button here it would show that one's tooltip.
  document.body.style.pointerEvents = "none";
  document.documentElement.setAttribute("data-input", "pointer");
  uninstall = installTooltips((k) => k.toUpperCase());
  a = button("Settings", "g s");
  b = button("Theme");
});

afterEach(() => {
  uninstall();
  vi.useRealTimers();
  a.remove();
  b.remove();
  document.body.style.pointerEvents = "";
  document.documentElement.removeAttribute("data-input");
});

describe("tooltip", () => {
  it("keeps a long label inside its box: it wraps at the width limit, never runs past the padding (owner 2026-11-30, the motto's tip)", async () => {
    const long = button("Your motto: a line to keep in mind, a long one that is wider than any tooltip may be. Click to edit");
    try {
      over(long);
      await expect.poll(visible).toBe(true);
      const t = tip()!;
      const label = t.querySelector("span")!;
      const pad = parseFloat(getComputedStyle(t).paddingRight);
      expect(label.getBoundingClientRect().right).toBeLessThanOrEqual(t.getBoundingClientRect().right - pad + 0.5);
      expect(t.scrollWidth).toBeLessThanOrEqual(t.clientWidth);
    } finally {
      long.remove();
    }
  });

  it("sits under a box-less wrapper's content (`display: contents`, the Today button's slot), not at the page's corner (owner 2026-11-30)", async () => {
    const slot = document.createElement("span");
    slot.style.display = "contents";
    slot.dataset.tip = "Go to today";
    const inner = document.createElement("button");
    inner.textContent = "Today";
    inner.style.cssText = "position: absolute; left: 300px; top: 200px;";
    slot.append(inner);
    document.body.append(slot);
    try {
      over(inner);
      await expect.poll(visible).toBe(true);
      const btn = inner.getBoundingClientRect();
      await expect.poll(() => tip()!.getBoundingClientRect().top).toBeGreaterThanOrEqual(btn.bottom);
      const t = tip()!.getBoundingClientRect();
      expect(Math.abs(t.left + t.width / 2 - (btn.left + btn.width / 2))).toBeLessThan(2);
    } finally {
      slot.remove();
    }
  });

  it("shows the label after the hover delay, not before", async () => {
    over(a);
    await sleep(DELAY_MS / 2);
    expect(visible()).toBe(false);
    await expect.poll(visible).toBe(true);
    expect(text()).toBe("Settings");
  });

  it("shows the key through the installed format, and no key for an element without one", async () => {
    over(a);
    await expect.poll(visible).toBe(true);
    const kbd = tip()!.querySelector("kbd")!;
    expect(kbd.hidden).toBe(false);
    expect(kbd.textContent).toBe("G S");
    out(a, document.body);
    over(b);
    await expect.poll(text).toBe("Theme");
    expect(kbd.hidden).toBe(true);
  });

  it("shows at once on a neighbour within the warm window, after the delay once it has passed", async () => {
    over(a);
    await expect.poll(visible).toBe(true);
    out(a, b);
    over(b, "mouse", a);
    expect(visible()).toBe(true);
    expect(text()).toBe("Theme");
    out(b, document.body);
    await sleep(WARM_MS + 50);
    over(a);
    expect(visible()).toBe(false);
  });

  it("moving into the element's own icon is not a leave", async () => {
    over(a);
    await expect.poll(visible).toBe(true);
    const svg = a.querySelector("svg")!;
    out(a, svg);
    over(svg, "mouse", a);
    expect(visible()).toBe(true);
  });

  it("hides when the pointer leaves", async () => {
    over(a);
    await expect.poll(visible).toBe(true);
    out(a, document.body);
    expect(visible()).toBe(false);
  });

  it("shows at once on a keyboard focus, never on a pointer's", async () => {
    a.focus();
    await sleep(50);
    expect(visible()).toBe(false);
    a.blur();
    document.documentElement.setAttribute("data-input", "keyboard");
    a.focus();
    expect(visible()).toBe(true);
    a.blur();
    expect(visible()).toBe(false);
  });

  it("Esc hides it and still reaches the page's own listeners", async () => {
    let reached = false;
    const listen = () => (reached = true);
    document.addEventListener("keydown", listen);
    over(a);
    await expect.poll(visible).toBe(true);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    document.removeEventListener("keydown", listen);
    expect(visible()).toBe(false);
    expect(reached).toBe(true);
  });

  it("a keyboard-shown tooltip hides on the next key (a shortcut acts, typing goes on)", () => {
    document.documentElement.setAttribute("data-input", "keyboard");
    a.focus();
    expect(visible()).toBe(true);
    a.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true }));
    expect(visible()).toBe(false);
    a.blur();
  });

  it("hides when its element opens its window while shown", async () => {
    over(a);
    await expect.poll(visible).toBe(true);
    a.setAttribute("aria-haspopup", "dialog");
    a.setAttribute("aria-expanded", "true");
    await expect.poll(visible).toBe(false);
  });

  it("a press hides it, and it stays hidden until the pointer leaves and comes back", async () => {
    over(a);
    await expect.poll(visible).toBe(true);
    a.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
    expect(visible()).toBe(false);
    over(a);
    await sleep(DELAY_MS + 100);
    expect(visible()).toBe(false);
    out(a, document.body);
    over(a);
    await expect.poll(visible).toBe(true);
  });

  it("is not shown over the menu its element opened", async () => {
    a.setAttribute("aria-haspopup", "menu");
    a.setAttribute("aria-expanded", "true");
    over(a);
    await sleep(DELAY_MS + 100);
    expect(visible()).toBe(false);
  });

  it("a disclosure's aria-expanded alone keeps its tooltip", async () => {
    a.setAttribute("aria-expanded", "true");
    over(a);
    await expect.poll(visible).toBe(true);
  });

  it("ignores touch", async () => {
    over(a, "touch");
    await sleep(DELAY_MS + 100);
    expect(visible()).toBe(false);
  });

  it("hides when its element leaves the page", async () => {
    over(a);
    await expect.poll(visible).toBe(true);
    a.remove();
    await expect.poll(visible).toBe(false);
  });

  it("hides on a scroll", async () => {
    over(a);
    await expect.poll(visible).toBe(true);
    document.dispatchEvent(new Event("scroll"));
    expect(visible()).toBe(false);
  });
});
