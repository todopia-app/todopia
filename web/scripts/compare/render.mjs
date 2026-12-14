// The compare pages (`/vs/<slug>`, `/alternatives`; spec docs/specs/2026-12-05-compare-pages-design.md): static HTML
// rendered from the facts in `pages.mjs`, so the pages share one look and todopia's own column is written once.
// `generate.mjs` writes the files; `compare.test.ts` fails when a committed page differs from what this renders.
// Pure functions: no file system, no clock (the date checked is part of the data; the logos are read by logos.mjs).

/** @typedef {import("./pages.mjs").Cell} Cell */
/** @typedef {import("./pages.mjs").Competitor} Competitor */
/** @typedef {import("./pages.mjs").HeadToHead} HeadToHead */
/** @typedef {import("./pages.mjs").PairRow} PairRow */

import { catalog } from "../../src/lib/assistants/catalog.ts";
import { renderAi } from "./ai.mjs";
import { LOGOS } from "./logos.mjs";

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

/** One cell of the table: a mark (seen) with its word (read aloud), the text, and its source numbers. */
function cell(/** @type {Cell} */ c, /** @type {Map<string, number>} */ srcNo) {
  const mark = c.mark ? `<span class="mark ${c.mark}" aria-hidden="true">${MARK[c.mark].glyph}</span><span class="visually-hidden">${MARK[c.mark].word}. </span>` : "";
  const refs = (c.src ?? [])
    .map((id) => {
      const n = srcNo.get(id);
      if (n === undefined) throw new Error(`unknown source "${id}"`);
      return `<a class="ref" href="#src-${n}" aria-label="Source ${n}">${n}</a>`;
    })
    .join("");
  return `${mark}<span class="cell-text">${esc(c.text)}</span>${refs ? `<sup>${refs}</sup>` : ""}`;
}

/** The top of a page: the head and the bar. `css` is the page's one sheet (the compare pages' unless it names its own). */
export function head(/** @type {{title: string, description: string, path: string, css?: string}} */ p) {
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
    <header class="top">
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

/** A recorded picture of the landing (`public/landing/<name>-{dark,light}.webp`), by the visitor's scheme. */
function picture(/** @type {{name: string, w: number, h: number, alt: string, cls: string, eager?: boolean, phone?: {name: string, w: number, h: number}}} */ p) {
  const load = p.eager ? `fetchpriority="high" decoding="async"` : `loading="lazy" decoding="async"`;
  const phone = p.phone
    ? `<source srcset="/landing/${p.phone.name}-dark.webp" media="(max-width: 767px) and (prefers-color-scheme: dark)" width="${p.phone.w}" height="${p.phone.h}" />
          <source srcset="/landing/${p.phone.name}-light.webp" media="(max-width: 767px)" width="${p.phone.w}" height="${p.phone.h}" />
          `
    : "";
  return `<picture class="${p.cls}">
          ${phone}<source srcset="/landing/${p.name}-dark.webp" media="(prefers-color-scheme: dark)" width="${p.w}" height="${p.h}" />
          <img src="/landing/${p.name}-light.webp" alt="${esc(p.alt)}" width="${p.w}" height="${p.h}" ${load} />
        </picture>`;
}

/** A loop of the demo over its still (`loops.ts` plays it near the screen; without scripts the still stands). */
function loop(/** @type {{name: string, w: number, h: number, alt: string}} */ l) {
  return `<div class="loop">
              <video muted loop playsinline preload="none" disablepictureinpicture width="${l.w}" height="${l.h}" data-loop aria-label="${esc(l.alt)}">
                <source src="/landing/${l.name}-dark.mp4" type="video/mp4" media="(prefers-color-scheme: dark)" />
                <source src="/landing/${l.name}-light.mp4" type="video/mp4" />
              </video>
              <picture>
                <source srcset="/landing/${l.name}-dark.webp" media="(prefers-color-scheme: dark)" width="${l.w}" height="${l.h}" />
                <img src="/landing/${l.name}-light.webp" alt="${esc(l.alt)}" width="${l.w}" height="${l.h}" loading="lazy" decoding="async" />
              </picture>
            </div>`;
}

/** The two prices side by side: todopia's (written once, `TODOPIA.price`) and theirs. */
function priceSection(/** @type {Competitor} */ c, /** @type {import("./pages.mjs").Todopia} */ t, /** @type {Map<string, number>} */ srcNo) {
  const them = c.price
    .map(
      (p) => `<div class="price-plan">
              <p class="price-big">${esc(p.yearly)} <span>a year</span></p>
              <p class="price-alt">${esc(p.monthly)}${p.src.map((id) => `<sup><a class="ref" href="#src-${srcNo.get(id)}" aria-label="Source ${srcNo.get(id)}">${srcNo.get(id)}</a></sup>`).join("")}</p>
              ${p.note ? `<p class="price-alt">${esc(p.note)}</p>` : ""}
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
              <p class="price-alt">${esc(t.price.monthly)}</p>
              <p class="price-alt">${esc(t.price.lifetime)}</p>
            </div>
            <a class="button small" href="/app/signup">Start free trial</a>
          </article>
          <article class="price-card">
            <h3>${esc(c.planName)}</h3>
            ${them}
          </article>
        </div>
        <p class="note">${esc(t.price.trial)} <a href="/#pricing">See every plan</a><br />Prices in USD. ${esc(c.name)}'s from its own site on ${esc(longDate(c.checked))}.</p>
      </section>
`;
}

/** The section every page shares: the code is open, self-hosting is free, Pro is the convenience. */
function openSection(/** @type {import("./pages.mjs").Todopia} */ t) {
  return `
      <section id="open-source">
        <p class="eyebrow">Open source</p>
        <h2>Yours to keep</h2>
        <p class="lead">Even if todopia disappears, the code stays yours.</p>
        <ul class="facts">
${t.open.map((f) => `          <li>\n            <h3>${esc(f.title)}</h3>\n            <p>${esc(f.text)}</p>\n          </li>`).join("\n")}
        </ul>
        <pre class="terminal" aria-label="Self-host todopia with Docker Compose"><code><span class="prompt">$</span> git clone ${esc(t.repo)}.git
<span class="prompt">$</span> cd todopia/selfhost
<span class="prompt">$</span> docker compose up -d --build</code></pre>
        <p class="note"><a href="${esc(t.repo)}">The code on GitHub</a> · AGPL-3.0</p>
      </section>
`;
}

/** The sources of a competitor's column, numbered in the order they are cited. */
function sourcesSection(/** @type {Competitor} */ c, /** @type {Map<string, number>} */ srcNo) {
  const items = [...srcNo.entries()]
    .map(([id, n]) => {
      const s = c.sources.find((x) => x.id === id);
      if (!s) throw new Error(`unknown source "${id}"`);
      return `          <li id="src-${n}">${esc(s.label)}: <a href="${esc(s.url)}" rel="nofollow noopener">${esc(s.url.replace(/^https:\/\//, ""))}</a></li>`;
    })
    .join("\n");
  return `
      <section id="sources" class="sources">
        <h2>Sources</h2>
        <p>Every claim about ${esc(c.name)} comes from its own pages, read on ${esc(longDate(c.checked))}. Prices and plans change: check them there before you buy. Spotted something out of date? <a href="mailto:hello@todopia.app">Tell us</a> and we fix it.</p>
        <ol>
${items}
        </ol>
      </section>
`;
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

/** Links to the other comparisons and the index. */
function others(/** @type {Competitor[]} */ all, /** @type {HeadToHead[]} */ pairs, /** @type {string} */ current) {
  const links = [
    ...all.filter((c) => c.slug !== current).map((c) => `<a href="/vs/${c.slug}">todopia vs ${esc(c.name)}</a>`),
    ...pairs.filter((h) => h.slug !== current).map((h) => `<a href="/vs/${h.slug}">${esc(pairName(h, all))}</a>`),
  ].join("\n          ");
  return `
      <nav class="others" aria-label="Other comparisons">
        <h2>More comparisons</h2>
        <div>
          ${links}
          <a href="/alternatives">All alternatives</a>
        </div>
      </nav>
`;
}

/** The sources a page cites, numbered by first use: the table's rows, then the prices. */
function sourceNumbers(/** @type {Competitor} */ c) {
  /** @type {Map<string, number>} */
  const srcNo = new Map();
  const add = (/** @type {string[] | undefined} */ ids) => ids?.forEach((id) => srcNo.has(id) || srcNo.set(id, srcNo.size + 1));
  for (const r of c.rows) add(r.them.src);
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

/** The sources a head-to-head cites, numbered by first use on the page: the verdict, the table, then the prices. */
export function pairSourceNumbers(/** @type {HeadToHead} */ h, /** @type {Competitor[]} */ all) {
  /** @type {Map<string, number>} */
  const srcNo = new Map();
  const add = (/** @type {string[] | undefined} */ ids) => ids?.forEach((id) => srcNo.has(id) || srcNo.set(id, srcNo.size + 1));
  for (const r of [...h.pick.a, ...h.pick.b]) add(r.src);
  for (const r of pairRows(h, all)) {
    add(r.a.src);
    add(r.b.src);
  }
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
  // One <sup> for a claim's sources, so the sheet's separator stands between their numbers.
  const refs = (/** @type {string[]} */ ids) =>
    `<sup>${ids.map((id) => `<a class="ref" href="#src-${srcNo.get(id)}" aria-label="Source ${srcNo.get(id)}">${srcNo.get(id)}</a>`).join("")}</sup>`;
  const pick = (/** @type {Competitor} */ c, /** @type {import("./pages.mjs").Reason[]} */ reasons) => `<article class="pick-card">
            <h3>Pick ${esc(c.name)} if…</h3>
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
              <p class="price-big">${esc(p.yearly)} <span>a year</span></p>
              <p class="price-alt">${esc(p.monthly)}${refs(p.src.map((id) => `${c.slug}.${id}`))}</p>
              ${p.note ? `<p class="price-alt">${esc(p.note)}</p>` : ""}
            </div>`,
              )
              .join("\n            ")}
          </article>`;
  const l = t.loops[h.ours.loop];
  if (!l) throw new Error(`${h.slug}: no loop "${h.ours.loop}"`);
  const sources = [...srcNo.entries()]
    .map(([id, n]) => {
      const s = pairSource(h, all, id);
      return `          <li id="src-${n}">${esc(s.label)}: <a href="${esc(s.url)}" rel="nofollow noopener">${esc(s.url.replace(/^https:\/\//, ""))}</a></li>`;
    })
    .join("\n");
  return `${head({ title: h.title, description: h.description, path: `/vs/${h.slug}` })}
    <main class="compare">
      <section class="hero">
        <p class="eyebrow">Comparison</p>
        <h1>${esc(h.h1[0])} <br /><span class="hero-quiet">${esc(h.h1[1])}</span></h1>
        <p class="lead hero-lead">${esc(h.lead)}</p>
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
        <p class="note">From both apps' own pages, read on ${esc(read)}. <a href="#sources">Sources</a></p>
      </section>

      <section id="price">
        <p class="eyebrow">Price</p>
        <h2>${esc(h.priceTitle)}</h2>
        <div class="price-pair">
          ${plan(a)}
          ${plan(b)}
        </div>
        <p class="note">Prices in USD, from each app's own site.</p>
      </section>

      <section id="third-option">
        <p class="eyebrow">A third option</p>
        <h2>${esc(h.ours.title)}</h2>
        <p class="lead">${esc(h.ours.lead)}</p>
        <div class="wide-loop">
          ${loop(l)}
        </div>
        <ul class="facts">
${h.ours.points.map((p) => `          <li>\n            <h3>${esc(p.title)}</h3>\n            <p>${esc(p.text)}</p>\n          </li>`).join("\n")}
        </ul>
        <div class="actions">
          <a class="button" href="/app/signup">Start free trial</a>
          <a class="button outline" href="/app/demo">Try the demo</a>
        </div>
        <p class="promise">${esc(t.price.yearly)} a year, ${esc(t.price.monthly)}. Free for 14 days, no card.</p>
        <p class="note"><a href="/vs/${a.slug}">todopia vs ${esc(a.name)}</a> · <a href="/vs/${b.slug}">todopia vs ${esc(b.name)}</a></p>
      </section>

      <section id="sources" class="sources">
        <h2>Sources</h2>
        <p>Every claim about ${esc(a.name)} and ${esc(b.name)} comes from their own pages, read on ${esc(read)}. Prices and plans change: check them there before you buy. Spotted something out of date? <a href="mailto:hello@todopia.app">Tell us</a> and we fix it.</p>
        <ol>
${sources}
        </ol>
      </section>
${others(all, pairs, h.slug)}    </main>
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
  const pair = c.loops
    .map((name) => {
      const l = t.loops[name];
      if (!l) throw new Error(`${c.slug}: no loop "${name}"`);
      return `          <li>
            ${loop(l)}
            <h3>${esc(l.title)}</h3>
            <p>${esc(l.line)}</p>
          </li>`;
    })
    .join("\n");
  const imp = c.import
    ? `
      <section id="import">
        <p class="eyebrow">Import</p>
        <h2>${esc(c.import.title)}</h2>
        <p class="lead">${esc(c.import.lead)}</p>
        <div class="wide-loop">
          ${loop(t.loops.import)}
        </div>
        <p class="stat">${esc(t.importStat)}</p>
        <div class="actions">
          <a class="button" href="/app/signup">Import from ${esc(c.name)}</a>
        </div>
        <p class="note">Changed your mind? One click undoes the import.</p>
      </section>
`
    : "";
  return `${head({ title: c.title, description: c.description, path: `/vs/${c.slug}` })}
    <main class="compare">
      <section class="hero">
        <p class="eyebrow">todopia vs ${esc(c.name)}</p>
        <h1><span class="hero-quiet">${esc(c.h1[0])}</span> <br />${esc(c.h1[1])}</h1>
        <p class="lead hero-lead">${esc(c.lead)}</p>
        <div class="actions">
          <a class="button" href="/app/signup">Start free trial</a>
          <a class="button outline" href="/app/demo">Try the demo</a>
        </div>
        <p class="promise">Free for 14 days, no card.</p>
        ${picture({ name: "life-week", w: 2080, h: 1430, alt: "A week in todopia: every task on the calendar, each list in its colour", cls: "shot", eager: true, phone: { name: "week-phone", w: 1060, h: 1320 } })}
      </section>

      <section id="side-by-side">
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
        <p class="note">${esc(c.name)}'s column is from its own pages, read on ${esc(longDate(c.checked))}. <a href="#sources">Sources</a></p>
      </section>

      <section id="see-it">
        <p class="eyebrow">See it</p>
        <h2>${esc(c.seeTitle)}</h2>
        <ul class="features">
${pair}
        </ul>
      </section>
${imp}${openSection(t)}
      <section id="fair">
        <p class="eyebrow">Fair is fair</p>
        <h2>When ${esc(c.name)} is the better pick</h2>
        <ul class="facts">
${c.better.map((b) => `          <li>\n            <h3>${esc(b.title)}</h3>\n            <p>${esc(b.text)}</p>\n          </li>`).join("\n")}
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
${sourcesSection(c, srcNo)}${others(all, pairs, c.slug)}    </main>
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
  const card = (/** @type {string} */ slug, /** @type {string} */ name, /** @type {string} */ text) => `          <li>
            <a class="alt-card" href="/vs/${slug}">
              <h3>${esc(name)}</h3>
              <p>${esc(text)}</p>
              <span class="alt-go" aria-hidden="true">Compare →</span>
            </a>
          </li>`;
  const cards = [
    ...all.map((c) => card(c.slug, `todopia vs ${c.name}`, c.card)),
    ...pairs.map((h) => card(h.slug, pairName(h, all), h.card)),
  ].join("\n");
  const checked = [...new Set(all.map((c) => c.checked))].map(longDate).join(", ");
  return `${head({ title: x.title, description: x.description, path: "/alternatives" })}
    <main class="compare">
      <section class="hero">
        <p class="eyebrow">Alternatives</p>
        <h1><span class="hero-quiet">${esc(x.h1[0])}</span> <br />${esc(x.h1[1])}</h1>
        <p class="lead hero-lead">${esc(x.lead)}</p>
        <div class="actions">
          <a class="button" href="/app/signup">Start free trial</a>
          <a class="button outline" href="/app/demo">Try the demo</a>
        </div>
        <p class="promise">Free for 14 days, no card.</p>
        ${picture({ name: "life-week", w: 2080, h: 1430, alt: "A week in todopia: every task on the calendar, each list in its colour", cls: "shot", eager: true, phone: { name: "week-phone", w: 1060, h: 1320 } })}
      </section>

      <section id="compare">
        <ul class="alt-cards">
${cards}
        </ul>
      </section>

      <section id="side-by-side">
        <p class="eyebrow">At a glance</p>
        <h2>Seven planners, side by side</h2>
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
  // The assistants' page: the one catalogue Settings shows, at the cloud's address.
  out.push(["ai/index.html", renderAi(catalog(SITE), LOGOS)]);
  return out;
}
