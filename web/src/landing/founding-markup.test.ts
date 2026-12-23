import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { foundingText, LADDER, ladderState, type FoundingField } from "./founding-ladder";

// The landing is static: its markup carries the launch state (no sales yet) in `data-founding` fields, which
// `founding-live.ts` rewrites from the server's offer; a failure or a self-hosted server keeps the markup. These
// tests keep that markup in step with the ladder and pay once (ADR 0088): a year for $29 or Lifetime, both one payment.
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

describe("the landing's pricing: pay once", () => {
  const pricing = elementAt(html.indexOf('<section id="pricing">'), "section");
  const plain = (s: string) => s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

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
    expect([...seen].sort()).toEqual(["left", "next", "price"]);
  });

  it("the live copy: the pill and Lifetime count the founders, each plan's own button buys", () => {
    expect(html).not.toMatch(/free during the beta|free in the beta|Opens at launch/);
    const pill = html.match(/<a class="button outline offer-pill"[\s\S]*?<\/a>/)![0];
    expect(plain(pill.replace(/→/g, ""))).toBe("Lifetime Pro $49 · 25 left");
    const note = /<p class="pay-note"><span data-founding-next-only>([\s\S]*?)<\/span><\/p>/.exec(pricing);
    expect(plain(cap(note, 1))).toBe("25 left at this price then $59");
    const ctas = [...pricing.matchAll(/<a class="button[^"]*" href="(\/app\/signup(?:\?plan=[^"]+)?)"[^>]*>([\s\S]*?)<\/a>/g)].map(
      (m) => [cap(m, 1), plain(cap(m, 2))],
    );
    expect(ctas).toEqual([
      ["/app/signup?plan=year-pass", "Get 1 year"],
      ["/app/signup?plan=lifetime", "Get Lifetime"],
    ]);
    expect(pricing).toMatch(/<a href="\/app\/signup">Start free for 14 days<\/a>/);
  });

  it("the plans: 14 days free with no card, then one payment, no subscription and no free plan", () => {
    const text = plain(html);
    expect(text).not.toMatch(/free forever|never loses a feature|\$0\b|\$30\b|\$3\.99|\$2\.50|\$5\.99|\$48\b|\$4 a month/i);
    expect(html).not.toMatch(/plan=pro-(?:yearly|monthly)/);
    const section = plain(pricing);
    expect(section).toContain("Free for 14 days. Then pay once.");
    expect(section).toContain("No card, no subscription.");
    expect(section).toContain("1 year $29 One-time payment. No subscription.");
    expect(section.match(/30-day money back/g)).toHaveLength(2);
    for (const name of ["description", "og:description"]) {
      const meta = new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`).exec(html);
      expect(cap(meta, 1), name).toContain("Try it free for 14 days, no card.");
    }
  });

  it("the list ticks only what ships; the apps wait, marked soon (owner 2026-12-09)", () => {
    const list = /<ul class="pay-list"[^>]*>([\s\S]*?)<\/ul>/.exec(pricing);
    const items = [...cap(list, 1).matchAll(/<li( class="pay-soon")?>([\s\S]*?)<\/li>/g)];
    const shipped = items.filter((m) => !m[1]).map((m) => plain(cap(m, 2)));
    const soon = items.filter((m) => m[1]).map((m) => plain(cap(m, 2)));
    expect(shipped.length).toBeGreaterThan(0);
    expect(shipped.join(" ")).not.toMatch(/Android|iOS|apps?\b/);
    expect(soon).toEqual(["Android &amp; iOS soon"]);
  });

  it("the structured data's offers: the year for $29, the lifetime spanning the ladder, no subscription, no free offer", () => {
    const json = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
    expect(json).not.toBeNull();
    const graph = (JSON.parse(cap(json, 1)) as { "@graph": { "@type": string; offers?: Record<string, string>[] }[] })["@graph"];
    const offers = graph.find((n) => n["@type"] === "SoftwareApplication")?.offers ?? [];
    expect(offers.map((o) => [o["@type"], o.name])).toEqual([
      ["Offer", "1 year"],
      ["AggregateOffer", "Lifetime Pro"],
    ]);
    expect(offers[0]).toMatchObject({ price: "29", priceCurrency: "USD" });
    expect(offers[0]?.description).toContain("no subscription");
    expect(offers[1]).toMatchObject({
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
  });

  it("Lifetime's card and its FAQ answers hide with the offer once closed; the year stays", () => {
    const offer = tags("data-founding-offer");
    expect(offer.some((t) => t.startsWith('<article class="pay-card pay-best" data-plan="lifetime"'))).toBe(true);
    expect(offer.some((t) => /data-plan="year-pass"/.test(t))).toBe(false);
    expect(html).toMatch(/<details data-founding-offer>\s*<summary>What is Lifetime\?/);
    expect(html).toMatch(/\$29 for a year<span data-founding-offer>/);
    expect(tags("data-founding-closed")).toHaveLength(0);
  });

  it("the FAQ and the structured data state the ladder's numbers", () => {
    const { start, step, perTier, capPrice, seats } = LADDER;
    const said = [`$${start}`, `$${step} every ${perTier} sales`, `$${capPrice}`, `${seats} sales`];
    const answer = /<summary>What is Lifetime\?<\/summary>\s*<p>([\s\S]*?)<\/p>/.exec(html);
    expect(answer).not.toBeNull();
    const faq = cap(answer, 1).replace(/\s+/g, " ");
    const offer = /"name": "Lifetime Pro"[^}]*"description": "([^"]*)"/.exec(html);
    expect(offer).not.toBeNull();
    for (const words of said) {
      expect(faq, "the FAQ").toContain(words);
      expect(cap(offer, 1), "the structured data").toContain(words);
    }
    expect(faq).not.toMatch(/subscription only/);
  });

  it("the FAQ's free-plan answer names the year, Lifetime, the currency and the tax, the same in the structured data", () => {
    const answer = /<summary>Is there a free plan\?<\/summary>\s*<p>([\s\S]*?)<\/p>/.exec(html);
    const faq = cap(answer, 1).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
    const json = /"name": "Is there a free plan\?",\s*"acceptedAnswer": \{\s*"@type": "Answer",\s*"text": "([^"]*)"/.exec(html);
    expect(cap(json, 1)).toBe(faq);
    for (const words of ["$29 for a year", "$49 for Lifetime", "Prices are in USD", "sales tax is added at checkout"]) {
      expect(faq).toContain(words);
    }
  });

  it("the pill links to the pricing", () => {
    const pill = tags("data-founding-offer").find((t) => /class="[^"]*\boffer-pill"/.test(t));
    expect(pill).toBeDefined();
    expect(attrOf(pill!, "href")).toBe("#pricing");
  });
});
