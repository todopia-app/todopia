// The compare pages (`/vs/<slug>`, `/alternatives`, and through `render-guide.mjs` `/guides/<slug>`; spec docs/specs/2026-12-05-compare-pages-design.md): static HTML
// rendered from the facts in `pages.mjs`, so the pages share one look and todopia's own column is written once.
// `generate.mjs` writes the files; `compare.test.ts` fails when a committed page differs from what this renders.
// Pure functions: no file system, no clock (the date checked is part of the data; the logos are read by logos.mjs, the
// landing's demo window by window.mjs).

/** @typedef {import("./pages.mjs").Cell} Cell */
/** @typedef {import("./pages.mjs").Competitor} Competitor */
/** @typedef {import("./pages.mjs").HeadToHead} HeadToHead */
/** @typedef {import("./pages.mjs").PairRow} PairRow */

import { catalog } from "../../src/lib/assistants/catalog.ts";
import { renderAi } from "./ai.mjs";
import { GUIDES } from "./guides.mjs";
import { LOGOS } from "./logos.mjs";
import { appIcon, lineIcon } from "./app-icons.mjs";
import { CITE, inline, renderGuide } from "./render-guide.mjs";
import { demoWindow } from "./window.mjs";

const SITE = "https://todopia.app";

/** HTML-escapes text for an element's content or a double-quoted attribute. */
export function esc(/** @type {string} */ s) {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

/** "2026-12-05" → "5 December 2026" (the date is a plain calendar date: no time zone is involved). */
export function longDate(/** @type {string} */ iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${d} ${months[m - 1]} ${y}`;
}

const MARK = {
  yes: { glyph: "✓", word: "Yes" },
  no: { glyph: "—", word: "No" },
  part: { glyph: "◐", word: "Partly" },
};

/** One cell of the table: a mark (seen) with its word (read aloud), the text (escaped unless `html` renders it), and its source numbers. */
export function cell(/** @type {Cell} */ c, /** @type {Map<string, number>} */ srcNo, html = esc) {
  const mark = c.mark ? `<span class="mark ${c.mark}" aria-hidden="true">${MARK[c.mark].glyph}</span><span class="visually-hidden">${MARK[c.mark].word}. </span>` : "";
  const refs = (c.src ?? [])
    .map((id) => {
      const n = srcNo.get(id);
      if (n === undefined) throw new Error(`unknown source "${id}"`);
      return `<a class="ref" href="#src-${n}" aria-label="Source ${n}">${n}</a>`;
    })
    .join("");
  return `${mark}<span class="cell-text">${html(c.text)}</span>${refs ? `<sup>${refs}</sup>` : ""}`;
}

/** The top of a page: the head and the bar. `css` is the page's one sheet (the compare pages' unless it names its own);
 *  `demo`: the page has the live demo, and the bar leaves the screen to it, as on the landing. */
export function head(/** @type {{title: string, description: string, path: string, css?: string, demo?: boolean}} */ p) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="dark light" />
    <title>${esc(p.title)}</title>
    <meta name="description" content="${esc(p.description)}" />
    <link rel="icon" type="image/png" sizes="64x64" href="/favicon.png" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <link rel="canonical" href="${SITE}${p.path}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="todopia" />
    <meta property="og:url" content="${SITE}${p.path}" />
    <meta property="og:title" content="${esc(p.title)}" />
    <meta property="og:description" content="${esc(p.description)}" />
    <meta property="og:image" content="${SITE}/landing/og.jpg" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="stylesheet" href="${p.css ?? "/src/landing/compare.css"}" />
  </head>
  <body>
    <header class="top${p.demo ? " top-demo" : ""}">
      <div class="bar">
        <a class="brand" href="/">
          <img src="/logo.webp" alt="" width="28" height="28" />
          <span>todopia</span>
        </a>
        <nav>
          <a href="/alternatives">Compare</a>
          <a href="/#pricing">Pricing</a>
          <a href="/app/signin">Sign in</a>
          <a class="button small" href="/app/signup">Start free</a>
        </nav>
      </div>
    </header>
`;
}

/** The foot of a page and its one script (`/src/landing/<script>.ts`: `compare` unless the page names its own). */
export function foot(/** @type {string} */ script = "compare") {
  return `
    <footer>
      <span>© 2026 todopia</span>
      <nav>
        <a href="/alternatives">Compare</a>
        <a href="/privacy">Privacy</a>
        <a href="/terms">Terms</a>
        <a href="/refund">Refunds</a>
        <a href="mailto:hello@todopia.app">hello@todopia.app</a>
      </nav>
    </footer>
    <script type="module" src="/src/landing/${script}.ts"></script>
  </body>
</html>
`;
}

export const FOOT = foot();

/** A page's two buttons: the trial, and Lifetime Pro for who is tired of paying every year (its price from `TODOPIA.price`). */
function actions(/** @type {import("./pages.mjs").Todopia} */ t) {
  const from = /from \$\d+/.exec(t.price.lifetime)?.[0];
  if (!from) throw new Error(`no Lifetime price in "${t.price.lifetime}"`);
  return `<div class="actions">
          <a class="button" href="/app/signup">Start free trial</a>
          <a class="button outline" href="/#pricing">Lifetime Pro ${esc(from)}</a>
        </div>`;
}

/** A claim's source numbers in one <sup>, so the sheet's separator stands between them. */
export const citations = (/** @type {string[]} */ ids, /** @type {Map<string, number>} */ srcNo) =>
  `<sup>${ids.map((id) => `<a class="ref" href="#src-${srcNo.get(id)}" aria-label="Source ${srcNo.get(id)}">${srcNo.get(id)}</a>`).join("")}</sup>`;

/** The way to the folded sources. */
export const ALL_SOURCES = '<a href="#sources">All sources</a>';

/** "sunsama.com/pricing", "ticktick.com/about/upgrade and the App Store": the pages prices were read on, linked in plain sight. */
export function readAt(/** @type {import("./pages.mjs").Source[]} */ list) {
  const stores = list.filter((s) => s.url.startsWith("https://apps.apple.com/")).length;
  const links = list.map(({ url, label }) => {
    // Several listings of one app (a Mac's, an iPad's) are told apart by their labels.
    const text = stores > 1 && url.startsWith("https://apps.apple.com/") ? label : url.startsWith("https://apps.apple.com/") ? "the App Store" : url.startsWith("https://play.google.com/") ? "Google Play" : url.replace(/^https:\/\/(?:www\.)?/, "");
    return `<a href="${esc(url)}" rel="nofollow noopener">${esc(text)}</a>`;
  });
  return links.length < 2 ? links.join("") : `${links.slice(0, -1).join(", ")} and ${links.at(-1)}`;
}

/** The pages a competitor's prices are from: the pricing page its card cites first, and the stores it cites beside it. */
function pricePages(/** @type {Competitor} */ c) {
  const ids = [...new Set(c.price.flatMap((p) => p.src))];
  return ids.map((id) => source(c, id)).filter((s, i) => i === 0 || /^https:\/\/(?:apps\.apple|play\.google)\.com\//.test(s.url));
}

/** "$60 a year", "$49.99 once" for an app that is bought, or "Free" alone. */
const perYear = (/** @type {import("./pages.mjs").Price} */ p) => `${esc(p.yearly)}${p.once ? " <span>once</span>" : p.monthly ? " <span>a year</span>" : ""}`;

/** The source ids a text cites (`{a,b}`), in its order. */
const cited = (/** @type {string} */ text) => [...text.matchAll(CITE)].flatMap((m) => m[1].split(","));

/** What only this page can say, a short text under each question, and for an app we import from the way in. */
function detailSection(/** @type {import("./pages.mjs").Detail} */ d, /** @type {string} */ eyebrow, /** @type {Map<string, number>} */ srcNo) {
  const way = d.import
    ? `
        ${d.import.stat ? `<p class="stat">${esc(d.import.stat)}</p>\n        ` : ""}<div class="actions">
          <a class="button" href="/app/signup">${esc(d.import.button)}</a>
        </div>
        <p class="note">Changed your mind? One click undoes the import.</p>`
    : "";
  return `
      <section id="detail">
        <p class="eyebrow">${esc(eyebrow)}</p>
        <h2>${esc(d.title)}</h2>
        <div class="detail">
${d.parts.map((p) => `          <h3>${esc(p.title)}</h3>\n          <p>${inline(p.text, srcNo)}</p>`).join("\n")}
        </div>${way}
      </section>
`;
}

/** What is happening to their app, as its own maker says it: three facts, each with its sources, and how to bring the tasks. */
function newsSection(/** @type {Competitor} */ c, /** @type {Map<string, number>} */ srcNo) {
  if (!c.news) return "";
  const { title, lead, points, moving } = c.news;
  return `      <section id="news">
        <p class="eyebrow">What is happening</p>
        <h2>${esc(title)}</h2>
        <p class="lead">${esc(lead)}</p>
        <ul class="facts">
${points.map((p) => `          <li>\n            <h3>${esc(p.title)}</h3>\n            <p>${esc(p.text)}${citations(p.src, srcNo)}</p>\n          </li>`).join("\n")}
        </ul>
        <p class="note">${esc(moving.text)}<br /><a href="mailto:hello@todopia.app?subject=${encodeURIComponent(moving.subject)}">${esc(moving.ask)}</a></p>
      </section>

`;
}

/** The two prices side by side: todopia's (written once, `TODOPIA.price`) and theirs. */
function priceSection(/** @type {Competitor} */ c, /** @type {import("./pages.mjs").Todopia} */ t, /** @type {Map<string, number>} */ srcNo) {
  const them = c.price
    .map(
      (p) => `<div class="price-plan">
              <p class="price-big">${perYear(p)}</p>
              <p class="price-alt">${esc(p.monthly || p.note || "")}${citations(p.src, srcNo)}</p>
              ${p.note && p.monthly ? `<p class="price-alt">${esc(p.note)}</p>` : ""}
            </div>`,
    )
    .join("\n            ");
  return `
      <section id="price">
        <p class="eyebrow">Price</p>
        <h2>${esc(c.priceTitle)}</h2>
        <div class="price-pair">
          <article class="price-card ours">
            <h3>todopia Pro</h3>
            <div class="price-plan">
              <p class="price-big">${esc(t.price.yearly)} <span>a year</span></p>
              <p class="price-alt">${esc(t.price.terms)}</p>
              <p class="price-alt">${esc(t.price.lifetime)}</p>
            </div>
            <a class="button small" href="/app/signup">Start free trial</a>
          </article>
          <article class="price-card">
            <h3>${esc(c.planName)}</h3>
            ${them}
          </article>
        </div>
        <p class="note">${esc(t.price.trial)} <a href="/#pricing">See every plan</a><br />Prices in USD. ${esc(c.name)}'s are from ${readAt(pricePages(c))}, read on ${esc(longDate(c.checked))}. ${ALL_SOURCES}${guidesAbout([c.slug])}</p>
      </section>
`;
}

/** The section every page shares: what open source means to a buyer, in two sentences, and the code. */
function openSection(/** @type {import("./pages.mjs").Todopia} */ t) {
  return `
      <section id="open-source">
        <p class="eyebrow">Open source</p>
        <h2>Yours to keep</h2>
        <p class="lead">${esc(t.open)}</p>
        <p class="note"><a href="${esc(t.repo)}">The code on GitHub</a></p>
      </section>
`;
}

/** A page's sources, numbered as they are cited, under one line that opens them (`compare.ts` opens it for a footnote). */
export function sourcesSection(/** @type {{intro: string, read: string, list: import("./pages.mjs").Source[]}} */ p) {
  return `
      <section id="sources" class="sources">
        <details>
          <summary><h2>Sources</h2> <span>${p.list.length} pages, read on ${esc(p.read)}</span></summary>
          <p>${esc(p.intro)} Spotted something out of date? <a href="mailto:hello@todopia.app">Tell us</a> and we fix it.</p>
          <ol>
${p.list.map((s, i) => `            <li id="src-${i + 1}">${esc(s.label)}: <a href="${esc(s.url)}" rel="nofollow noopener">${esc(s.url.replace(/^https:\/\//, ""))}</a></li>`).join("\n")}
          </ol>
        </details>
      </section>
`;
}

/** A competitor's source by its id. */
function source(/** @type {Competitor} */ c, /** @type {string} */ id) {
  const s = c.sources.find((x) => x.id === id);
  if (!s) throw new Error(`unknown source "${id}"`);
  return s;
}

/** The competitor a head-to-head names, by its slug. */
function competitor(/** @type {Competitor[]} */ all, /** @type {string} */ slug) {
  const c = all.find((x) => x.slug === slug);
  if (!c) throw new Error(`unknown competitor "${slug}"`);
  return c;
}

/** "TickTick vs Todoist": a head-to-head's name, from its two competitors. */
function pairName(/** @type {HeadToHead} */ h, /** @type {Competitor[]} */ all) {
  return `${competitor(all, h.a).name} vs ${competitor(all, h.b).name}`;
}

/** "TickTick pricing", linked: the guides about these apps, for the note under their prices. */
const guidesAbout = (/** @type {string[]} */ slugs) =>
  GUIDES.filter((g) => g.about.some((s) => slugs.includes(s)))
    .map((g) => ` <a href="/guides/${g.slug}">${esc(g.name)} in detail</a>`)
    .join("");

/** The other comparisons, the guides and the index: a card each, the whole card one link. */
export function others(/** @type {Competitor[]} */ all, /** @type {HeadToHead[]} */ pairs, /** @type {typeof GUIDES} */ guides, /** @type {string} */ current) {
  const card = (/** @type {string} */ href, /** @type {string} */ icons, /** @type {string} */ name, /** @type {string} */ line) => `          <li>
            <a class="other-card" href="${href}">
              ${icons}
              <span class="other-text"><strong>${esc(name)}</strong> <span>${esc(line)}</span></span>
            </a>
          </li>`;
  const icons = (/** @type {string[]} */ slugs) => `<span class="app-icons" aria-hidden="true">${slugs.map((s) => appIcon(competitor(all, s))).join("")}</span>`;
  const glyph = (/** @type {"once" | "table"} */ name) => `<span class="app-icons" aria-hidden="true">${lineIcon(name)}</span>`;
  const cards = [
    ...all.filter((c) => c.slug !== current).map((c) => card(`/vs/${c.slug}`, icons([c.slug]), `todopia vs ${c.name}`, c.line)),
    ...pairs.filter((h) => h.slug !== current).map((h) => card(`/vs/${h.slug}`, icons([h.a, h.b]), pairName(h, all), h.line)),
    ...guides.filter((g) => g.slug !== current).map((g) => card(`/guides/${g.slug}`, g.about.length ? icons(g.about) : glyph("once"), g.name, g.line)),
    card("/alternatives", glyph("table"), "All alternatives", "All of them in one table."),
  ].join("\n");
  return `
      <nav class="others" aria-label="Other comparisons">
        <h2>More comparisons</h2>
        <ul class="other-cards">
${cards}
        </ul>
      </nav>
`;
}

/** The sources a page cites, numbered by first use, in the order of its sections. */
function sourceNumbers(/** @type {Competitor} */ c) {
  /** @type {Map<string, number>} */
  const srcNo = new Map();
  const add = (/** @type {string[] | undefined} */ ids) => ids?.forEach((id) => srcNo.has(id) || srcNo.set(id, srcNo.size + 1));
  add(cited(c.lead));
  for (const p of c.news?.points ?? []) add(p.src);
  for (const r of c.rows) add(r.them.src);
  for (const p of [...c.detail.parts, ...c.better]) add(cited(p.text));
  for (const p of c.price) add(p.src);
  return srcNo;
}

/** "5 December 2026 and 11 December 2026": the days a page's facts were read, each once. */
function days(/** @type {string[]} */ isos) {
  const list = [...new Set(isos)].sort().map(longDate);
  return list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

/**
 * A head-to-head's rows: its own, and those read from both competitors' pages by key. Every source id comes out
 * qualified: "<slug>.<id>" for a competitor's source, the bare id for the page's own.
 * @returns {PairRow[]}
 */
export function pairRows(/** @type {HeadToHead} */ h, /** @type {Competitor[]} */ all) {
  const a = competitor(all, h.a);
  const b = competitor(all, h.b);
  const qualify = (/** @type {Competitor} */ c, /** @type {Cell} */ x) => ({ ...x, src: x.src?.map((id) => `${c.slug}.${id}`) });
  return h.rows.map((r) => {
    if (typeof r !== "string") return r;
    const ra = a.rows.find((x) => x.ours === r);
    const rb = b.rows.find((x) => x.ours === r);
    if (!ra || !rb) throw new Error(`${h.slug}: "${r}" is not a row of both ${a.slug} and ${b.slug}`);
    return { label: ra.label, a: qualify(a, ra.them), b: qualify(b, rb.them) };
  });
}

/** A head-to-head's source by its id ("<slug>.<id>" or its own), its label naming the app it is about. */
export function pairSource(/** @type {HeadToHead} */ h, /** @type {Competitor[]} */ all, /** @type {string} */ id) {
  const dot = id.indexOf(".");
  if (dot < 0) {
    const own = h.sources.find((s) => s.id === id);
    if (!own) throw new Error(`${h.slug}: unknown source "${id}"`);
    return own;
  }
  const c = competitor(all, id.slice(0, dot));
  const s = c.sources.find((x) => x.id === id.slice(dot + 1));
  if (!s) throw new Error(`${h.slug}: unknown source "${id}"`);
  return s.label.includes(c.name) ? s : { ...s, label: `${c.name}: ${s.label}` };
}

/** The sources a head-to-head cites, numbered by first use, in the order of its sections. */
export function pairSourceNumbers(/** @type {HeadToHead} */ h, /** @type {Competitor[]} */ all) {
  /** @type {Map<string, number>} */
  const srcNo = new Map();
  const add = (/** @type {string[] | undefined} */ ids) => ids?.forEach((id) => srcNo.has(id) || srcNo.set(id, srcNo.size + 1));
  add(cited(h.lead));
  for (const r of [...h.pick.a, ...h.pick.b]) add(r.src);
  for (const r of pairRows(h, all)) {
    add(r.a.src);
    add(r.b.src);
  }
  for (const p of h.detail.parts) add(cited(p.text));
  for (const c of [competitor(all, h.a), competitor(all, h.b)]) for (const p of c.price) add(p.src.map((id) => `${c.slug}.${id}`));
  return srcNo;
}

/** The page `/vs/<a>-vs-<b>`: two competitors for someone choosing between them, todopia as the third option below. */
export function renderHeadToHead(
  /** @type {HeadToHead} */ h,
  /** @type {import("./pages.mjs").Todopia} */ t,
  /** @type {Competitor[]} */ all,
  /** @type {HeadToHead[]} */ pairs,
) {
  const a = competitor(all, h.a);
  const b = competitor(all, h.b);
  const srcNo = pairSourceNumbers(h, all);
  const read = days([a.checked, b.checked, h.checked]);
  const refs = (/** @type {string[]} */ ids) => citations(ids, srcNo);
  const pick = (/** @type {Competitor} */ c, /** @type {import("./pages.mjs").Reason[]} */ reasons) => `<article class="pick-card">
            <h3>${appIcon(c)}Pick ${esc(c.name)} if…</h3>
            <ul>
${reasons.map((r) => `              <li>${esc(r.text)}${refs(r.src)}</li>`).join("\n")}
            </ul>
          </article>`;
  const rows = pairRows(h, all)
    .map(
      (r) => `            <tr>
              <th scope="row">${esc(r.label)}</th>
              <td>${cell(r.a, srcNo)}</td>
              <td>${cell(r.b, srcNo)}</td>
            </tr>`,
    )
    .join("\n");
  const plan = (/** @type {Competitor} */ c) => `<article class="price-card">
            <h3>${esc(c.planName)}</h3>
            ${c.price
              .map(
                (p) => `<div class="price-plan">
              <p class="price-big">${perYear(p)}</p>
              <p class="price-alt">${esc(p.monthly || p.note || "")}${refs(p.src.map((id) => `${c.slug}.${id}`))}</p>
              ${p.note && p.monthly ? `<p class="price-alt">${esc(p.note)}</p>` : ""}
            </div>`,
              )
              .join("\n            ")}
          </article>`;
  return `${head({ title: h.title, description: h.description, path: `/vs/${h.slug}`, demo: true })}
    <main class="compare">
      <section class="hero">
        <p class="eyebrow">Comparison</p>
        <h1>${esc(h.h1[0])} <br /><span class="hero-quiet">${esc(h.h1[1])}</span></h1>
        <p class="lead hero-lead">${inline(h.lead, srcNo)}</p>
        <p class="promise">Read on ${esc(read)}. <a href="#sources">Sources</a></p>
      </section>

      <section id="verdict">
        <p class="eyebrow">The verdict</p>
        <h2>Which one to pick</h2>
        <div class="pick-pair">
          ${pick(a, h.pick.a)}
          ${pick(b, h.pick.b)}
        </div>
        <p class="note">Neither fits? <a href="#third-option">There is a third option.</a></p>
      </section>

      <section id="side-by-side">
        <p class="eyebrow">At a glance</p>
        <h2>${esc(a.name)} and ${esc(b.name)}, side by side</h2>
        <div class="versus-wrap">
          <table class="versus pair">
            <thead>
              <tr>
                <th scope="col"><span class="visually-hidden">Feature</span></th>
                <th scope="col">${esc(a.name)}</th>
                <th scope="col">${esc(b.name)}</th>
              </tr>
            </thead>
            <tbody>
${rows}
            </tbody>
          </table>
        </div>
        <p class="note">From both apps' own pages, prices from ${readAt([...pricePages(a), ...pricePages(b)])}, read on ${esc(read)}. ${ALL_SOURCES}</p>
      </section>
${detailSection(h.detail, "Day to day", srcNo)}
      <section id="price">
        <p class="eyebrow">Price</p>
        <h2>${esc(h.priceTitle)}</h2>
        <div class="price-pair">
          ${plan(a)}
          ${plan(b)}
        </div>
        <p class="note">Prices in USD, from ${readAt([...pricePages(a), ...pricePages(b)])}, read on ${esc(days([a.checked, b.checked]))}. ${ALL_SOURCES}${guidesAbout([a.slug, b.slug])}</p>
      </section>

      <section id="third-option">
        <p class="eyebrow">A third option</p>
        <h2>${esc(h.ours.title)}</h2>
        <p class="lead">${esc(h.ours.lead)}</p>
        ${demoWindow(h.ours.scenes, { below: true })}
        <ul class="facts">
${h.ours.points.map((p) => `          <li>\n            <h3>${esc(p.title)}</h3>\n            <p>${esc(p.text)}</p>\n          </li>`).join("\n")}
        </ul>
        ${actions(t)}
        <p class="promise">${esc(t.price.yearly)} a year, ${esc(t.price.terms)}. Free for 14 days, no card.</p>
        <p class="note"><a href="/vs/${a.slug}">todopia vs ${esc(a.name)}</a> · <a href="/vs/${b.slug}">todopia vs ${esc(b.name)}</a></p>
      </section>
${sourcesSection({
  intro: `Every claim about ${a.name} and ${b.name} comes from their own pages, read on ${read}. Prices and plans change: check them there before you buy.`,
  read,
  list: [...srcNo.keys()].map((id) => pairSource(h, all, id)),
})}${others(all, pairs, GUIDES, h.slug)}    </main>
${FOOT}`;
}

/** The page `/vs/<slug>`. */
export function renderCompare(/** @type {Competitor} */ c, /** @type {import("./pages.mjs").Todopia} */ t, /** @type {Competitor[]} */ all, /** @type {HeadToHead[]} */ pairs) {
  const srcNo = sourceNumbers(c);
  const rows = c.rows
    .map((r) => {
      const ours = typeof r.ours === "string" ? t.cells[r.ours] : r.ours;
      if (!ours) throw new Error(`${c.slug}: no todopia cell "${r.ours}"`);
      return `            <tr>
              <th scope="row">${esc(r.label)}</th>
              <td>${cell(ours, srcNo)}</td>
              <td>${cell(r.them, srcNo)}</td>
            </tr>`;
    })
    .join("\n");
  return `${head({ title: c.title, description: c.description, path: `/vs/${c.slug}`, demo: true })}
    <main class="compare">
      <section class="hero">
        <p class="eyebrow">todopia vs ${esc(c.name)}</p>
        <h1><span class="hero-quiet">${esc(c.h1[0])}</span> <br />${esc(c.h1[1])}</h1>
        <p class="lead hero-lead">${inline(c.lead, srcNo)}</p>
        ${actions(t)}
        <p class="promise">Free for 14 days, no card.</p>
        ${demoWindow(c.scenes)}
      </section>

${newsSection(c, srcNo)}      <section id="side-by-side">
        <p class="eyebrow">At a glance</p>
        <h2>todopia and ${esc(c.name)}, side by side</h2>
        <div class="versus-wrap">
          <table class="versus">
            <thead>
              <tr>
                <th scope="col"><span class="visually-hidden">Feature</span></th>
                <th scope="col">todopia</th>
                <th scope="col">${esc(c.name)}</th>
              </tr>
            </thead>
            <tbody>
${rows}
            </tbody>
          </table>
        </div>
        <p class="note">${esc(c.name)}'s column is from its own pages, its prices from ${readAt(pricePages(c))}, read on ${esc(longDate(c.checked))}. ${ALL_SOURCES}</p>
      </section>
${detailSection(c.detail, "Switching", srcNo)}${openSection(t)}
      <section id="fair">
        <p class="eyebrow">Fair is fair</p>
        <h2>When ${esc(c.name)} is the better pick</h2>
        <ul class="facts">
${c.better.map((b) => `          <li>\n            <h3>${esc(b.title)}</h3>\n            <p>${inline(b.text, srcNo)}</p>\n          </li>`).join("\n")}
        </ul>
      </section>
${priceSection(c, t, srcNo)}
      <section class="end">
        <h2 class="statement">${esc(c.end[0])} <br /><span class="quiet">${esc(c.end[1])}</span></h2>
        <div class="actions">
          <a class="button" href="/app/signup">Start free trial</a>
        </div>
        <p class="promise">Free for 14 days, no card. <a href="/">See what todopia does</a></p>
      </section>
${sourcesSection({
    intro: `Every claim about ${c.name} comes from its own pages, read on ${longDate(c.checked)}. Prices and plans change: check them there before you buy.`,
    read: longDate(c.checked),
    list: [...srcNo.keys()].map((id) => source(c, id)),
  })}${others(all, pairs, GUIDES, c.slug)}    </main>
${FOOT}`;
}

/** The index `/alternatives`: every comparison in one table and a card each. */
export function renderIndex(/** @type {import("./pages.mjs").Index} */ x, /** @type {import("./pages.mjs").Todopia} */ t, /** @type {Competitor[]} */ all, /** @type {HeadToHead[]} */ pairs) {
  const cols = x.columns;
  const ourRow = `            <tr class="ours">
              <th scope="row">todopia</th>
${cols.map((k) => `              <td>${cell(t.cells[k], new Map())}</td>`).join("\n")}
            </tr>`;
  const theirRows = all
    .map((c) => {
      // The index repeats each page's own cells, so a fact is written once, on its page, with its source.
      const srcNo = new Map();
      const cells = cols.map((k) => {
        const row = c.rows.find((r) => r.ours === k);
        if (!row) throw new Error(`${c.slug}: no row for index column "${k}"`);
        return `              <td>${cell({ ...row.them, src: undefined }, srcNo)}</td>`;
      });
      return `            <tr>
              <th scope="row"><a href="/vs/${c.slug}">${esc(c.name)}</a></th>
${cells.join("\n")}
            </tr>`;
    })
    .join("\n");
  const labels = cols.map((k) => {
    const row = all[0].rows.find((r) => r.ours === k);
    return `                <th scope="col">${esc(row?.label ?? k)}</th>`;
  });
  const card = (/** @type {string} */ slug, /** @type {Competitor[]} */ apps, /** @type {string} */ name, /** @type {string} */ text) => `          <li>
            <a class="alt-card" href="/vs/${slug}">
              <span class="app-icons" aria-hidden="true">${apps.map((a) => appIcon(a)).join("")}</span>
              <h3>${esc(name)}</h3>
              <p>${esc(text)}</p>
              <span class="alt-go" aria-hidden="true">Compare →</span>
            </a>
          </li>`;
  const cards = [
    ...all.map((c) => card(c.slug, [c], `todopia vs ${c.name}`, c.card)),
    ...pairs.map((h) => card(h.slug, [competitor(all, h.a), competitor(all, h.b)], pairName(h, all), h.card)),
  ].join("\n");
  const checked = days(all.map((c) => c.checked));
  return `${head({ title: x.title, description: x.description, path: "/alternatives", demo: true })}
    <main class="compare">
      <section class="hero">
        <p class="eyebrow">Alternatives</p>
        <h1><span class="hero-quiet">${esc(x.h1[0])}</span> <br />${esc(x.h1[1])}</h1>
        <p class="lead hero-lead">${esc(x.lead)}</p>
        ${actions(t)}
        <p class="promise">Free for 14 days, no card.</p>
        ${demoWindow(x.scenes)}
      </section>

      <section id="which">
        <p class="eyebrow">The short answer</p>
        <h2>Which one fits you</h2>
        <ul class="facts">
${x.picks.map((p) => `          <li>\n            <h3>${esc(p.title)}</h3>\n            <p>${inline(p.text, new Map())}</p>\n          </li>`).join("\n")}
        </ul>
      </section>

      <section id="compare">
        <ul class="alt-cards">
${cards}
        </ul>
      </section>

      <section id="side-by-side">
        <p class="eyebrow">At a glance</p>
        <h2>Nine planners, side by side</h2>
        <div class="versus-wrap">
          <table class="versus wide">
            <thead>
              <tr>
                <th scope="col"><span class="visually-hidden">App</span></th>
${labels.join("\n")}
              </tr>
            </thead>
            <tbody>
${ourRow}
${theirRows}
            </tbody>
          </table>
        </div>
        <p class="note">From each app's own pages, read on ${esc(checked)}. Each comparison lists its sources.</p>
        <p class="note">${GUIDES.map((g) => `<a href="/guides/${g.slug}">${esc(g.name)}</a>`).join(" · ")}</p>
      </section>
${openSection(t)}
      <section class="end">
        <h2 class="statement">${esc(x.end[0])} <br /><span class="quiet">${esc(x.end[1])}</span></h2>
        <div class="actions">
          <a class="button" href="/app/signup">Start free trial</a>
        </div>
        <p class="promise">Free for 14 days, no card. <a href="/">See what todopia does</a></p>
      </section>
    </main>
${FOOT}`;
}

/** Every page as [path relative to `web/`, HTML]. */
export function renderAll(/** @type {typeof import("./pages.mjs")} */ data) {
  /** @type {[string, string][]} */
  const out = data.COMPETITORS.map((c) => [`vs/${c.slug}/index.html`, renderCompare(c, data.TODOPIA, data.COMPETITORS, data.HEAD_TO_HEAD)]);
  for (const h of data.HEAD_TO_HEAD) out.push([`vs/${h.slug}/index.html`, renderHeadToHead(h, data.TODOPIA, data.COMPETITORS, data.HEAD_TO_HEAD)]);
  out.push(["alternatives/index.html", renderIndex(data.INDEX, data.TODOPIA, data.COMPETITORS, data.HEAD_TO_HEAD)]);
  for (const g of GUIDES) out.push([`guides/${g.slug}/index.html`, renderGuide(g, GUIDES, data)]);
  // The assistants' page: the one catalogue Settings shows, at the cloud's address.
  out.push(["ai/index.html", renderAi(catalog(SITE), LOGOS)]);
  return out;
}
