import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { foundingText, LADDER, ladderBars, ladderState, type FoundingField } from "./founding-ladder";

// The landing is static: its markup carries the launch state (no sales yet) in `data-founding` fields, which
// `founding-live.ts` rewrites from the server's offer; a failure or a self-hosted server keeps the markup. These
// tests keep that markup in step with the ladder and the billing spec's copy (§5.7).
const html = readFileSync(resolve(import.meta.dirname, "../../index.html"), "utf8");
const launch = ladderState(0);

function tags(attr: string): string[] {
  return [...html.matchAll(new RegExp(`<[a-z]+[^>]*\\b${attr}\\b[^>]*>`, "g"))].map((m) => m[0]);
}

/** The element opened at `start` (a `<tag …>`), up to its own closing tag, counting nested ones of its name. */
function elementAt(start: number, tag: string): string {
  const step = new RegExp(`<(/?)${tag}\\b[^>]*>`, "g");
  step.lastIndex = start;
  let depth = 0;
  for (let m = step.exec(html); m; m = step.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(start, m.index + m[0].length);
  }
  throw new Error(`unclosed <${tag}> at ${start}`);
}

/** Capture group `i` of a match, failing the test loudly when the match or the group is missing. */
function cap(m: RegExpMatchArray | null, i: number): string {
  const v = m?.[i];
  if (v === undefined) throw new Error(`missing capture group ${i}`);
  return v;
}

function attrOf(tag: string, name: string): string | undefined {
  return new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
}

describe("the landing's founding offer", () => {
  it("every data-founding field shows the launch state", () => {
    const want = foundingText(launch);
    const seen = new Set<string>();
    for (const m of html.matchAll(/data-founding="([a-z-]+)"[^>]*>([^<]*)</g)) {
      const field = cap(m, 1);
      const text = cap(m, 2);
      expect(Object.keys(want), `unknown field ${field}`).toContain(field);
      expect(text, `data-founding="${field}"`).toBe(want[field as FoundingField]);
      seen.add(field);
    }
    expect([...seen].sort()).toEqual(Object.keys(want).sort());
  });

  it("the live copy: the pill and the seats count the founders, the CTAs buy (billing spec §5.7)", () => {
    expect(html).not.toMatch(/free during the beta|free in the beta|Opens at launch/);
    const pill = html.match(/<a class="button outline offer-pill"[\s\S]*?<\/a>/)![0];
    expect(pill.replace(/<[^>]*>/g, "").replace(/→/g, "").replace(/\s+/g, " ").trim()).toBe("Lifetime Pro $49 · 25 left");
    const left = /<p class="founding-left">([\s\S]*?)<\/p>/.exec(html);
    expect(cap(left, 1).replace(/<[^>]*>/g, "")).toBe("25 of 25 left at $49");
    expect(html).toMatch(/<p class="founding-why" data-founding-why>Be one of the first <span data-founding="per-tier">25<\/span>.<\/p>/);
    const ctas = [...html.matchAll(/<a class="button[^"]*" href="(\/app\/signup(?:\?plan=[^"]+)?)">([\s\S]*?)<\/a>/g)].map(
      (m) => [cap(m, 1), cap(m, 2).replace(/<[^>]*>/g, "")],
    );
    expect(ctas).toContainEqual(["/app/signup?plan=lifetime", "Get lifetime — $49"]);
    expect(ctas).toContainEqual(["/app/signup?plan=pro-yearly", "Get Pro"]);
    expect(ctas).toContainEqual(["/app/signup", "Start free trial"]);
  });

  it("the plans: a 14-day trial with no card, Pro at $48 a year or $5.99 a month, no free plan", () => {
    const text = html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ");
    expect(text).not.toMatch(/free forever|never loses a feature|\$0\b|\$30\b|\$3\.99|\$2\.50/i);
    expect(text).toContain("14 days free, no card — everything included");
    expect(text).toContain("$48 a year — $4 a month");
    expect(text).toContain("or $5.99 monthly");
    expect(html).toMatch(/<a href="\/app\/signup\?plan=pro-monthly">\$5\.99 monthly<\/a>/);
    expect(text).toContain("After 14 days nothing is deleted: your tasks stay readable and exportable until you choose a plan.");
    expect(text).toContain("Prices in USD. Sales tax is added at checkout where it applies.");
    expect(text.match(/Free for 14 days, no card/g)).toHaveLength(2);
    // Five years of Pro yearly in "The maths".
    expect(html).toMatch(/<dt>todopia Pro yearly, 5 years<\/dt><dd>\$240<\/dd>/);
    for (const name of ["description", "og:description"]) {
      const meta = new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`).exec(html);
      expect(cap(meta, 1), name).toContain("Try it free for 14 days, no card.");
    }
  });

  it("Pro's list ticks only what ships; the apps wait in the coming list (owner 2026-12-09)", () => {
    const lists = [...html.matchAll(/<ul class="founding-list( founding-soon)?"[^>]*>([\s\S]*?)<\/ul>/g)];
    const items = (soon: boolean) =>
      lists.filter((m) => Boolean(m[1]) === soon).flatMap((m) => [...cap(m, 2).matchAll(/<li>([\s\S]*?)<\/li>/g)].map((li) => cap(li, 1)));
    expect(items(false).length).toBeGreaterThan(0);
    expect(items(false).join(" ")).not.toMatch(/Android|iOS|apps?\b|Backups of/);
    expect(items(true).map((li) => li.replace(/<[^>]*>/g, "").split(" ")[0])).toEqual(["Android", "iOS"]);
  });

  it("the chart shows the launch bars", () => {
    const bars = tags("data-founding-bar").map((t) => ({ price: Number(attrOf(t, "data-price")), kind: attrOf(t, "data-kind") }));
    expect(bars).toEqual(ladderBars(launch));
  });

  it("the seat bar has one segment per seat in a tier, none sold", () => {
    const bar = /<[a-z]+[^>]*\bdata-founding-seats\b[^>]*>([\s\S]*?)<\/div>/.exec(html);
    expect(bar).not.toBeNull();
    const segments = cap(bar, 1).match(/<i\b[^>]*>/g) ?? [];
    expect(segments).toHaveLength(LADDER.perTier);
    expect(segments.filter((s) => /\bdata-sold\b/.test(s))).toHaveLength(0);
  });

  it("the structured data's offers: Pro yearly and monthly, the lifetime spanning the ladder, no free offer", () => {
    const json = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
    expect(json).not.toBeNull();
    const graph = (JSON.parse(cap(json, 1)) as { "@graph": { "@type": string; offers?: Record<string, string>[] }[] })["@graph"];
    const offers = graph.find((n) => n["@type"] === "SoftwareApplication")?.offers ?? [];
    expect(offers.map((o) => [o["@type"], o.name])).toEqual([
      ["Offer", "Pro yearly"],
      ["Offer", "Pro monthly"],
      ["AggregateOffer", "Lifetime Pro"],
    ]);
    expect(offers[0]).toMatchObject({ price: "48", priceCurrency: "USD" });
    expect(offers[1]).toMatchObject({ price: "5.99", priceCurrency: "USD" });
    expect(offers[2]).toMatchObject({
      lowPrice: String(LADDER.start),
      highPrice: String(LADDER.capPrice),
      priceCurrency: "USD",
    });
    expect(JSON.stringify(offers)).not.toMatch(/free forever|"price":"0"/i);
  });

  it("every phrase that needs a next price can be hidden at the cap", () => {
    const all = html.match(/data-founding="next"/g) ?? [];
    let inside = 0;
    for (const m of html.matchAll(/<([a-z]+)[^>]*\bdata-founding-next-only\b[^>]*>/g)) {
      inside += (elementAt(m.index, cap(m, 1)).match(/data-founding="next"/g) ?? []).length;
    }
    expect(all.length).toBeGreaterThan(0);
    expect(inside).toBe(all.length);
    expect(html).toMatch(/<span data-founding-next-only>The price goes up/);
  });

  it("the section's founding heading hides with the offer, and a closed heading waits hidden", () => {
    expect(tags("data-founding-offer").some((t) => /class="eyebrow"/.test(t))).toBe(true);
    expect(tags("data-founding-offer").some((t) => /^<h2\b/.test(t))).toBe(true);
    const closed = tags("data-founding-closed");
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatch(/^<h2\b[^>]*\bhidden\b/);
  });

  it("the FAQ and the structured data state the ladder's numbers", () => {
    const { start, step, perTier, capPrice, seats } = LADDER;
    const said = [`$${start}`, `$${step} every ${perTier} sales`, `$${capPrice}`, `${seats} sales`];
    const answer = /<summary>What is Lifetime Pro\?<\/summary>\s*<p>([\s\S]*?)<\/p>/.exec(html);
    expect(answer).not.toBeNull();
    const faq = cap(answer, 1).replace(/\s+/g, " ");
    const offer = /"name": "Lifetime Pro"[^}]*"description": "([^"]*)"/.exec(html);
    expect(offer).not.toBeNull();
    for (const words of said) {
      expect(faq, "the FAQ").toContain(words);
      expect(cap(offer, 1), "the structured data").toContain(words);
    }
  });

  it("the pill links to the pricing", () => {
    const pill = tags("data-founding-offer").find((t) => /class="[^"]*\boffer-pill"/.test(t));
    expect(pill).toBeDefined();
    expect(attrOf(pill!, "href")).toBe("#pricing");
  });
});
