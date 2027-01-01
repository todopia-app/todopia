import { named, type Stage } from "../scenes/stage";
import { EVENING, MORNING, TICKED, type Day } from "./planner.svelte";

// The scenes of Today, on the stage of the demo's (`../scenes/stage.ts`). A phone gets a thumb and the page moved by it.

export interface DayScene {
  play(s: Stage, day: Day): Promise<void>;
}

const phone = () => matchMedia("(max-width: 767px)").matches;
/** The light goes on in steps that the picture glides over (`art/day.svelte.ts`): one begins while the last still runs. */
const STEP_HOURS = 1.15;
const STEP_MS = 430;
/** Which face of the five. */
const HAPPY = 3;

const plant = (id: string) => () => document.querySelector<SVGGElement>(`.hero [data-habit="${id}"]`);
const face = () => document.querySelectorAll<HTMLElement>(".moods button")[HAPPY];
const page = () => document.querySelector<HTMLElement>("main.app")!;

/** A point of `e` that a press would meet: a plant is thin, and its box is mostly meadow. */
function on(e: Element): { dx: number; dy: number } {
  const r = e.getBoundingClientRect();
  for (const y of [0.16, 0.24, 0.32, 0.45, 0.6, 0.75])
    for (const x of [0.5, 0.42, 0.58, 0.3, 0.7]) if (e.contains(document.elementFromPoint(r.x + r.width * x, r.y + r.height * y))) return { dx: r.width * x, dy: r.height * y };
  throw new Error("scene: nothing of it can be pressed");
}

async function evening(s: Stage, day: Day) {
  for (let hour = MORNING + STEP_HOURS; ; hour += STEP_HOURS) {
    day.turnTo(Math.min(hour, EVENING));
    if (hour >= EVENING) return s.wait(1000);
    await s.wait(STEP_MS);
  }
}

export const DAY_SCENES = {
  /** A good morning, two habits ticked and their plants opening, a mood, and the light going over into the evening. */
  day: {
    async play(s, day) {
      await s.wait(500);
      if (phone()) {
        const [first, second] = [await s.see(plant(TICKED[0])), await s.see(plant(TICKED[1]))];
        // No camera here: a phone's page is as large as the device already, and a closer look would cut its greeting.
        await s.click(first, { ms: 500, ...on(first) });
        await s.wait(850);
        await s.click(second, { ms: 350, ...on(second) });
        await s.wait(1250);
        const way = (await s.see(face)).closest(".card")!.getBoundingClientRect().y - innerHeight * 0.1;
        await s.scroll(page(), way, 1000);
        await s.click(await s.see(face), { ms: 300 });
        await s.wait(850);
        await s.scroll(page(), -way, 1000);
      } else {
        const cards = document.querySelectorAll<HTMLElement>(".habits .habit .hit");
        const card = (id: string) => cards[day.planner.s.habits.findIndex((habit) => habit.id === id)];
        await s.click(await s.see(face), { ms: 900 });
        await s.wait(600);
        // The cards and, above them, the plants they open.
        const [first, second] = [await s.see(() => card(TICKED[0])), await s.see(() => card(TICKED[1]))];
        const [a, b] = [first.getBoundingClientRect(), second.getBoundingClientRect()];
        s.zoom({ x: (a.x + b.right) / 2, y: a.y - 90 }, 1.5, 700);
        await s.click(first, { ms: 850 });
        await s.wait(700);
        await s.click(second, { ms: 600 });
        await s.wait(1100);
        s.zoom();
      }
      void s.away(700).catch(() => {});
      await evening(s, day);
      await s.wait(700);
    },
  },
} satisfies Record<string, DayScene>;

/** The page stands as its picture does: a morning, built, its letters here. `named` keeps a change of the page's words from passing unseen. */
export async function opened(s: Stage) {
  await s.see(() => document.querySelector(".hero h1"));
  await s.see(() => document.querySelector(".habits .habit") ?? named("button", "+"));
  await document.fonts.ready;
}
