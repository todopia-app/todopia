import { describe, expect, it } from "vitest";
import { installWay, type InstallVisitor } from "./install.svelte";

// How each browser puts the app on a device (ADR 0079), by what real browsers say of themselves.

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const PIXEL = "Mozilla/5.0 (Linux; Android 16; Pixel 10 Build/BP2A.250805.005; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36";
const AGENTS = {
  iphoneSafari: `${IPHONE} Version/26.2 Mobile/15E148 Safari/604.1`,
  iphoneChrome: `${IPHONE} CriOS/143.0.7499.38 Mobile/15E148 Safari/604.1`,
  ipad: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15",
  macChrome: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  windowsFirefox: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0",
  androidChrome: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
  androidFirefox: "Mozilla/5.0 (Android 16; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0",
  instagramIphone: `${IPHONE} Mobile/23C55 Instagram 410.0.0.29.70 (iPhone17,1; iOS 26_2; en_US; en; scale=3.00; 1206x2622; 846519343)`,
  instagramAndroid: `${PIXEL} Instagram 410.0.0.53.71 Android (36/16; 420dpi; 1080x2424; Google/google; Pixel 10)`,
  threads: `${IPHONE} Mobile/23C55 Barcelona 409.0.0.27.109`,
  tiktok: `${IPHONE} Mobile/23C55 musical_ly_42.8.0 BytedanceWebview/d8a21c6`,
  facebook: `${PIXEL} [FB_IAB/FB4A;FBAV/540.0.0.48.119;]`,
  linkedin: `${IPHONE} Mobile/15E148 [LinkedInApp]/9.31.6312`,
} as const;
const visitor = (agent: keyof typeof AGENTS, over: Partial<InstallVisitor> = {}): InstallVisitor => ({ userAgent: AGENTS[agent], touchPoints: /iphone|android|instagram|threads|tiktok|facebook|linkedin|ipad/i.test(agent) ? 5 : 0, isInstalled: false, canPrompt: false, ...over });

describe("installWay", () => {
  it.each<[keyof typeof AGENTS, ReturnType<typeof installWay>]>([
    ["iphoneSafari", "share"],
    ["iphoneChrome", "share"],
    ["ipad", "share"],
    ["androidChrome", "menu"],
    ["androidFirefox", "menu"],
    ["macChrome", null],
    ["windowsFirefox", null],
    ["instagramIphone", "browser"],
    ["instagramAndroid", "browser"],
    ["threads", "browser"],
    ["tiktok", "browser"],
    ["facebook", "browser"],
    ["linkedin", "browser"],
  ])("%s: %s", (agent, way) => {
    expect(installWay(visitor(agent))).toBe(way);
  });

  it("asks where the browser has offered its question", () => {
    expect(installWay(visitor("androidChrome", { canPrompt: true }))).toBe("prompt");
    expect(installWay(visitor("macChrome", { canPrompt: true }))).toBe("prompt");
  });

  it("offers nothing where the app is installed", () => {
    for (const agent of ["iphoneSafari", "macChrome", "instagramIphone"] as const) expect(installWay(visitor(agent, { isInstalled: true, canPrompt: true }))).toBeNull();
  });

  it("a Mac is no iPad: it has no touch screen", () => {
    expect(installWay(visitor("ipad", { touchPoints: 0 }))).toBeNull();
  });
});
