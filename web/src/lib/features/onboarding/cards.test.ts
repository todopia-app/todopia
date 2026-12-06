import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { commandDefs } from "../../commands";
import { mediaSrc, SHOW_TRIAL_LINE, TOUR_CARDS } from "./cards";

// The welcome tour's cards (onboarding spec §4): the owner's list in the owner's order, the Pro badges as the pricing
// has them, the buttons naming real commands, and a clip or picture on disk for every card in both schemes.

const PUBLIC = join(__dirname, "../../../../public");

describe("TOUR_CARDS", () => {
  it("are the owner's cards, in order, each id once", () => {
    expect(TOUR_CARDS.map((c) => c.id)).toEqual([
      "drag",
      "lists",
      "done",
      "undo",
      "palette",
      "details",
      "reminders",
      "covers",
      "themes",
      "import",
      "weather",
      "android",
    ]);
  });

  it("badge covers, themes and weather as Pro, and nothing else", () => {
    expect(TOUR_CARDS.filter((c) => c.pro).map((c) => c.id)).toEqual(["covers", "themes", "weather"]);
  });

  it("the import card offers TickTick (free) and Google Calendar (Pro) through their commands", () => {
    const ctas = TOUR_CARDS.find((c) => c.id === "import")!.ctas!;
    expect(ctas).toEqual([
      expect.objectContaining({ kind: "command", command: "import.open" }),
      expect.objectContaining({ kind: "command", command: "calendars.connect", pro: true }),
    ]);
    expect(ctas[0]).not.toHaveProperty("pro", true);
  });

  it("every command a card names is registered", () => {
    const ids = new Set(commandDefs.map((d) => d.id));
    for (const c of TOUR_CARDS) {
      if (c.key) expect(ids, c.id).toContain(c.key);
      for (const cta of c.ctas ?? []) if (cta.kind === "command") expect(ids, c.id).toContain(cta.command);
    }
  });

  it("the Android card's Download has no store link yet (it shows Coming soon)", () => {
    const cta = TOUR_CARDS.find((c) => c.id === "android")!.ctas![0]!;
    expect(cta).toMatchObject({ kind: "link", href: null });
  });

  it("the reminders card says what Free and Pro get", () => {
    expect(TOUR_CARDS.find((c) => c.id === "reminders")!.text).toMatch(/Free: 1 per task, Pro: up to 5/);
  });

  it("the trial line stays off until billing exists", () => {
    expect(SHOW_TRIAL_LINE).toBe(false);
  });

  it("has a clip or picture on disk for every card, light and dark", () => {
    for (const c of TOUR_CARDS) {
      for (const dark of [false, true]) {
        const src = mediaSrc(c.media, dark);
        expect(existsSync(join(PUBLIC, src.poster)), `${c.id} poster ${src.poster}`).toBe(true);
        if (src.video) expect(existsSync(join(PUBLIC, src.video)), `${c.id} video ${src.video}`).toBe(true);
      }
    }
  });
});

describe("mediaSrc", () => {
  it("names the scheme's loop and its poster under /landing/, a still only a picture", () => {
    expect(mediaSrc({ kind: "loop", name: "step-drag" }, true)).toEqual({ video: "/landing/step-drag-dark.mp4", poster: "/landing/step-drag-dark.webp" });
    expect(mediaSrc({ kind: "loop", name: "step-drag" }, false)).toEqual({ video: "/landing/step-drag-light.mp4", poster: "/landing/step-drag-light.webp" });
    expect(mediaSrc({ kind: "still", name: "tour-android" }, false)).toEqual({ poster: "/landing/tour-android-light.webp" });
  });
});
