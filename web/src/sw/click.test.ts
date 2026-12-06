import { describe, expect, it } from "vitest";
import { openMessage, pickClient, targetUrl } from "./click";

describe("targetUrl", () => {
  it("opens the task's occurrence, the task, or the app", () => {
    expect(targetUrl({ task: "t1", occ: "2026-11-23" })).toBe("/app/?task=t1&occ=2026-11-23");
    expect(targetUrl({ task: "t1" })).toBe("/app/?task=t1");
    expect(targetUrl({ task: "t1", occ: "" })).toBe("/app/?task=t1");
    expect(targetUrl({})).toBe("/app/");
  });

  it("encodes what it puts in the query", () => {
    expect(targetUrl({ task: "a&b", occ: "x y" })).toBe("/app/?task=a%26b&occ=x%20y");
  });
});

describe("openMessage", () => {
  it("is the app's tp.openTask message, with the occurrence only when there is one", () => {
    expect(openMessage({ task: "t1", occ: "2026-11-23" })).toEqual({ type: "tp.openTask", id: "t1", occurrence: "2026-11-23" });
    expect(openMessage({ task: "t1" })).toEqual({ type: "tp.openTask", id: "t1" });
    expect(openMessage({})).toBeUndefined();
  });
});

describe("pickClient", () => {
  const c = (url: string, focused = false) => ({ url, focused });

  it("skips a live demo window, focused or not (ADR 0042)", () => {
    const app = c("https://todopia.app/app/");
    expect(pickClient([c("https://todopia.app/app/demo#theme=paper", true), app])).toBe(app);
    expect(pickClient([c("https://todopia.app/app/demo", true)])).toBeUndefined();
  });

  it("takes a focused /app/ window over an unfocused one", () => {
    const a = c("https://todopia.app/app/");
    const b = c("https://todopia.app/app/?task=t1", true);
    expect(pickClient([a, b])).toBe(b);
  });

  it("takes the first /app/ window when none is focused", () => {
    const a = c("https://todopia.app/app/");
    const b = c("https://todopia.app/app/settings");
    expect(pickClient([a, b])).toBe(a);
  });

  it("ignores the landing page and look-alike paths, even focused", () => {
    const landing = c("https://todopia.app/", true);
    const lookAlike = c("https://todopia.app/appx/", true);
    const bare = c("https://todopia.app/app", true);
    const app = c("https://todopia.app/app/");
    expect(pickClient([landing, lookAlike, bare, app])).toBe(app);
    expect(pickClient([landing, lookAlike, bare])).toBeUndefined();
  });

  it("is undefined for no window or an unreadable URL", () => {
    expect(pickClient([])).toBeUndefined();
    expect(pickClient([c("not a url", true)])).toBeUndefined();
  });
});
