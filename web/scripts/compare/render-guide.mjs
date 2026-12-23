// The guides' HTML (`/guides/<slug>`), from the facts in `guides.mjs`: the compare pages' head, foot, tables and live demo,
// with more words between them. Written by `generate.mjs` through `renderAll`. Pure, as `render.mjs`.
import { LADDER } from "../../src/landing/founding-ladder.ts";
import { appIcon } from "./app-icons.mjs";
import { ALL_SOURCES, cell, citations, esc, FOOT, head, longDate, others, readAt, sourcesSection } from "./render.mjs";
import { demoWindow } from "./window.mjs";

/** @typedef {import("./guides.mjs").Guide} Guide */
/** @typedef {import("./guides.mjs").Table} Table */
/** @typedef {import("./guides.mjs").GuideRow} GuideRow */
/** @typedef {import("./guides.mjs").Paragraph} Paragraph */
/** @typedef {Map<string, number>} Numbers */

export const CITE = /(?<!\{)\{([a-z0-9.,-]+)\}(?!\})/g;

/** Every text of a guide that may cite a source, in the order a reader meets them. */
function texts(/** @type {Guide} */ g) {
  const plain = (/** @type {string | {text: string}} */ x) => (typeof x === "string" ? x : x.text);
  return [
    g.lead,
    ...g.sections.flatMap((s) => [
      ...s.text.map(plain),
      ...(s.table?.groups ?? []).flatMap((group) => group.rows.flatMap((r) => r.cells.map(plain))),
      s.table?.note ?? "",
      ...(s.after ?? []).map(plain),
    ]),
    ...g.faq.map((f) => f.a),
  ];
}

/** The sources a guide cites, numbered by first use. */
export function guideSourceNumbers(/** @type {Guide} */ g) {
  /** @type {Numbers} */
  const srcNo = new Map();
  for (const text of texts(g)) {
    for (const m of text.matchAll(CITE)) {
      for (const id of m[1].split(",")) {
        if (!g.sources.some((s) => s.id === id)) throw new Error(`${g.slug}: unknown source "${id}"`);
        if (!srcNo.has(id)) srcNo.set(id, srcNo.size + 1);
      }
    }
  }
  return srcNo;
}

/** A guide's text as HTML: escaped, then its source numbers, Lifetime's live price and its links (`guides.mjs` says how they are written). */
export function inline(/** @type {string} */ text, /** @type {Numbers} */ srcNo) {
  return esc(text)
    .replace(CITE, (_, /** @type {string} */ ids) => citations(ids.split(","), srcNo))
    .replaceAll("{{lifetime}}", `<span data-founding="price">$${LADDER.start}</span>`)
    .replace(/\[\[(.+?)\]\]/g, "<span data-founding-offer>$1</span>")
    .replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, '<a href="$2">$1</a>');
}

function paragraphs(/** @type {Paragraph[]} */ list, /** @type {Numbers} */ srcNo) {
  const lines = list.map((p) => (typeof p === "string" ? `          <p>${inline(p, srcNo)}</p>` : `          <p data-founding-offer>${inline(p.text, srcNo)}</p>`));
  return `        <div class="prose">
${lines.join("\n")}
        </div>
`;
}

/** Where a table's figures were read, linked in plain sight: "Read at ticktick.com/about/upgrade on 23 December 2026." */
function readLine(/** @type {Guide} */ g, /** @type {string[]} */ ids) {
  const pages = g.sources.filter((s) => ids.includes(s.id));
  return ` Read ${pages.length ? `at ${readAt(pages)} ` : ""}on ${esc(longDate(g.checked))}. ${ALL_SOURCES}`;
}

function table(/** @type {Guide} */ g, /** @type {Table} */ t, /** @type {Numbers} */ srcNo) {
  const html = (/** @type {string} */ s) => inline(s, srcNo);
  const row = (/** @type {GuideRow} */ r) => {
    const cells = r.cells.map((c, i) => {
      // On a phone the planners' cells stand under each other, each with its column's name.
      const label = t.kind === "apps" ? ` data-label="${esc(t.columns[i])}"` : "";
      return `                <td${label}>${cell(typeof c === "string" ? { text: c } : c, srcNo, html)}</td>`;
    });
    return `              <tr${r.ours ? ' class="ours"' : ""}${r.offer ? " data-founding-offer" : ""}>
                <th scope="row">${r.app ? `<span class="app-name">${appIcon({ slug: r.app, name: r.name }, 28)}${esc(r.name)}</span>` : esc(r.name)}</th>
${cells.join("\n")}
              </tr>`;
  };
  const groups = t.groups.map((group) => {
    const title = group.title
      ? `              <tr class="group">
                <th scope="rowgroup" colspan="${t.columns.length + 1}">${esc(group.title)}</th>
              </tr>
`
      : "";
    return `            <tbody>
${title}${group.rows.map(row).join("\n")}
            </tbody>`;
  });
  return `        <div class="versus-wrap${t.kind === "apps" ? " roomy" : ""}">
          <table class="versus ${t.kind}">
            <thead>
              <tr>
                <th scope="col"><span class="visually-hidden">${esc(t.corner)}</span></th>
${t.columns.map((c) => `                <th scope="col">${esc(c)}</th>`).join("\n")}
              </tr>
            </thead>
${groups.join("\n")}
          </table>
        </div>
${t.note ? `        <p class="note">${html(t.note)}${t.from ? readLine(g, t.from) : ""}</p>\n` : ""}`;
}

/** todopia at work, for the section that names it: the live demo and the way in. */
const tryIt = (/** @type {string[]} */ scenes) => `        ${demoWindow(scenes, { below: true })}
        <div class="actions">
          <a class="button" href="/app/signup">Start free trial</a>
          <a class="button outline" href="/#pricing">See the prices</a>
        </div>
        <p class="promise">Free for 14 days, no card.</p>
`;

/** The page `/guides/<slug>`. */
export function renderGuide(/** @type {Guide} */ g, /** @type {Guide[]} */ guides, /** @type {typeof import("./pages.mjs")} */ data) {
  const srcNo = guideSourceNumbers(g);
  const read = esc(longDate(g.checked));
  const sections = g.sections.map(
    (s) => `      <section id="${s.id}">
        <h2>${esc(s.title)}</h2>
${paragraphs(s.text, srcNo)}${s.table ? table(g, s.table, srcNo) : ""}${s.after ? paragraphs(s.after, srcNo) : ""}${s.demo ? tryIt(s.demo) : ""}      </section>`,
  );
  const faq = g.faq.map(
    (f) => `          <details>
            <summary>${esc(f.q)}</summary>
            <p>${inline(f.a, srcNo)}</p>
          </details>`,
  );
  const list = [...srcNo.keys()].map((id) => {
    const s = g.sources.find((x) => x.id === id);
    if (!s) throw new Error(`${g.slug}: unknown source "${id}"`);
    return s;
  });
  const intro = `Every price and claim about another app comes from its maker's own pages or its store listing, read on ${longDate(g.checked)}. Prices change, so check them there before you buy.${g.credit ? ` ${g.credit}` : ""}`;
  return `${head({ title: g.title, description: g.description, path: `/guides/${g.slug}`, demo: true })}
    <main class="compare guide">
      <section class="hero">
        <p class="eyebrow">${esc(g.eyebrow)}</p>
        <h1>${esc(g.h1[0])} <br /><span class="hero-quiet">${esc(g.h1[1])}</span></h1>
        <p class="lead hero-lead">${inline(g.lead, srcNo)}</p>
        <p class="promise">Written by the makers of todopia. Prices read on ${read}. <a href="#sources">Sources</a></p>
      </section>

${sections.join("\n\n")}

      <section id="faq">
        <h2>Questions people ask</h2>
        <div class="faq">
${faq.join("\n")}
        </div>
      </section>
${sourcesSection({ intro, read: longDate(g.checked), list })}${others(data.COMPETITORS, data.HEAD_TO_HEAD, guides, g.slug)}    </main>
${FOOT}`;
}
