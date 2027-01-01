import { tick } from "svelte";
import { MORNING, type Day } from "./planner.svelte";

// Today as it stands in a place, without a scene: `/chill/day/#lang=ru&theme=ann&hour=21&still`. The places of chillplanner.com are this
// frame over a picture without words (`src/landing-chill/places-show.ts`): the words are the app's own, in any language. The page
// says `{prepare}` when it may soon want a theme, `{theme, hour}` when it does, and hears `{dressed}` once it stands there.

/** Longer than any sunrise (`features/life/art/day.svelte.ts`). */
const PAST_SUNRISE_MS = 5000;

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

export async function stand(day: Day, asked: URLSearchParams, mounted: () => Promise<void>): Promise<void> {
  const tell = (message: object) => parent.postMessage(message, location.origin);
  // A scene begins with its sunrise. The picture that lies over it shows the hour itself, so here the light is there at once: while
  // a place is being dressed, its frames are told a later time.
  let isHurried = true;
  const frames = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (then) => frames((now) => then(isHurried ? now + PAST_SUNRISE_MS : now));

  let wish = 0;
  async function enter(theme: string, hour: number) {
    const mine = ++wish;
    isHurried = true;
    await day.dress(theme);
    if (mine !== wish) return;
    day.standAt(hour);
    await tick();
    await document.fonts.ready;
    for (let i = 0; i < 3; i++) await nextFrame();
    if (mine !== wish) return;
    // The plants grow into a place when it is new: here they stand in the picture already.
    for (const animation of document.getAnimations()) if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
    isHurried = false;
    tell({ dressed: theme });
  }
  window.addEventListener("message", ({ origin, source, data }: MessageEvent<{ prepare?: string; theme?: string; hour?: number } | null>) => {
    if (origin !== location.origin || source !== parent || typeof data !== "object" || data === null) return;
    if (data.prepare !== undefined) void day.load(data.prepare);
    if (data.theme !== undefined) void enter(data.theme, data.hour ?? MORNING);
  });

  const [theme, hour] = [asked.get("theme") ?? "light", Number(asked.get("hour") ?? MORNING)];
  await day.dress(theme);
  day.standAt(hour);
  await mounted();
  await enter(theme, hour);
}
