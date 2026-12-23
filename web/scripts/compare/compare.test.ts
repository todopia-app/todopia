import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LADDER } from "../../src/landing/founding-ladder";
import { ICON_SOURCES } from "./app-icons.mjs";
import { GUIDES } from "./guides.mjs";
import * as data from "./pages.mjs";
import { catalog } from "../../src/lib/assistants/catalog";
import { CITE, guideSourceNumbers } from "./render-guide.mjs";
import { esc, longDate, pairRows, pairSource, pairSourceNumbers, renderAll } from "./render.mjs";
import { demoWindow } from "./window.mjs";

// The compare pages (spec docs/specs/2026-12-05-compare-pages-design.md): honest, sourced, in step with the landing's
// prices, and the committed HTML always what the generator makes.
const web = resolve(import.meta.dirname, "../..");
const read = (p: string) => readFileSync(resolve(web, p), "utf8");
const { COMPETITORS, TODOPIA, INDEX, HEAD_TO_HEAD } = data;
const pages = renderAll(data);
const AI = "ai/index.html";
const comparePages = pages.filter(([p]) => p !== AI);
const dollars = (s: string) => Number(/\$([\d.]+)/.exec(s)?.[1]);
const amounts = (s: string) => (s.match(/\$\d+(?:\.\d+)?/g) ?? []).map((m) => Number(m.slice(1)));
const citedIn = (s: string) => [...s.matchAll(CITE)].flatMap((m) => (m[1] ?? "").split(","));

describe("the generated pages", () => {
  it.each(pages.map(([path]) => path))("%s is committed exactly as scripts/compare/generate.mjs writes it", (path) => {
    const html = pages.find(([p]) => p === path)?.[1];
    expect(existsSync(resolve(web, path)), `${path} missing: run node scripts/compare/generate.mjs`).toBe(true);
    expect(read(path), `${path} is stale: run node scripts/compare/generate.mjs`).toBe(html);
  });

  it.each(pages)("%s: no inline script or style (the CSP), its canonical address", (path, html) => {
    expect(html).not.toMatch(/<style/i);
    expect(html).not.toMatch(/\sstyle=/i);
    const at = "/" + path.replace(/\/index\.html$/, "");
    expect(html).toContain(`<link rel="canonical" href="https://todopia.app${at}" />`);
  });

  it.each(comparePages)("%s: one module script, a title about alternatives (a guide's starts with its query, below)", (path, html) => {
    expect(html.match(/<script\b[^>]*>/g)).toEqual(['<script type="module" src="/src/landing/compare.ts">']);
    if (!path.startsWith("guides/")) expect(html).toMatch(/<title>[^<]*alternative[^<]*<\/title>/i);
  });

  it.each(comparePages)("%s: a title and a description short enough for a result, and none of the facts' own markup in the text", (_path, html) => {
    expect(/<title>([^<]*)<\/title>/.exec(html)?.[1]?.length).toBeLessThan(60);
    expect(/<meta name="description" content="([^"]*)"/.exec(html)?.[1]?.length).toBeLessThanOrEqual(165);
    expect(html.slice(html.indexOf("<main"), html.indexOf("</main>"))).not.toMatch(/\{[a-z]|\]\(/);
  });

  it("no paragraph of the readable part is on two comparisons", () => {
    const seen = new Map<string, string>();
    for (const p of [...COMPETITORS, ...HEAD_TO_HEAD]) {
      for (const text of [p.lead, ...p.detail.parts.map((x) => x.text)]) {
        expect(seen.get(text), text.slice(0, 60)).toBeUndefined();
        seen.set(text, p.slug);
      }
    }
  });

  it("a comparison links only to pages that exist", () => {
    for (const [path, html] of comparePages)
      for (const m of html.matchAll(/href="(\/(?:vs|guides|alternatives|ai)[^"#]*)/g)) expect(pages.some(([p]) => p === `${(m[1] ?? "").slice(1)}/index.html`), `${path} → ${m[1]}`).toBe(true);
  });

  it.each(pages)("%s: links into the app carry no UTM tag (stats.ts adds the visit's own touch)", (_path, html) => {
    const appLinks = [...html.matchAll(/href="(\/app\/[^"]*)"/g)].map((m) => m[1]);
    expect(appLinks.length).toBeGreaterThan(0);
    for (const href of appLinks) expect(href).not.toMatch(/utm_|ref=/);
  });

  it("the /ai page is in the list, with its own one script", () => {
    const html = pages.find(([p]) => p === AI)?.[1] ?? "";
    expect(html.match(/<script\b[^>]*>/g)).toEqual(['<script type="module" src="/src/landing/ai.ts">']);
  });

  it("the index links every comparison, and every comparison links the index and the others", () => {
    const index = pages.find(([p]) => p === "alternatives/index.html")?.[1] ?? "";
    for (const c of COMPETITORS) {
      expect(index).toContain(`href="/vs/${c.slug}"`);
      const page = pages.find(([p]) => p === `vs/${c.slug}/index.html`)?.[1] ?? "";
      expect(page).toContain('href="/alternatives"');
      for (const o of COMPETITORS.filter((x) => x !== c)) expect(page).toContain(`href="/vs/${o.slug}"`);
      for (const h of HEAD_TO_HEAD) expect(page).toContain(`href="/vs/${h.slug}"`);
    }
    for (const h of HEAD_TO_HEAD) {
      expect(index).toContain(`href="/vs/${h.slug}"`);
      const page = pages.find(([p]) => p === `vs/${h.slug}/index.html`)?.[1] ?? "";
      expect(page).toContain('href="/alternatives"');
      for (const c of COMPETITORS) expect(page).toContain(`href="/vs/${c.slug}"`);
    }
  });
});

// The foot of a page (owner 2026-12-23): a card per comparison, the sources folded, both whole in the HTML.
describe("the foot of a comparison", () => {
  const footed = comparePages.filter(([p]) => p !== "alternatives/index.html");

  it.each(footed)("%s: every card is one link with an icon, a name and a line", (_path, html) => {
    const nav = html.slice(html.indexOf('<nav class="others"'), html.indexOf("</nav>", html.indexOf('<nav class="others"')));
    const cards = [...nav.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1] ?? "");
    expect(cards).toHaveLength(COMPETITORS.length + HEAD_TO_HEAD.length + GUIDES.length);
    for (const card of cards) {
      expect(card.match(/<a /g)).toHaveLength(1);
      expect(card).toContain('class="app-icon');
      expect(card).toMatch(/<strong>[^<]+<\/strong> <span>[^<]+<\/span>/);
    }
  });

  it.each(footed)("%s: the sources are folded and counted, and every footnote has its source there", (_path, html) => {
    const sources = html.slice(html.indexOf('<section id="sources"'), html.indexOf('<nav class="others"'));
    expect(sources).toContain("<details>");
    const ids = [...sources.matchAll(/<li id="(src-\d+)">/g)].map((m) => m[1]);
    expect(sources).toContain(`<span>${ids.length} pages, read on `);
    const cited = new Set([...html.matchAll(/class="ref" href="#(src-\d+)"/g)].map((m) => m[1]));
    expect([...cited].sort()).toEqual([...ids].sort());
  });

  it("the prices' own page is linked in plain sight, under the table and under the price, on the day the data has", () => {
    for (const c of COMPETITORS) {
      const html = pages.find(([p]) => p === `vs/${c.slug}/index.html`)?.[1] ?? "";
      const url = c.sources.find((s) => s.id === c.price[0]?.src[0])?.url ?? "";
      for (const id of ["side-by-side", "price"]) {
        const section = html.slice(html.indexOf(`<section id="${id}">`), html.indexOf("</section>", html.indexOf(`<section id="${id}">`)));
        const note = section.slice(section.lastIndexOf('<p class="note">'));
        expect(note, `${c.slug} #${id}`).toContain(`<a href="${esc(url)}" rel="nofollow noopener">`);
        expect(note).toContain(`read on ${longDate(c.checked)}. <a href="#sources">All sources</a>`);
      }
    }
  });

  it("every app icon says where it was taken from, is on a page, and has its size and an empty alt", () => {
    const all = pages.map(([, html]) => html).join("");
    for (const [slug, url] of Object.entries(ICON_SOURCES)) {
      expect(url).toMatch(/^https:\/\//);
      expect(all, slug).toContain(`/landing/apps/${slug}.webp`);
    }
    for (const [img, slug] of all.matchAll(/<img class="app-icon" src="\/landing\/apps\/([\w-]+)\.webp"[^>]*>/g)) {
      expect(ICON_SOURCES).toHaveProperty(slug ?? "");
      expect(img).toMatch(/alt="" width="(\d+)" height="\1" loading="lazy"/);
    }
  });

  it("a card's price is the one on its app's page, and todopia's its own", () => {
    for (const c of COMPETITORS) {
      const [theirs, ours] = c.line.match(/\$[\d.]*\d/g) ?? [];
      if (theirs) expect(theirs, c.slug).toBe(c.price[0]?.yearly);
      if (ours) expect(ours, c.slug).toBe(TODOPIA.price.yearly);
    }
  });
});

// The live demo in place of pictures (owner 2026-12-20): the landing's own window with each page's few tabs.
describe("the live demo", () => {
  const landing = read("index.html");
  const scenesOf = (html: string) => [...html.matchAll(/role="tab"[^>]* data-scene="(\w+)"/g)].map((m) => m[1]);
  const windows: [string, string[]][] = [
    ...COMPETITORS.map((c): [string, string[]] => [`vs/${c.slug}/index.html`, c.scenes]),
    ...HEAD_TO_HEAD.map((h): [string, string[]] => [`vs/${h.slug}/index.html`, h.ours.scenes]),
    ["alternatives/index.html", INDEX.scenes],
    ...GUIDES.map((g): [string, string[]] => [`guides/${g.slug}/index.html`, g.sections.flatMap((s) => s.demo ?? [])]),
  ];

  it("is on every comparison", () => expect(windows.map(([p]) => p).sort()).toEqual(comparePages.map(([p]) => p).sort()));

  it.each(windows)("%s: its own tabs in order, the first one open with its caption", (path, scenes) => {
    const html = pages.find(([p]) => p === path)?.[1] ?? "";
    expect(html.match(/data-features/g)).toHaveLength(1);
    expect(scenesOf(html)).toEqual(scenes);
    expect(new Set(scenes).size).toBe(scenes.length);
    for (const id of scenes) expect(scenesOf(landing)).toContain(id);
    const selected = [...html.matchAll(/<button[^>]*role="tab"[^>]*>/g)].filter((m) => m[0].includes('aria-selected="true"'));
    expect(selected.map((m) => /data-scene="(\w+)"/.exec(m[0])?.[1])).toEqual([scenes[0]]);
    const captions = [...html.matchAll(/<p data-caption="(\w+)"( hidden)?/g)].map((m) => [m[1], !!m[2]]);
    expect(captions.filter(([id]) => id !== "yours")).toEqual(scenes.map((id, i) => [id, i > 0]));
  });

  it.each(comparePages)("%s: no recording, and every picture it names exists", (_path, html) => {
    expect(html).not.toContain("<video");
    for (const m of html.matchAll(/(?:src|srcset)="(\/landing\/[^"]+)"/g)) expect(existsSync(resolve(web, "public", (m[1] ?? "").slice(1))), m[1]).toBe(true);
  });

  it("opens on Plan, whose picture stands in for the app, and takes only the landing's scenes", () => {
    expect(() => demoWindow(["goals", "plan"])).toThrow(/plan/);
    expect(() => demoWindow(["plan", "habits"])).toThrow(/habits/);
  });

  it("far down a page its picture loads late; in a hero it loads first", () => {
    expect(demoWindow(["plan"], { below: true })).toMatch(/demo-light\.webp"[^>]*loading="lazy"/);
    expect(demoWindow(["plan"])).toMatch(/demo-light\.webp"[^>]*fetchpriority="high"/);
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
    for (const id of citedIn([c.lead, ...c.detail.parts.map((p) => p.text), ...c.better.map((b) => b.text)].join(" "))) cited.add(id);
    for (const p of [...c.price, ...(c.news?.points ?? [])]) {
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
    if (card?.yearly === "Free" || card?.once) expect(card.monthly).toBe("");
    else expect(row?.them.text).toContain(/\$[\d.]+/.exec(card?.monthly ?? "")?.[0]);
  });

  it("the price headline is true arithmetic against todopia's yearly price (a free app's says it is free)", () => {
    if (c.price[0]?.yearly === "Free") return expect(c.priceTitle).toMatch(/ is free\b/);
    if (c.price[0]?.once) return expect(c.priceTitle).toBe("Both are paid once");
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

  it("a price in its text is one its price card or table has, or todopia's", () => {
    const known = amounts([c.rows.find((r) => r.ours === "price")?.them.text, ...c.price.flatMap((p) => [p.yearly, p.monthly, p.note ?? ""]), TODOPIA.price.yearly, TODOPIA.price.lifetime].join(" "));
    // Things on a Mac, an iPad and an iPhone; todopia's year three times.
    const sums = c.price[0]?.once ? [Math.round(amounts(c.rows.find((r) => r.ours === "price")?.them.text ?? "").reduce((a, b) => a + b, 0) * 100) / 100, dollars(TODOPIA.price.yearly) * 3] : [];
    for (const n of amounts([c.title, c.description, c.lead, c.card, c.line, ...c.end, ...c.detail.parts.map((p) => p.text), ...c.better.map((b) => b.text)].join(" "))) expect([...known, ...sums]).toContain(n);
  });

  it("every row names a todopia cell that exists", () => {
    for (const r of c.rows) if (typeof r.ours === "string") expect(TODOPIA.cells).toHaveProperty(r.ours);
  });
});

// Microsoft retires the To Do apps on 2027-06-30 (its own pages, read 2026-12-20): the page says that and no more.
describe("the Microsoft To Do page", () => {
  const html = pages.find(([p]) => p === "vs/microsoft-to-do/index.html")?.[1] ?? "";
  const text = html.replace(/<[^>]*>/g, " ");

  it("says what is happening above the table, with sources, and that the import is there today", () => {
    const news = html.slice(html.indexOf('<section id="news">'), html.indexOf('<section id="side-by-side">'));
    expect(news).toContain("The To Do apps retire on June 30, 2027");
    expect(news.match(/<sup><a class="ref" href="#src-\d+"/g)).toHaveLength(3);
    expect(news).toContain("todopia reads your lists straight from your Microsoft account today");
    expect(text).toContain("Import from Microsoft To Do");
    expect(pages.map(([, page]) => page).join("\n")).not.toMatch(/no import from To Do|can't read a To Do account/);
  });

  it("gives one date, and never says the tasks are deleted or the service is shut down", () => {
    expect(new Set([...text.matchAll(/(?:January|February|March|April|May|June|July) (?:\d+, )?2027/g)].map((m) => m[0]))).toEqual(new Set(["June 30, 2027", "June 2027"]));
    expect(text).toContain("The date itself deletes nothing");
    expect(text).not.toMatch(/shut(?:s|ting)? down|will be deleted|lose your/i);
  });

  it("names a free app's price without \"a year\"", () => expect(html).toContain('<p class="price-big">Free</p>'));
});

describe.each(HEAD_TO_HEAD.map((h) => [h.slug, h] as const))("the head-to-head %s", (slug, h) => {
  const page = pages.find(([p]) => p === `vs/${slug}/index.html`)?.[1] ?? "";
  const [a, b] = [h.a, h.b].map((s) => COMPETITORS.find((c) => c.slug === s));
  const own = new Set(h.sources.map((s) => s.id));

  it("names two competitors that have pages, checked on a real day, its own sources https pages", () => {
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(Number.isNaN(Date.parse(h.checked))).toBe(false);
    for (const s of h.sources) expect(s.url).toMatch(/^https:\/\/[^\s"]+$/);
    expect(own.size).toBe(h.sources.length);
  });

  it("reads its shared rows from both competitors' pages, so a fact stays written once", () => {
    const rows = pairRows(h, COMPETITORS);
    for (const key of h.rows.filter((r): r is string => typeof r === "string")) {
      const theirs = (c: typeof a) => c?.rows.find((x) => x.ours === key);
      const row = rows.find((r) => r.label === theirs(a)?.label);
      expect(row?.a.text, key).toBe(theirs(a)?.them.text);
      expect(row?.b.text, key).toBe(theirs(b)?.them.text);
    }
  });

  it("every cell and every reason cites a source that resolves, and every source of its own is cited", () => {
    for (const r of pairRows(h, COMPETITORS))
      for (const c of [r.a, r.b]) expect((c.src?.length ?? 0) > 0 || !!c.unsourced, `"${r.label}" cites nothing`).toBe(true);
    for (const r of [...h.pick.a, ...h.pick.b]) expect(r.src.length, r.text).toBeGreaterThan(0);
    for (const p of h.detail.parts) expect(citedIn(p.text).length, p.title).toBeGreaterThan(0);
    const cited = [...pairSourceNumbers(h, COMPETITORS).keys()];
    for (const id of cited) expect(() => pairSource(h, COMPETITORS, id)).not.toThrow();
    expect([...own].filter((id) => !cited.includes(id))).toEqual([]);
  });

  it("the price headline is true arithmetic between the two plans (with a free app, that it is free)", () => {
    const free = [a, b].find((c) => c?.price[0]?.yearly === "Free");
    if (free) return expect(h.priceTitle).toMatch(/^To Do is free\b/);
    const m = /^(\w+) costs about \$(\d+) a year less$/.exec(h.priceTitle);
    expect(m, h.priceTitle).not.toBeNull();
    const yearly = (c: typeof a) => dollars(c?.price[0]?.yearly ?? "");
    const [cheap, dear] = yearly(a) < yearly(b) ? [a, b] : [b, a];
    expect(m?.[1]).toBe(cheap?.name);
    expect(Math.round(yearly(dear) - yearly(cheap))).toBe(Number(m?.[2]));
  });

  it("is about the two apps until the third option: no todopia column, no app link before it", () => {
    const thead = /<thead>([\s\S]*?)<\/thead>/.exec(page)?.[1] ?? "";
    expect([...thead.matchAll(/<th scope="col">([^<]+)<\/th>/g)].map((m) => m[1])).toEqual([a?.name, b?.name]);
    const main = page.slice(page.indexOf("<main"));
    expect(main.indexOf('href="/app/')).toBeGreaterThan(main.indexOf('id="third-option"'));
  });
});

// The guides (spec, "Guides"): an answer to a search, sourced as the comparisons are, todopia named as one option and as ours.
describe.each(GUIDES.map((g) => [g.slug, g] as const))("the guide %s", (slug, g) => {
  const html = pages.find(([p]) => p === `guides/${slug}/index.html`)?.[1] ?? "";
  const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));

  it("was checked on a real day; its sources are https pages, each one cited", () => {
    expect(Number.isNaN(Date.parse(g.checked))).toBe(false);
    for (const s of g.sources) expect(s.url).toMatch(/^https:\/\/[^\s"]+$/);
    expect(new Set(g.sources.map((s) => s.id)).size).toBe(g.sources.length);
    expect([...guideSourceNumbers(g).keys()].sort()).toEqual(g.sources.map((s) => s.id).sort());
  });

  it("has one h1, and a title that starts with it and is short enough for a result", () => {
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(g.title.toLowerCase().startsWith(g.h1.join(" ").toLowerCase())).toBe(true);
    expect(g.title.length).toBeLessThan(60);
    expect(g.description.length).toBeLessThanOrEqual(165);
  });

  it("says who wrote it, and leaves none of its own markup in the text", () => {
    expect(main).toContain("Written by the makers of todopia.");
    expect(main).not.toMatch(/[{}]|\[\[|\]\]|\]\(/);
  });

  it("every app but todopia cites a source for its price, platforms and calendar", () => {
    for (const r of g.sections.flatMap((s) => s.table?.kind === "apps" ? s.table.groups.flatMap((x) => x.rows) : [])) {
      if (r.ours) continue;
      for (const c of r.cells.slice(0, 3)) expect(typeof c === "string" ? c : c.text, r.name).toMatch(/\{[a-z,]+\}$/);
    }
  });

  it("links only to pages that exist, and every comparison and the index link it", () => {
    for (const m of main.matchAll(/href="(\/(?:vs|guides|alternatives)[^"#]*)/g)) expect(pages.some(([p]) => p === `${(m[1] ?? "").slice(1)}/index.html`), m[1]).toBe(true);
    for (const [path, page] of comparePages) if (path !== `guides/${slug}/index.html`) expect(page, path).toContain(`href="/guides/${slug}"`);
  });

  it("every Lifetime price is a field the server's offer fills, and hides once the ladder is closed", () => {
    const fields = main.match(/<span data-founding="price">\$49<\/span>/g) ?? [];
    expect(fields.length).toBeGreaterThan(0);
    const outside = main.replace(/<(tr|p)\b[^>]* data-founding-offer>[\s\S]*?<\/\1>/g, "").replace(/<span data-founding-offer>(?:<span[^>]*>[^<]*<\/span>|[^<])*<\/span>/g, "");
    expect(outside).not.toContain("data-founding");
    expect(outside).not.toMatch(/\$49(?!\.)/);
    if (/goes up by/.test(main)) expect(main).toContain(`$${LADDER.step} after every ${LADDER.perTier} sales, to $${LADDER.capPrice} at most`);
  });
});

describe("the guides' numbers", () => {
  const rows = (slug: string, id: string) => GUIDES.find((g) => g.slug === slug)?.sections.find((s) => s.id === id)?.table?.groups.flatMap((x) => x.rows) ?? [];

  it("TickTick's cost over the years is its comparison's price, multiplied", () => {
    const price = COMPETITORS.find((c) => c.slug === "ticktick")?.price[0];
    const cost = rows("ticktick-pricing", "cost").map((r) => r.cells.map((c) => dollars(String(c))));
    const times = (n: number) => [1, 3, 5].map((y) => Math.round(n * y * 100) / 100);
    expect(cost.slice(0, 3)).toEqual([times(dollars(price?.yearly ?? "")), times(dollars(price?.monthly ?? "") * 12), times(dollars(TODOPIA.price.yearly))]);
  });

  it("the planners' title counts them", () => {
    const guide = GUIDES.find((g) => g.slug === "planner-apps-without-subscription");
    expect(guide?.title).toContain(`: ${rows("planner-apps-without-subscription", "compare").length} compared`);
  });
});

describe("todopia's own column", () => {
  const landing = read("index.html");

  it("prices match the landing's year card and the lifetime ladder's first step; no subscription (ADR 0088)", () => {
    expect(TODOPIA.price.yearly).toBe("$29");
    expect(landing).toMatch(/<article class="pay-card" data-plan="year-pass">\s*<h3>1 year<\/h3>\s*<p class="pay-price">\$29<\/p>/);
    expect(TODOPIA.price.terms).toBe("one payment, no subscription");
    expect(TODOPIA.price.lifetime).toContain(`from $${LADDER.start}`);
    expect(TODOPIA.cells.lifetime?.text).toContain(`from $${LADDER.start}`);
    expect(TODOPIA.cells.price?.text).toBe(`$29 a year, paid once; or Lifetime from $${LADDER.start}`);
  });

  it("the trial promise matches the landing's", () => {
    expect(landing).toContain("Free for 14 days, no card.");
    expect(TODOPIA.cells.trial?.text).toBe("14 days, no card");
  });

  it("the index counts its planners: every comparison and todopia", () => {
    const words = ["six", "seven", "eight", "nine", "ten"];
    const index = pages.find(([p]) => p === "alternatives/index.html")?.[1] ?? "";
    expect(/<h2>(\w+) planners, side by side<\/h2>/.exec(index)?.[1]?.toLowerCase()).toBe(words[COMPETITORS.length + 1 - 6]);
    expect(INDEX.description.startsWith(`${words[COMPETITORS.length + 1 - 6]?.replace(/^./, (l) => l.toUpperCase())} planners`)).toBe(true);
  });

  it("the index's columns are rows of every comparison", () => {
    for (const k of INDEX.columns) for (const c of COMPETITORS) expect(c.rows.some((r) => r.ours === k)).toBe(true);
  });
});

// The public /ai page (docs/specs/2026-12-13-ai-assistants-design.md §1.3): the one catalogue Settings shows, plain words
// above "For developers", the technical part last and collapsed.
describe("the /ai page", () => {
  const html = pages.find(([p]) => p === AI)?.[1] ?? "";
  const at = html.indexOf('<details class="ai-dev"');
  const above = html.slice(0, at);
  const below = html.slice(at);
  const prose = above.replace(/<pre\b[\s\S]*?<\/pre>/g, " ").replace(/<[^>]*>/g, " ");

  it("ends in a collapsed For developers part", () => {
    expect(at).toBeGreaterThan(0);
    expect(html.slice(at, at + 200)).not.toContain(" open");
    expect(below).toContain("For developers");
    expect(below).toContain("https://todopia.app/mcp");
    expect(below).toMatch(/OAuth 2\.1/);
    expect(below).toMatch(/PKCE/);
  });

  it("keeps the technical words under For developers (a terminal command and the address in a step are the catalogue's)", () => {
    expect(prose).not.toMatch(/\b(?:MCP|OAuth|JSON|PKCE)\b/);
    expect(prose).not.toMatch(/\b(?:tokens?|endpoints?|servers?|transport|HTTP)\b/i);
  });

  it("has a tile and its steps for every assistant of the catalogue, and its commands under For developers", () => {
    for (const e of catalog("https://todopia.app")) {
      expect(above).toContain(`id="assistant-${e.key}"`);
      expect(above).toContain(`>${e.name}<`);
      for (const line of e.command?.split("\n") ?? []) expect(below).toContain(esc(line));
    }
  });

  it("is valid in one way a browser repairs silently: no block element inside a paragraph", () => {
    for (const m of html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)) expect(m[1], m[0].slice(0, 60)).not.toMatch(/<(?:div|ul|ol|pre|p|h[1-6]|table|section)\b/);
  });

  it("promises no calendar events: assistants do not receive connected calendars' events in this version", () => {
    const canAt = above.indexOf("<h3>It can</h3>");
    const cantAt = above.indexOf("<h3>It can't</h3>");
    expect(canAt).toBeGreaterThan(0);
    expect(cantAt).toBeGreaterThan(canAt);
    expect(above.slice(canAt, cantAt)).not.toMatch(/event|meeting/i);
    expect(above.slice(cantAt)).toMatch(/See the events of the calendars you connected/);
    expect(prose).not.toMatch(/meeting/i);
  });

  it("shows no asset that does not exist (no loop yet)", () => {
    for (const m of html.matchAll(/(?:src|srcset|href)="(\/landing\/[^"]+)"/g)) expect(existsSync(resolve(web, "public", (m[1] ?? "").slice(1))), m[1]).toBe(true);
    expect(html).not.toContain("<video");
  });
});
