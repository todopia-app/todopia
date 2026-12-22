import { describe, expect, it } from "vitest";
import { notificationHelp } from "./notification-help";

// The note under "Notifications are off in this browser.": the steps for the browser the person is in.
const UA = {
  chrome: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  edge: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  safari: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
  firefox: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.7; rv:133.0) Gecko/20100101 Firefox/133.0",
};

describe("notificationHelp", () => {
  it("names the site icon for Chromium browsers and Firefox", () => {
    expect(notificationHelp(UA.chrome)).toBe("Click the icon left of the address bar, then set Notifications to Allow.");
    expect(notificationHelp(UA.edge)).toBe(notificationHelp(UA.chrome));
    expect(notificationHelp(UA.firefox)).toMatch(/remove “Blocked”/);
  });

  it("names Safari's settings on the Mac and the system's on an iPhone", () => {
    expect(notificationHelp(UA.safari)).toMatch(/^Open Safari → Settings → Websites → Notifications/);
    expect(notificationHelp(UA.iphone)).toMatch(/^Open Settings → Notifications → todopia/);
  });

  it("falls back to the site's settings in an unknown browser", () => {
    expect(notificationHelp("")).toBe("Open this site's settings in your browser, then allow notifications.");
  });
});
