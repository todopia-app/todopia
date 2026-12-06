import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AppIcon } from "../core/pb/todopia/sync/v1/entities_pb";
import { appIconName } from "../ui/theme-icon";
import { preferences } from "./settings";
import { fakeEngine } from "../../../test/commands-fixtures";
import { settings } from "../../../test/sync-fixtures";

// The shared corpus (app icons spec 2026-11-29 §3): Android and iOS run the same cases of
// `proto/testdata/app-icons/cases.json`. Each case goes through a settings row, so the proto's UNSPECIFIED style is
// read the way the app reads it.

interface Case {
  name: string;
  style: "plastic" | "realistic" | "standard" | "unspecified";
  theme: string;
  theme_light: string;
  theme_dark: string;
  icon: string;
}
const cases = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../../proto/testdata/app-icons/cases.json"), "utf8")) as Case[];
const STYLES: Record<Case["style"], AppIcon> = {
  plastic: AppIcon.PLASTIC,
  realistic: AppIcon.REALISTIC,
  standard: AppIcon.STANDARD,
  unspecified: AppIcon.UNSPECIFIED,
};

describe("appIconName corpus", () => {
  it("is not empty", () => expect(cases.length).toBeGreaterThan(20));
  for (const c of cases) {
    it(c.name, () => {
      const row = settings("s1", "u1", { appIcon: STYLES[c.style], theme: c.theme, themeLight: c.theme_light, themeDark: c.theme_dark });
      const p = preferences(fakeEngine({ settings: [row] }), "u1");
      expect(appIconName(p.appIcon, p.theme)).toBe(c.icon);
    });
  }
});
