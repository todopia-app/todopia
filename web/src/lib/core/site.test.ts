import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { named, site, siteOf } from "./site";

describe("siteOf", () => {
  it("is Chill Planner at its own hosts alone; any other host is todopia's", () => {
    expect(["chillplanner.com", "ChillPlanner.com", "chill.localhost"].map((h) => siteOf(h).key)).toEqual(["chill", "chill", "chill"]);
    for (const h of ["todopia.app", "localhost", "127.0.0.1", "plan.example", "chillplanner.com.evil.example", "xchillplanner.com", ""]) expect(siteOf(h).key, h).toBe("todopia");
    expect(site.key).toBe("todopia");
  });
});

describe("named", () => {
  const chill = siteOf("chillplanner.com");
  it("puts the site's name, host and address in the words, and leaves todopia's as they are", () => {
    const text = "Todopia: open todopia.app, or write to hello@todopia.app. В todopia всё есть.";
    expect(named(text, chill)).toBe("Chill Planner: open chillplanner.com, or write to support@chillplanner.com. В Chill Planner всё есть.");
    expect(named(text, siteOf("todopia.app"))).toBe(text);
  });
});

it("the service worker's own copy of the list says the same", () => {
  const text = readFileSync(resolve(import.meta.dirname, "../../sw/notification.ts"), "utf8");
  const hosts = new RegExp(/const chill = \/(.+)\/\.test/.exec(text)![1]!);
  for (const h of ["chillplanner.com", "chill.localhost", "todopia.app", "localhost", "xchillplanner.com"]) expect(hosts.test(h), h).toBe(siteOf(h).key === "chill");
  const chill = siteOf("chillplanner.com");
  expect(text).toContain(`"${chill.name}"`);
  expect(text).toContain(`"${chill.mark!.touch}"`);
});
