import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The legal pages are static HTML like the landing: Paddle, Google's OAuth review and the Play listing link to them.
const root = resolve(import.meta.dirname, "../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");
const PATHS = ["privacy", "terms", "refund"] as const;

describe.each(PATHS)("/%s", (name) => {
  const file = `${name}/index.html`;

  it("exists with a title, an h1, the support address and the seller's placeholders (filled at release)", () => {
    expect(existsSync(resolve(root, file))).toBe(true);
    const html = read(file);
    expect(html).toMatch(/<title>[^<]+<\/title>/);
    expect(html).toMatch(/<h1[^>]*>[^<]+<\/h1>/);
    expect(html).toContain("hello@todopia.app");
    expect(html).toContain("{{LEGAL_NAME}}");
    expect(html).toMatch(/IDNO(?: |<\/dt>\s*<dd>)\{\{LEGAL_IDNO\}\}/);
  });

  it("carries no script and no inline style (the CSP forbids both)", () => {
    const html = read(file);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<style/i);
    expect(html).not.toMatch(/\sstyle=/i);
  });

  it("is linked from the landing's footer", () => {
    const footer = /<footer>[\s\S]*?<\/footer>/.exec(read("index.html"))?.[0] ?? "";
    expect(footer).toContain(`href="/${name}"`);
  });
});

describe("the pages' claims", () => {
  it("/terms states the trial, the two one-time plans, what ends and the refund (Paddle's review checks them; ADR 0088)", () => {
    const html = read("terms/index.html").replace(/\s+/g, " ");
    expect(html).toMatch(/14 days of every feature, free and without a card/);
    expect(html).toMatch(/Both plans are one payment/);
    expect(html).toMatch(/nothing renews by itself/);
    expect(html).toMatch(/Lifetime Pro, gives you everything in todopia for as long as todopia runs/);
    expect(html).toMatch(/editing pauses until you choose a plan/);
    expect(html).toMatch(/back in full within 30 days/);
    expect(html).not.toMatch(/\bbeta\b|monthly|renews automatically|moves to Free/i);
  });

  it("/privacy carries Google's Limited Use statement and the revoke link (the OAuth review needs both)", () => {
    const html = read("privacy/index.html");
    expect(html).toContain("https://developers.google.com/terms/api-services-user-data-policy");
    expect(html).toMatch(/including the Limited Use requirements/);
    expect(html).toContain("https://myaccount.google.com/permissions");
    expect(html).toContain("calendar.readonly");
  });

  it("/privacy names the visit statistics: our own Umami, no cookies, the sign-up source (funnel analytics spec §7)", () => {
    const html = readFileSync(resolve(root, "privacy/index.html"), "utf8");
    expect(html).toMatch(/Umami running on our own server, without cookies/);
    expect(html).toMatch(/Where you signed up from/);
    expect(html).toMatch(/no third-party trackers/);
    expect(html).not.toMatch(/No ads, no trackers/);
  });

  it("/privacy explains AI assistants: what they read, only on use, the vendor the person chose, how to disconnect, no ads or tracking", () => {
    const html = read("privacy/index.html");
    expect(html).toMatch(/<h2>AI assistants<\/h2>/);
    expect(html).toMatch(/disconnect/);
    expect(html).toMatch(/only when you use/);
    expect(html).toMatch(/company you chose/);
    expect(html).toMatch(/Sign out everywhere/);
    expect(html).toMatch(/never use what an assistant reads for ads or tracking/);
    expect(html).toMatch(/no third-party trackers/);
    expect(html).toContain("Effective 2027-01-01");
    expect(html).toMatch(/press Allow/);
    // "it" after "assistant connections" read as the connections: the data is what is never sold.
    expect(html).not.toMatch(/do not sell it/);
    expect(html).toMatch(/we never sell your data/);
    expect(html).toMatch(/not one of the companies that help us run todopia/);
    expect(html).toMatch(/whatever it asks to read/);
    expect(html).toMatch(/record of what an assistant changed for 30 days/);
    expect(html).toMatch(/Whether assistants see your money and your journal, with your moods, you decide when you connect one/);
    expect(html).toMatch(/the text files attached to them, your settings/);
    expect(html).toMatch(/deletes from Trash, after asking you, cannot be brought back/);
    expect(html).toMatch(/connected assistants and the record of their changes/);
  });

  it("/privacy says assistants do not receive connected Google calendars' events, and Google's data is shown only on the person's devices", () => {
    const html = read("privacy/index.html");
    const section = html.slice(html.indexOf("<h2>AI assistants</h2>"), html.indexOf("<h2>Google user data</h2>"));
    expect(section).toMatch(/do not receive the events of your connected calendars or the calendars' names/);
    expect(html).toMatch(/We use this only to show your events beside your tasks in todopia, on your own devices/);
  });

  it("/terms says an assistant acts with the person's access and that they answer for it", () => {
    const html = read("terms/index.html");
    expect(html).toMatch(/AI assistant/);
    expect(html).toMatch(/disconnect/);
    expect(html).toMatch(/you answer for it/);
    expect(html).toMatch(/30 days/);
    expect(html).toContain("Effective 2027-01-01");
  });

  it("/privacy has a 'Delete your account' section for the Play listing's deletion link", () => {
    const html = read("privacy/index.html");
    expect(html).toMatch(/<h2 id="delete-account">Delete your account<\/h2>/);
    expect(html).toMatch(/Android app: Settings → Account → Delete account/);
    expect(html).toContain('href="https://todopia.app/app"');
  });

  it("/terms names Moldova's law and Paddle as the Merchant of Record", () => {
    const html = read("terms/index.html");
    expect(html).toMatch(/law[^.]*Moldova|Moldova[^.]*law/i);
    expect(html).toMatch(/Paddle\.com[^.]*Merchant of Record/);
  });

  it("/refund says 30 days, for both one-time payments, with no subscription and no Free plan (ADR 0088)", () => {
    const html = read("refund/index.html").replace(/\s+/g, " ");
    expect(html).toContain("30 days");
    expect(html).toMatch(/both a year and Lifetime/);
    expect(html).toMatch(/Nothing renews by itself/);
    expect(html).toMatch(/nothing is deleted/);
    expect(html).not.toMatch(/monthly|cancel a subscription|moves to Free/i);
  });
});

describe("deploy/fill-legal.sh", () => {
  const script = resolve(root, "../deploy/fill-legal.sh");
  const copy = () => {
    const dir = mkdtempSync(join(tmpdir(), "legal-"));
    for (const name of PATHS) cpSync(resolve(root, name), join(dir, name), { recursive: true });
    return dir;
  };
  const env = { PATH: process.env.PATH ?? "", TP_LEGAL_NAME: "Ana Test", TP_LEGAL_IDNO: "1234567890123", TP_LEGAL_ADDRESS: "1 Example St, Ștefan & <Co>" };

  it("fills every placeholder of the three pages, HTML-escaped", () => {
    const dir = copy();
    try {
      execFileSync(script, [dir], { env });
      for (const name of PATHS) {
        const html = readFileSync(join(dir, name, "index.html"), "utf8");
        expect(html).not.toContain("{{LEGAL_");
        expect(html).toContain("Ana Test");
        expect(html).toContain("1234567890123");
      }
      expect(readFileSync(join(dir, "terms", "index.html"), "utf8")).toContain("1 Example St, Ștefan &amp; &lt;Co&gt;");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses to run without a value", () => {
    const dir = copy();
    try {
      expect(() => execFileSync(script, [dir], { env: { ...env, TP_LEGAL_ADDRESS: "" }, stdio: "pipe" })).toThrow();
      expect(readFileSync(join(dir, "terms", "index.html"), "utf8")).toContain("{{LEGAL_ADDRESS}}");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
