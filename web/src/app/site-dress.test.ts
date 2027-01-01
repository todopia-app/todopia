import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { siteOf } from "../lib/core/site";
import { dressPage } from "./site-dress";

const WEB = resolve(import.meta.dirname, "../..");
const HTML = readFileSync(resolve(WEB, "app/index.html"), "utf8");

/** What `dressPage` touches of the app's own page: each tag it looks for must be in `app/index.html`. */
function page() {
  const tags = new Map<string, Record<string, string>>();
  const doc = {
    title: /<title>(.*)<\/title>/.exec(HTML)![1]!,
    head: {
      querySelector(selector: string) {
        const [, tag, attribute, value] = /^(\w+)\[([\w-]+)="(.+)"\]$/.exec(selector)!;
        if (!new RegExp(`<${tag}[^>]*${attribute}="${value}"`).test(HTML)) return null;
        const set = tags.get(selector) ?? {};
        tags.set(selector, set);
        return { setAttribute: (k: string, v: string) => void (set[k] = v), removeAttribute: () => undefined };
      },
    },
  };
  return { doc, tags };
}

describe("dressPage", () => {
  it("gives the app's page Chill Planner's name, icons and manifest, whose files exist", () => {
    const { doc, tags } = page();
    const { mark, name } = siteOf("chillplanner.com");
    dressPage(doc as unknown as Document, siteOf("chillplanner.com"));
    expect(doc.title).toBe("Chill Planner");
    expect(tags.get('meta[name="apple-mobile-web-app-title"]')).toEqual({ content: "Chill Planner" });
    expect(["manifest", "icon", "apple-touch-icon"].map((rel) => tags.get(`link[rel="${rel}"]`)!.href)).toEqual([mark!.manifest, mark!.icon, mark!.touch]);
    const manifest = JSON.parse(readFileSync(resolve(WEB, `public${mark!.manifest}`), "utf8")) as { name: string; icons: { src: string }[] };
    expect(manifest.name).toBe(name);
    for (const file of [mark!.icon, mark!.touch, ...manifest.icons.map((i) => i.src)]) expect(readFileSync(resolve(WEB, `public${file}`)).length, file).toBeGreaterThan(0);
  });

  it("leaves todopia's page alone", () => {
    const { doc, tags } = page();
    dressPage(doc as unknown as Document, siteOf("todopia.app"));
    expect([doc.title, tags.size]).toEqual(["todopia", 0]);
  });
});
