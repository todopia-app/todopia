import { afterEach, describe, expect, it, vi } from "vitest";
import { appPath, captureTouch, decorateLinks, touchQuery, track, withTouch } from "./stats";

/** A root holding anchors with these hrefs (the unit tests run without a DOM). */
function rootOf(hrefs: string[]) {
  const links = hrefs.map((h) => {
    let href = h;
    return { getAttribute: () => href, setAttribute: (_: string, v: string) => (href = v), get href() { return href; } };
  });
  const root = {
    querySelectorAll: (sel: string) => {
      expect(sel).toBe('a[href^="/app/"], a[href^="/api/auth/oauth/"]');
      return links.filter((l) => l.href.startsWith("/app/") || l.href.startsWith("/api/auth/oauth/"));
    },
  } as unknown as ParentNode;
  return { root, hrefs: () => links.map((l) => l.href) };
}

describe("captureTouch", () => {
  it("keeps only the utm_* tags, trimmed", () => {
    expect(captureTouch("?utm_source=hn&utm_medium=%20show%20&gclid=x&ref=other.example&q=secret", "", "todopia.app")).toEqual({
      utm_source: "hn",
      utm_medium: "show",
    });
  });

  it("takes an external referrer's host only when there is no UTM tag", () => {
    expect(captureTouch("", "https://www.Reddit.com/r/selfhosted/comments/1", "todopia.app")).toEqual({ ref: "reddit.com" });
    expect(captureTouch("?utm_source=x", "https://reddit.com/", "todopia.app")).toEqual({ utm_source: "x" });
  });

  it("ignores our own host, an empty referrer and a broken one", () => {
    expect(captureTouch("", "https://www.todopia.app/", "todopia.app")).toEqual({});
    expect(captureTouch("", "", "todopia.app")).toEqual({});
    expect(captureTouch("", "not a url", "todopia.app")).toEqual({});
  });

  it("prefers a landing link's ref over the referrer", () => {
    expect(captureTouch("?ref=news.ycombinator.com", "https://todopia.app/", "todopia.app")).toEqual({ ref: "news.ycombinator.com" });
  });

  it("caps a field at 128 characters", () => {
    expect(captureTouch(`?utm_campaign=${"a".repeat(300)}`, "", "todopia.app").utm_campaign).toHaveLength(128);
  });
});

describe("touchQuery", () => {
  it("encodes the touch, empty for none", () => {
    expect(touchQuery({ utm_source: "creator-ann", utm_campaign: "launch week" })).toBe("utm_source=creator-ann&utm_campaign=launch+week");
    expect(touchQuery({})).toBe("");
  });
});

describe("withTouch", () => {
  it("adds the touch to a URL's query, keeping its own", () => {
    expect(withTouch("/api/auth/oauth/google/start?intent=signin", { utm_source: "creator-ann", utm_campaign: "launch week", ref: undefined })).toBe(
      "/api/auth/oauth/google/start?intent=signin&utm_source=creator-ann&utm_campaign=launch+week",
    );
    expect(withTouch("/app/signup?utm_source=readme#top", { utm_source: "hn" })).toBe("/app/signup?utm_source=readme#top");
    expect(withTouch("/app/signup", {})).toBe("/app/signup");
  });
});

describe("decorateLinks", () => {
  it("adds the touch to app and OAuth links, keeping their query and hash, and leaves the rest alone", () => {
    const { root, hrefs } = rootOf([
      "/app/signup?plan=pro",
      "/api/auth/oauth/google/start?intent=signin",
      "/app/signin#x",
      "/app/demo#theme=oled",
      "/privacy",
    ]);
    decorateLinks(root, { utm_source: "hn" });
    expect(hrefs()).toEqual([
      "/app/signup?plan=pro&utm_source=hn",
      "/api/auth/oauth/google/start?intent=signin&utm_source=hn",
      "/app/signin?utm_source=hn#x",
      "/app/demo#theme=oled",
      "/privacy",
    ]);
  });

  it("never overrides a link's own tag and does nothing without a touch", () => {
    const { root, hrefs } = rootOf(["/app/signup?utm_source=readme"]);
    decorateLinks(root, { utm_source: "hn", utm_medium: "post" });
    expect(hrefs()).toEqual(["/app/signup?utm_source=readme&utm_medium=post"]);
    const empty = rootOf(["/app/signup"]);
    decorateLinks(empty.root, {});
    expect(empty.hrefs()).toEqual(["/app/signup"]);
  });
});

describe("appPath", () => {
  it("names the auth screens and the demo, and everything else is /app/", () => {
    expect(appPath("/app/signup/")).toBe("/app/signup");
    expect(appPath("/app/signin")).toBe("/app/signin");
    expect(appPath("/app/demo")).toBe("/app/demo");
    expect(appPath("/app/settings")).toBe("/app/");
    expect(appPath("/app/task/0190f5d2-aaaa")).toBe("/app/");
    expect(appPath("/app")).toBe("/app/");
  });
});

describe("track", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("posts the event to /api/e with keepalive and drops a failure", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("offline"));
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("location", { pathname: "/app/demo" });
    track("demo");
    await Promise.resolve();
    const [url, init] = fetch.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe("/api/e");
    expect(init.method).toBe("POST");
    expect(init.keepalive).toBe(true);
    expect(JSON.parse(init.body as string)).toEqual({ url: "/app/demo", name: "demo" });
  });

  it("sends nothing from a browser under automation", () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("location", { pathname: "/app/demo" });
    vi.stubGlobal("navigator", { webdriver: true });
    track("demo");
    expect(fetch).not.toHaveBeenCalled();
  });
});
