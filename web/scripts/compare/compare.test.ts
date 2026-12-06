import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LADDER } from "../../src/landing/founding-ladder";
import * as data from "./pages.mjs";
import { renderAll } from "./render.mjs";

// The compare pages (spec docs/specs/2026-12-05-compare-pages-design.md): honest, sourced, in step with the landing's
// prices, and the committed HTML always what the generator makes.
const web = resolve(import.meta.dirname, "../..");
const read = (p: string) => readFileSync(resolve(web, p), "utf8");
const { COMPETITORS, TODOPIA, INDEX } = data;
const pages = renderAll(data);
const dollars = (s: string) => Number(/\$([\d.]+)/.exec(s)?.[1]);

describe("the generated pages", () => {
  it.each(pages.map(([path]) => path))("%s is committed exactly as scripts/compare/generate.mjs writes it", (path) => {
    const html = pages.find(([p]) => p === path)?.[1];
    expect(existsSync(resolve(web, path)), `${path} missing: run node scripts/compare/generate.mjs`).toBe(true);
    expect(read(path), `${path} is stale: run node scripts/compare/generate.mjs`).toBe(html);
  });

  it.each(pages)("%s: one module script, no inline script or style (the CSP), its canonical address", (path, html) => {
    expect(html.match(/<script\b[^>]*>/g)).toEqual(['<script type="module" src="/src/landing/compare.ts">']);
    expect(html).not.toMatch(/<style/i);
    expect(html).not.toMatch(/\sstyle=/i);
    const at = "/" + path.replace(/\/index\.html$/, "");
    expect(html).toContain(`<link rel="canonical" href="https://todopia.app${at}" />`);
    expect(html).toMatch(/<title>[^<]*alternative[^<]*<\/title>/i);
  });

  it.each(pages)("%s: links into the app carry no UTM tag (stats.ts adds the visit's own touch)", (_path, html) => {
    const appLinks = [...html.matchAll(/href="(\/app\/[^"]*)"/g)].map((m) => m[1]);
    expect(appLinks.length).toBeGreaterThan(0);
    for (const href of appLinks) expect(href).not.toMatch(/utm_|ref=/);
  });

  it("the index links every comparison, and every comparison links the index and the others", () => {
    const index = pages.find(([p]) => p === "alternatives/index.html")?.[1] ?? "";
    for (const c of COMPETITORS) {
      expect(index).toContain(`href="/vs/${c.slug}"`);
      const page = pages.find(([p]) => p === `vs/${c.slug}/index.html`)?.[1] ?? "";
      expect(page).toContain('href="/alternatives"');
      for (const o of COMPETITORS.filter((x) => x !== c)) expect(page).toContain(`href="/vs/${o.slug}"`);
    }
  });

  it("no sitemap yet (the owner's indexing rule: it waits for the owner, after these pages and a blog)", () => {
    expect(existsSync(resolve(web, "public/sitemap.xml"))).toBe(false);
    expect(read("public/robots.txt")).not.toMatch(/sitemap/i);
  });
});

describe.each(COMPETITORS.map((c) => [c.name, c] as const))("%s's facts", (_name, c) => {
  const ids = new Set(c.sources.map((s) => s.id));

  it("were checked on a real day, and every source is an https page", () => {
    expect(c.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Number.isNaN(Date.parse(c.checked))).toBe(false);
    for (const s of c.sources) expect(s.url).toMatch(/^https:\/\/[^\s"]+$/);
    expect(ids.size).toBe(c.sources.length);
  });

  it("every claim cites a defined source (or says how an absence was checked), and every source is cited", () => {
    const cited = new Set<string>();
    for (const r of c.rows) {
      const src = r.them.src ?? [];
      expect(src.length > 0 || !!r.them.unsourced, `${c.slug} "${r.label}" cites nothing`).toBe(true);
      for (const id of src) cited.add(id);
    }
    for (const p of c.price) {
      expect(p.src.length).toBeGreaterThan(0);
      for (const id of p.src) cited.add(id);
    }
    for (const id of cited) expect(ids, `${c.slug}: unknown source ${id}`).toContain(id);
    expect([...ids].filter((id) => !cited.has(id))).toEqual([]);
  });

  it("the table's price row and the price card agree", () => {
    const row = c.rows.find((r) => r.ours === "price");
    const [card] = c.price;
    expect(card).toBeDefined();
    expect(row?.them.text).toContain(card?.yearly);
    expect(row?.them.text).toContain(/\$[\d.]+/.exec(card?.monthly ?? "")?.[0]);
  });

  it("the price headline is true arithmetic against todopia's yearly price", () => {
    const ours = dollars(TODOPIA.price.yearly);
    const theirs = dollars(c.price[0]?.yearly ?? "");
    const t = c.priceTitle;
    const parts: Record<string, number> = { half: 2, third: 3, quarter: 4, fifth: 5, sixth: 6, seventh: 7 };
    const under = /^(?:Under|Less than) an? (\w+) of/.exec(t);
    const less = /^\$(\d+) a year less than/.exec(t);
    const part = under?.[1] ? parts[under[1]] : undefined;
    if (under) {
      expect(part, t).toBeDefined();
      expect(ours * (part ?? 0)).toBeLessThan(theirs);
    } else if (less) {
      expect(theirs - ours).toBe(Number(less[1]));
    } else {
      expect(t).toMatch(/^Less than /);
      expect(ours).toBeLessThan(theirs);
    }
  });

  it("every row names a todopia cell that exists", () => {
    for (const r of c.rows) if (typeof r.ours === "string") expect(TODOPIA.cells).toHaveProperty(r.ours);
  });
});

describe("todopia's own column", () => {
  const landing = read("index.html");

  it("prices match the landing's Pro row and the lifetime ladder's first step", () => {
    expect(TODOPIA.price.yearly).toBe("$48");
    expect(landing).toMatch(/<p class="plan-line-price">\$48 <span>a year/);
    expect(TODOPIA.price.monthly).toContain("$5.99");
    expect(landing).toContain("$5.99 monthly");
    expect(TODOPIA.price.lifetime).toContain(`from $${LADDER.start}`);
    expect(TODOPIA.cells.lifetime?.text).toContain(`from $${LADDER.start}`);
    expect(TODOPIA.cells.price?.text).toBe("$48 a year, or $5.99 a month");
  });

  it("the trial promise matches the landing's", () => {
    expect(landing).toContain("Free for 14 days, no card.");
    expect(TODOPIA.cells.trial?.text).toBe("14 days, no card");
  });

  it("the self-host command is the selfhost README's", () => {
    const readme = readFileSync(resolve(web, "../selfhost/README.md"), "utf8");
    expect(readme).toContain(`git clone ${TODOPIA.repo}.git`);
    expect(readme).toContain("cd todopia/selfhost");
    expect(readme).toContain("docker compose up -d --build");
  });

  it("the index's columns are rows of every comparison", () => {
    for (const k of INDEX.columns) for (const c of COMPETITORS) expect(c.rows.some((r) => r.ours === k)).toBe(true);
  });
});
