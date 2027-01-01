import { existsSync, readdirSync, readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { GUIDES } from "./guides.mjs";
import * as data from "./pages.mjs";
import { renderAll } from "./render.mjs";
import { FRAMES, HAND_WRITTEN, NOT_FOR_SEARCH, ORIGIN, pageUrl, renderSitemap, sitemapEntries } from "./sitemap.mjs";

// Indexing (spec docs/specs/2026-12-05-compare-pages-design.md, "Indexing"): the sitemap is made from the same data as
// the compare pages, so a page the generator writes is in it without a hand-kept list; robots.txt points at it and
// keeps the app out; every page meant for search has its own canonical, a title, a description and no noindex.
const web = resolve(import.meta.dirname, "../..");
const read = (p: string) => readFileSync(resolve(web, p), "utf8");
const { COMPETITORS, HEAD_TO_HEAD } = data;
const generated = renderAll(data).map(([path]) => path);
const entries = sitemapEntries(data);
const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

// Every page the web build takes as an input: an `index.html` outside the source, test and build folders.
const SKIP = new Set(["node_modules", "dist", "src", "public", "scripts", "test", "e2e", "e2e-auth"]);
function pagesOnDisk(dir = web): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = resolve(dir, e.name);
    if (e.isDirectory()) return SKIP.has(e.name) || e.name.startsWith(".") ? [] : pagesOnDisk(path);
    return e.name === "index.html" ? [relative(web, path).split(sep).join("/")] : [];
  });
}

describe("sitemap.xml", () => {
  it("is committed exactly as scripts/compare/generate.mjs writes it", () => {
    expect(existsSync(resolve(web, "public/sitemap.xml")), "public/sitemap.xml missing: run node scripts/compare/generate.mjs").toBe(true);
    expect(read("public/sitemap.xml"), "public/sitemap.xml is stale: run node scripts/compare/generate.mjs").toBe(renderSitemap(entries));
  });

  it("lists the landing and exactly the pages the generator writes, as absolute canonical addresses", () => {
    const want = [...HAND_WRITTEN, ...generated.map(pageUrl)].map((p) => ORIGIN + p);
    expect(locs(read("public/sitemap.xml"))).toEqual(want);
    expect(want).toContain("https://todopia.app/");
    expect(want).toContain("https://todopia.app/alternatives");
    for (const c of COMPETITORS) expect(want).toContain(`https://todopia.app/vs/${c.slug}`);
    for (const h of HEAD_TO_HEAD) expect(want).toContain(`https://todopia.app/vs/${h.slug}`);
    for (const g of GUIDES) expect(want).toContain(`https://todopia.app/guides/${g.slug}`);
    expect(new Set(want).size).toBe(want.length);
  });

  it("is valid sitemap XML: the protocol's namespace, one <url> per page, a W3C date or none", () => {
    const xml = read("public/sitemap.xml");
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">\n/);
    expect(xml.trimEnd()).toMatch(/<\/urlset>$/);
    expect(xml.match(/<url>/g)?.length).toBe(locs(xml).length);
    for (const m of xml.matchAll(/<lastmod>([^<]*)<\/lastmod>/g)) expect(m[1]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(xml).not.toMatch(/<(?:changefreq|priority)>/); // Google ignores both
  });

  it("a page the generator starts to write is in the sitemap with no list to edit", () => {
    const [first] = COMPETITORS;
    if (!first) throw new Error("no competitor to copy");
    const extra = { ...first, slug: "another-planner", name: "Another Planner" };
    const withExtra = { ...data, COMPETITORS: [...COMPETITORS, extra] };
    const urls = sitemapEntries(withExtra).map((e) => e.loc);
    expect(urls).toContain("https://todopia.app/vs/another-planner");
    expect(urls).toHaveLength(entries.length + 1);
  });

  it("dates a page by the day its facts were checked; the landing, with no such day, has none", () => {
    const lastmod = (path: string) => entries.find((e) => e.loc === ORIGIN + path)?.lastmod;
    for (const c of COMPETITORS) expect(lastmod(`/vs/${c.slug}`), c.slug).toBe(c.checked);
    for (const h of HEAD_TO_HEAD) expect(lastmod(`/vs/${h.slug}`), h.slug).toBe(h.checked);
    for (const g of GUIDES) expect(lastmod(`/guides/${g.slug}`), g.slug).toBe(g.checked);
    const newest = [...COMPETITORS, ...HEAD_TO_HEAD].map((p) => p.checked).sort().at(-1);
    expect(lastmod("/alternatives")).toBe(newest); // the index shows every comparison: it is as new as the newest
    expect(entries.find((e) => e.loc === ORIGIN + "/")).toEqual({ loc: ORIGIN + "/" });
  });

  it("holds every page the build takes as an input, or says why not: a new page cannot be forgotten", () => {
    const listed = new Set(entries.map((e) => new URL(e.loc).pathname));
    const unplaced = pagesOnDisk()
      .map(pageUrl)
      .filter((p) => !listed.has(p) && ![...NOT_FOR_SEARCH, ...FRAMES].includes(p));
    expect(unplaced, "add the page to HAND_WRITTEN or NOT_FOR_SEARCH in scripts/compare/sitemap.mjs").toEqual([]);
    expect(pagesOnDisk().map(pageUrl)).toEqual(expect.arrayContaining([...listed, ...NOT_FOR_SEARCH, ...FRAMES]));
  });
});

describe("the pages meant for search", () => {
  const pages = entries.map((e) => {
    const path = new URL(e.loc).pathname;
    const file = path === "/" ? "index.html" : `${path.slice(1)}/index.html`;
    return [path, read(file)] as const;
  });
  const one = (html: string, re: RegExp) => [...html.matchAll(re)].map((m) => m[1]);

  it.each(pages)("%s: a canonical of its own address, a title and a description, no noindex", (path, html) => {
    expect(one(html, /<link rel="canonical" href="([^"]+)"/g)).toEqual([ORIGIN + path]);
    expect(one(html, /<title>([^<]+)<\/title>/g)).toHaveLength(1);
    expect(one(html, /<meta name="description" content="([^"]+)"/g)).toHaveLength(1);
    expect(html).not.toMatch(/<meta[^>]+name="(?:robots|googlebot|bingbot)"/i);
    expect(html).not.toMatch(/noindex/i);
  });

  it("no two share a title or a description", () => {
    for (const re of [/<title>([^<]+)<\/title>/, /<meta name="description" content="([^"]+)"/]) {
      const seen = pages.map(([, html]) => re.exec(html)?.[1]);
      expect(new Set(seen).size).toBe(seen.length);
    }
  });

  it("the pages left out of the sitemap but crawlable (the legal pages) carry no noindex either", () => {
    for (const p of NOT_FOR_SEARCH.filter((p) => p !== "/app")) {
      const html = read(`${p.slice(1)}/index.html`);
      expect(html, p).not.toMatch(/noindex/i);
      // The page of chillplanner.com is that site's own address, never todopia's.
      const own = p.startsWith("/chill") ? `https://chillplanner.com/${p.slice("/chill/".length)}` : ORIGIN + p;
      expect(html, p).toContain(`<link rel="canonical" href="${own}" />`);
    }
  });

  it("a frame of a page carries noindex: nobody should land in it", () => {
    for (const p of FRAMES) expect(read(`${p.slice(1)}/index.html`), p).toContain('<meta name="robots" content="noindex" />');
  });
});

describe("robots.txt", () => {
  const robots = read("public/robots.txt");
  const rules = (name: string) => [...robots.matchAll(new RegExp(`^${name}:\\s*(\\S+)\\s*$`, "gim"))].map((m) => m[1] ?? "");

  it("points at the sitemap, once, by its absolute address", () => {
    expect(rules("Sitemap")).toEqual([`${ORIGIN}/sitemap.xml`]);
  });

  it("keeps the app, the API and the sync socket out of crawling, and lets the landing's demo frame in", () => {
    for (const p of ["/app/", "/api/", "/sync/"]) expect(rules("Disallow")).toContain(p);
    for (const p of ["/try/", "/go/", "/lifetime/"]) expect(rules("Disallow"), "the social posts' tracked short links").toContain(p);
    expect(rules("Allow")).toContain("/app/demo");
  });

  it("blocks none of the pages in the sitemap (an Allow of a longer prefix wins, as in Google's rules)", () => {
    const blocked = (path: string) => {
      const longest = (list: string[]) => Math.max(-1, ...list.filter((r) => path.startsWith(r)).map((r) => r.length));
      return longest(rules("Disallow")) > longest(rules("Allow"));
    };
    for (const e of entries) expect(blocked(new URL(e.loc).pathname), e.loc).toBe(false);
    expect(blocked("/app/demo")).toBe(false);
    expect(blocked("/app/calendar")).toBe(true);
  });
});

describe("the self-host (selfhost/Caddyfile) never advertises todopia.app", () => {
  const caddyfile = readFileSync(resolve(web, "../selfhost/Caddyfile"), "utf8");

  it("answers its own robots.txt that blocks every crawler, and no sitemap (the landing pages redirect to the app)", () => {
    // `handle` blocks, before the catch-all `handle` that would serve the build's files (a bare `respond` loses to it).
    const robots = caddyfile.indexOf("handle /robots.txt {");
    const sitemap = caddyfile.indexOf("handle /sitemap.xml {");
    const catchAll = caddyfile.lastIndexOf("\n\thandle {\n");
    expect(robots).toBeGreaterThan(-1);
    expect(sitemap).toBeGreaterThan(-1);
    expect(Math.max(robots, sitemap)).toBeLessThan(catchAll);
    expect(caddyfile).toMatch(/handle \/robots\.txt \{\n\s*respond <<TXT\n\s*User-agent: \*\n\s*Disallow: \/\n\s*TXT\n\s*\}/);
    expect(caddyfile).toMatch(/handle \/sitemap\.xml \{\n\s*respond 404\n\s*\}/);
  });
});

describe("production Caddy (deploy/Caddyfile)", () => {
  const caddyfile = readFileSync(resolve(web, "../deploy/Caddyfile"), "utf8");

  it("revalidates the sitemap, robots.txt and the generated pages on every visit", () => {
    const revalidate = /@revalidate \{\s*path ([^\n]+)\n/.exec(caddyfile)?.[1] ?? "";
    expect(revalidate.split(/\s+/)).toEqual(expect.arrayContaining(["/sitemap.xml", "/robots.txt", "/vs/*", "/guides/*"]));
  });

  it("serves the live demo with noindex: robots.txt lets it in so the landing renders, but it is a frame, not a page", () => {
    expect(caddyfile).toMatch(/header @demo X-Robots-Tag "noindex"/);
  });
});
