import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { setTabNavigation, trackInputMode } from "./input-modality";
import { holdTab } from "./tab-hold";

// Tab navigation off (spec 2026-12-23): `Tab` moves nothing, on the page or in a popover, and lights no ring.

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
    stop = trackInputMode();
    setTabNavigation(false);
  });
  afterEach(() => {
    window.removeEventListener("keydown", holdTab);
    setTabNavigation(true);
    stop();
    host.remove();
  });

  it("Tab and Shift+Tab leave focus where it is, a text field's and a popover's too, and show no ring", async () => {
    page(`<button id="a">a</button><input id="b" /><div data-popover><button id="p1">1</button><button id="p2">2</button></div>`);
    for (const id of ["a", "b", "p1"]) {
      focus(id);
      for (const key of ["{Tab}", "{Shift>}{Tab}{/Shift}"]) {
        await userEvent.keyboard(key);
        expect([active(), mode()]).toEqual([id, "pointer"]);
      }
    }
  });

  it("with Tab navigation on it leaves every Tab alone", async () => {
    setTabNavigation(true);
    page(`<button id="a">a</button><button id="b">b</button>`);
    focus("a");
    await userEvent.keyboard("{Tab}");
    expect([active(), mode()]).toEqual(["b", "keyboard"]);
  });

  it("leaves alone a Tab a control handled, one with a modifier, one of a composition and another key", () => {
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
  });
});
