import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { anchorFloating, loadFloating } from "./position";

// `position.ts` loads Floating UI lazily (its own chunk, preloaded by the app when idle). The file runs
// in its own isolated page, so the FIRST test finds the library not loaded (`vi.resetModules` does not
// reset modules in browser mode): keep the not-loaded cases in it.

let anchor: HTMLElement;
let floating: HTMLElement;

beforeEach(() => {
  anchor = document.createElement("button");
  anchor.textContent = "anchor";
  Object.assign(anchor.style, { position: "fixed", left: "100px", top: "100px", width: "80px", height: "20px" });
  floating = document.createElement("div");
  floating.textContent = "menu";
  Object.assign(floating.style, { position: "fixed", width: "120px", height: "60px" });
  document.body.append(anchor, floating);
});

afterEach(() => {
  anchor.remove();
  floating.remove();
});

describe("anchorFloating", () => {
  it("before the library has loaded: hidden until placed below the anchor; a cleanup first starts no tracking", async () => {
    const other = document.createElement("div");
    document.body.append(other);
    const stop = anchorFloating(anchor, floating);
    const stopOther = anchorFloating(anchor, other);
    expect(floating.style.opacity).toBe("0");
    expect(other.style.opacity).toBe("0");
    stopOther();
    expect(other.style.opacity).toBe("");

    await expect.poll(() => floating.style.top).toBe("124px"); // 100 + 20 high + offset 4
    expect(floating.style.left).toBe("100px");
    expect(floating.style.opacity).toBe("");
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    expect(other.style.top).toBe("");
    stop();
    other.remove();
  });

  it("once the library is loaded: places without hiding; a placement after the cleanup is dropped", async () => {
    await loadFloating();
    const stop = anchorFloating(anchor, floating);
    expect(floating.style.opacity).toBe("");
    await expect.poll(() => floating.style.top).toBe("124px");
    stop();

    const late = document.createElement("div");
    document.body.append(late);
    anchorFloating(anchor, late)(); // the first placement is in flight when the cleanup runs
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    expect(late.style.top).toBe("");
    late.remove();
  });
});
