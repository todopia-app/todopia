import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { trackInputMode } from "./input-modality";
import { holdTab, tabHeld } from "./tab-hold";

// Tab navigation off (spec 2026-12-23): `Tab` moves nothing on the page and walks an open popover in a circle.

const active = () => document.activeElement?.id;
const mode = () => document.documentElement.getAttribute("data-input");

describe("holdTab", () => {
  let host: HTMLElement;
  let stop: () => void;
  const page = (html: string) => void (host.innerHTML = html);
  const focus = (id: string) => document.getElementById(id)!.focus();

  beforeEach(() => {
    host = document.body.appendChild(document.createElement("div"));
    window.addEventListener("keydown", holdTab);
    stop = trackInputMode(undefined, undefined, tabHeld);
  });
  afterEach(() => {
    window.removeEventListener("keydown", holdTab);
    stop();
    host.remove();
  });

  it("on the page Tab and Shift+Tab leave focus where it is, a text field's too, and show no ring", async () => {
    page(`<button id="a">a</button><input id="b" /><button id="c">c</button>`);
    await userEvent.click(document.getElementById("a")!);
    focus("a");
    for (const key of ["{Tab}", "{Shift>}{Tab}{/Shift}"]) {
      await userEvent.keyboard(key);
      expect([active(), mode()]).toEqual(["a", "pointer"]);
    }
    focus("b");
    await userEvent.keyboard("{Tab}");
    expect(active()).toBe("b");
  });

  it("walks an open popover's stops and wraps at both ends, with the ring", async () => {
    page(`<button id="a">a</button><div data-popover><button id="p1">1</button><button id="p2">2</button></div><button id="z">z</button>`);
    focus("p1");
    await userEvent.keyboard("{Tab}");
    expect([active(), mode()]).toEqual(["p2", "keyboard"]);
    await userEvent.keyboard("{Tab}");
    expect(active()).toBe("p1");
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(active()).toBe("p2");
  });

  it("from the page Tab enters the popover, the innermost open one", async () => {
    page(`<button id="a">a</button><div data-popover><button id="p1">1</button><div data-popover><button id="n1">n</button><button id="n2">n</button></div></div>`);
    focus("a");
    await userEvent.keyboard("{Tab}");
    expect(active()).toBe("n1");
    focus("p1");
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(active()).toBe("n2");
  });

  it("a popover with nothing to stop at keeps focus where it is", async () => {
    page(`<button id="a">a</button><div data-popover>text</div>`);
    focus("a");
    await userEvent.keyboard("{Tab}");
    expect(active()).toBe("a");
  });

  it("leaves alone a Tab a control handled, one with a modifier, one of a composition, another key and an open dialog's", () => {
    page(`<button id="a">a</button>`);
    const press = (init: KeyboardEventInit, before?: (e: KeyboardEvent) => void) => {
      const e = new KeyboardEvent("keydown", { key: "Tab", cancelable: true, ...init });
      before?.(e);
      let calls = 0;
      const prevent = e.preventDefault.bind(e);
      e.preventDefault = () => (calls++, prevent());
      holdTab(e);
      return calls;
    };
    expect(press({})).toBe(1);
    expect(press({}, (e) => e.preventDefault())).toBe(0);
    expect(press({ ctrlKey: true })).toBe(0);
    expect(press({ altKey: true })).toBe(0);
    expect(press({ metaKey: true })).toBe(0);
    expect(press({ isComposing: true })).toBe(0);
    expect(press({ key: "Enter" })).toBe(0);
    page(`<div role="dialog" aria-modal="true"><button id="d">d</button></div>`);
    expect(press({})).toBe(0);
    expect(tabHeld()).toBe(false);
  });
});
