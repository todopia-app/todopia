import { mount } from "svelte";
import { conduct } from "../scenes/conduct";
import Day from "./Day.svelte";
import { openDay } from "./planner.svelte";
import { DAY_SCENES, opened } from "./scenes";
import { stand } from "./still";

// Today in a frame of chillplanner.com's first screen, playing a day by itself: `/chill/day/#lang=ru&theme=ann`. Only Today is
// mounted, on the demo's own stage: a phone gets about a fifth of what the whole app in a frame weighs. No account, no request, nothing
// kept on the device. The page that frames it can say `{theme}`, too. With `&still` no scene plays (`still.ts`).

/** A sunrise first, and after an evening the way back to the morning: unseen, under the picture. */
const SETTLES_MS = 2600;

const asked = new URLSearchParams(location.hash.slice(1));
const language = asked.get("lang") ?? "en";
// The headline fonts of Japanese and Korean, and how their lines break, go by it.
document.documentElement.lang = language;
const day = await openDay(language);
document.body.style.margin = "0";
const mounted = () => new Promise<void>((onbuilt) => mount(Day, { target: document.body, props: { day, onbuilt } }));

async function play() {
  await day.dress(asked.get("theme") ?? "light");
  await mounted();
  let isFirst = true;
  conduct("day", new AbortController(), {
    again: true,
    still: true,
    touch: matchMedia("(max-width: 767px)").matches,
    play: (stage) => DAY_SCENES.day.play(stage, day),
    async ready(stage) {
      if (!isFirst) day.begin();
      isFirst = false;
      await opened(stage);
      await stage.wait(SETTLES_MS);
    },
    heard: (data) => {
      if (typeof data === "object" && data !== null && "theme" in data) void day.dress(String(data.theme));
    },
  });
  // Before the scene is ready: a visitor may take the app already.
  parent.postMessage({ built: true }, location.origin);
}
await (asked.has("still") ? stand(day, asked, mounted) : play());
