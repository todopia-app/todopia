import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CALENDARS_HELP, WORK_ACCOUNT_HELP } from "../lib/model/external-calendars";

// The help pages (/help/<topic>): static, script-free pages in the legal pages' look. The Calendars window and
// Settings → Connected calendars link "Can't connect a work account?" to /help/google-workspace (external calendars
// spec §5.1, §9 step 5): the link must reach a page that tells a Workspace admin how to allow todopia.
const root = resolve(import.meta.dirname, "../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("/help/google-workspace", () => {
  const html = read("help/google-workspace/index.html");

  it("is the page the app's work-account link opens", () => {
    expect(new URL(WORK_ACCOUNT_HELP).pathname).toBe("/help/google-workspace");
    expect(html).toContain(`<link rel="canonical" href="${WORK_ACCOUNT_HELP}" />`);
  });

  it("names the admin's steps, todopia's OAuth client id and the read-only scope", () => {
    expect(html).toMatch(/<h1[^>]*>[^<]+<\/h1>/);
    expect(html).toContain("API controls");
    expect(html).toMatch(/\d+-[a-z0-9]+\.apps\.googleusercontent\.com/);
    expect(html).toContain("calendar.readonly");
    expect(html).toContain("hello@todopia.app");
  });

  it("carries no script and no inline style (the CSP forbids both)", () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<style/i);
    expect(html).not.toMatch(/\sstyle=/i);
  });

  it("is a build input", () => {
    expect(read("vite.config.ts")).toContain('"help/google-workspace/index.html"');
  });
});

describe("/help/calendars", () => {
  const html = read("help/calendars/index.html");

  it("is the page the app's link and iCloud forms open", () => {
    expect(new URL(CALENDARS_HELP).pathname).toBe("/help/calendars");
    expect(html).toContain(`<link rel="canonical" href="${CALENDARS_HELP}" />`);
    expect(read("vite.config.ts")).toContain('"help/calendars/index.html"');
  });

  it("names Outlook's and Apple's steps as they are named there, and warns about the link", () => {
    for (const words of ["Publish a calendar", "Can view all details", "ICS", "App-Specific Passwords", "Anyone who has the link"]) expect(html).toContain(words);
  });

  it("carries no script and no inline style (the CSP forbids both)", () => {
    expect(html).not.toMatch(/<script|<style|\sstyle=/i);
  });
});
