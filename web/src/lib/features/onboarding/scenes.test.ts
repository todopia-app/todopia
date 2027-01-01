import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { commandDefs } from "../../commands";
import { THEMES } from "../../ui/themes/catalog";
import { CHILL_SCENES, TOUR_SCENES } from "./scenes";

// The tour plays the landing's scenes: its copies of the landing's order, names, words and times are compared with the page
// itself, and every scene with the demo that plays it.

const web = join(__dirname, "../../../..");
const page = readFileSync(join(web, "index.html"), "utf8");
const landing = readFileSync(join(web, "src/landing/features.ts"), "utf8");
const demo = readFileSync(join(web, "src/app/demo/scenes/scenes.ts"), "utf8");
const strip = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, "");

describe("TOUR_SCENES", () => {
  it("are the landing's tabs, in its order", () => {
    const tabs = [...page.matchAll(/<button type="button" role="tab"[^>]*data-scene="(\w+)">([\s\S]*?)<\/button>/g)].map((m) => [m[1], strip(m[2]!)]);
    expect(tabs.length).toBeGreaterThan(0);
    expect(TOUR_SCENES.map((s) => [s.id, s.label])).toEqual(tabs);
  });

  it("say what the landing's captions say", () => {
    for (const s of TOUR_SCENES) {
      const caption = new RegExp(`<p data-caption="${s.id}"[^>]*>(.*?)</p>`).exec(page)![1]!;
      expect([...caption.matchAll(/<span>(.*?)<\/span>/g)].map((m) => m[1]), s.id).toEqual(s.steps);
    }
  });

  it("play as long as on the landing", () => {
    const times = /const SCENES = \{(.*?)\};/.exec(landing)![1]!;
    expect(Object.fromEntries([...times.matchAll(/(\w+): ([\d_]+)/g)].map((m) => [m[1], Number(m[2]!.replaceAll("_", ""))]))).toEqual(
      Object.fromEntries(TOUR_SCENES.map((s) => [s.id, s.ms])),
    );
  });

  it("each is a scene of the demo", () => {
    const known = demo.slice(demo.indexOf("export const SCENES"));
    for (const s of TOUR_SCENES) expect(known, s.id).toMatch(new RegExp(`^  ${s.id}[:,]`, "m"));
  });

  it("the buttons run registered commands: the imports and Google Calendar", () => {
    const ids = new Set(commandDefs.map((d) => d.id));
    const ctas = TOUR_SCENES.flatMap((s) => (s.cta ? [[s.id, s.cta.command] as const] : []));
    expect(ctas).toEqual([["google", "calendars.connect"], ["ticktick", "import.open"], ["todoist", "import.open"]]);
    for (const [, command] of ctas) expect(ids).toContain(command);
  });
});

// The tour on Chill Planner: what its buyer has (ADR 0110), short and calm.
describe("CHILL_SCENES", () => {
  it("name nothing that only the full version has, and lead to nothing of it", () => {
    expect(CHILL_SCENES.map((s) => s.id)).toEqual(["today", "themes", "money", "plan"]);
    expect(CHILL_SCENES.flatMap((s) => (s.cta ? [s.cta.command] : []))).toEqual(["nav.settingsSection"]);
    expect(CHILL_SCENES.flatMap((s) => [s.label, ...s.steps]).join(" ")).not.toMatch(/google|ticktick|todoist|import|assistant|todopia/i);
  });

  it("play within a minute, each step in its turn", () => {
    expect(CHILL_SCENES.reduce((sum, s) => sum + s.ms, 0)).toBeLessThan(60_000);
    for (const s of CHILL_SCENES.filter((s) => s.beats)) {
      expect(s.beats, s.id).toHaveLength(s.steps.length);
      expect([...s.beats!, s.ms]).toEqual([...s.beats!, s.ms].toSorted((a, b) => a - b));
    }
  });

  it("the page of Today they play on is built, and is dressed in themes there are", () => {
    expect(readFileSync(join(web, "chill/day/index.html"), "utf8")).toContain("src/app/demo/day/main.ts");
    for (const s of CHILL_SCENES) if (s.address) expect(s.address("blossom")).toMatch(/^\/chill\/day\/#lang=en&theme=blossom$/);
    const themes = new Set(THEMES.map((t) => t.id));
    for (const id of CHILL_SCENES.flatMap((s) => s.dresses ?? [])) expect(themes).toContain(id);
  });
});
