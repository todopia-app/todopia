import { describe, expect, it } from "vitest";
import { stylesReady } from "./styles-ready";

/** A stylesheet link: loaded (`sheet` set) or still loading. */
const link = (loaded: boolean) => Object.assign(new EventTarget(), { sheet: loaded ? {} : null }) as unknown as HTMLLinkElement;

const settled = async (p: Promise<unknown>) => {
  let done = false;
  void p.then(() => (done = true));
  await new Promise((r) => setTimeout(r));
  return done;
};

describe("stylesReady", () => {
  it("resolves at once when every stylesheet has loaded", async () => {
    expect(await settled(stylesReady([link(true), link(true)]))).toBe(true);
  });

  it("waits for a stylesheet still loading (WebKit can run the module script before them on a reload)", async () => {
    const slow = link(false);
    const ready = stylesReady([link(true), slow]);
    expect(await settled(ready)).toBe(false);
    slow.dispatchEvent(new Event("load"));
    expect(await settled(ready)).toBe(true);
  });

  it("does not hang on a stylesheet that failed to load", async () => {
    const broken = link(false);
    const ready = stylesReady([broken]);
    broken.dispatchEvent(new Event("error"));
    expect(await settled(ready)).toBe(true);
  });
});
