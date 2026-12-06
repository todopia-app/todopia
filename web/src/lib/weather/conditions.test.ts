import { describe, expect, it } from "vitest";
import type { Sky } from "./client";
import { skyIcon, skyLabel } from "./conditions";

const SKIES: Sky[] = ["clear", "partly_cloudy", "cloudy", "fog", "drizzle", "rain", "snow", "thunder"];

describe("conditions", () => {
  it.each(SKIES)("%s has a day and a night icon of plain Feather shapes", (sky) => {
    for (const day of [true, false]) {
      const markup = skyIcon(sky, day);
      const tags = [...markup.matchAll(/<\/?([a-zA-Z][\w-]*)/g)].map((m) => m[1]);
      expect(tags.length).toBeGreaterThan(0);
      for (const tag of tags) expect(["path", "line", "polyline", "circle", "rect", "polygon"]).toContain(tag);
      expect(markup).not.toMatch(/<script|style\s*=|\bon\w+\s*=/i);
    }
  });

  it("only clear and partly cloudy differ by night", () => {
    for (const sky of SKIES) {
      const differs = skyIcon(sky, true) !== skyIcon(sky, false);
      expect(differs, sky).toBe(sky === "clear" || sky === "partly_cloudy");
    }
  });

  it("every bucket has a label, an unknown one is cloudy", () => {
    expect(skyLabel("thunder")).toBe("Thunderstorm");
    expect(skyLabel("partly_cloudy")).toBe("Partly cloudy");
    for (const sky of SKIES) expect(skyLabel(sky).length).toBeGreaterThan(0);
    expect(skyIcon("hail" as Sky, true)).toBe(skyIcon("cloudy", true));
    expect(skyLabel("hail" as Sky)).toBe("Cloudy");
  });
});
