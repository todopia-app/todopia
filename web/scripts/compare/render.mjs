// The compare pages (`/vs/<slug>`, `/alternatives`; spec docs/specs/2026-12-05-compare-pages-design.md): static HTML
// rendered from the facts in `pages.mjs`, so seven pages share one look and todopia's own column is written once.
// `generate.mjs` writes the files; `compare.test.ts` fails when a committed page differs from what this renders.
// Pure functions: no file system, no clock (the date checked is part of the data).

/** @typedef {import("./pages.mjs").Cell} Cell */
/** @typedef {import("./pages.mjs").Competitor} Competitor */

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

function head(/** @type {{title: string, description: string, path: string}} */ p) {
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
    <link rel="stylesheet" href="/src/landing/compare.css" />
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

const FOOT = `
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
    <script type="module" src="/src/landing/compare.ts"></script>
  </body>
</html>
`;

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

/** Links to the other comparisons and the index. */
function others(/** @type {Competitor[]} */ all, /** @type {string} */ current) {
  const links = all
    .filter((c) => c.slug !== current)
    .map((c) => `<a href="/vs/${c.slug}">todopia vs ${esc(c.name)}</a>`)
    .join("\n          ");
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

/** The page `/vs/<slug>`. */
export function renderCompare(/** @type {Competitor} */ c, /** @type {import("./pages.mjs").Todopia} */ t, /** @type {Competitor[]} */ all) {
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
${sourcesSection(c, srcNo)}${others(all, c.slug)}    </main>
${FOOT}`;
}

/** The index `/alternatives`: every comparison in one table and a card each. */
export function renderIndex(/** @type {import("./pages.mjs").Index} */ x, /** @type {import("./pages.mjs").Todopia} */ t, /** @type {Competitor[]} */ all) {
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
  const cards = all
    .map(
      (c) => `          <li>
            <a class="alt-card" href="/vs/${c.slug}">
              <h3>todopia vs ${esc(c.name)}</h3>
              <p>${esc(c.card)}</p>
              <span class="alt-go" aria-hidden="true">Compare →</span>
            </a>
          </li>`,
    )
    .join("\n");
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
  const out = data.COMPETITORS.map((c) => [`vs/${c.slug}/index.html`, renderCompare(c, data.TODOPIA, data.COMPETITORS)]);
  out.push(["alternatives/index.html", renderIndex(data.INDEX, data.TODOPIA, data.COMPETITORS)]);
  return out;
}
