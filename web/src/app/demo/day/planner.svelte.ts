import "../../../lib/ui/fonts.css";
import "../../../lib/ui/tokens.css";
import "../../../lib/features/life/ui/ui.css";
import "../../../lib/features/life/art/art.css";
import "../../../lib/features/life/today/today.css";
import "../../../lib/features/life/planner.css";
import "../../../lib/features/life/touch.css";
import { loadLook } from "../../../lib/features/life/look.svelte";
import { sampleStateIn } from "../../../lib/life/domain/sample-state";
import { memoryPhotos } from "../../../lib/life/memory-photos";
import { Planner } from "../../../lib/life/planner.svelte";
import { loadPlannerSpeech, loadSample, spokenLanguage } from "../../../lib/life/words/speech";
import { themeById } from "../../../lib/ui/themes/catalog";
import { dayPlan } from "./plan.svelte";

// One day of Aria's planner for the scenes of Today (`scenes.ts`): the sample every filled planner shows, in any language of the
// app, in memory only. It is the day of the pictures (`scripts/chill/app.mjs`), which stand in its place until it is here.

/** The habits that wait in the morning and are ticked while one looks: a phone shows both plants, too. */
export const TICKED = ["move", "friend"] as const;
const WAITING = new Set<string>([...TICKED, "cook", "guitar", "phone"]);
export const MORNING = 9.4;
/** The sun is still there, and the words on the sky have turned light: a little earlier they are dark on violet. */
export const EVENING = 19.5;
const NOON = 13;

/** In a place that only stands there most of the day is behind her: one of the two is ticked. */
const STANDS_WAITING = new Set([...WAITING].filter((id) => id !== "friend"));

export interface Day {
  readonly planner: Planner;
  readonly theme: string;
  /** Fetches what a theme needs. */
  load(theme: string): Promise<void>;
  /** Another theme, once its sheets are here. */
  dress(theme: string): Promise<void>;
  begin(): void;
  /** The hour of the light; after noon what was in the day is done, and the dinner is next. */
  turnTo(hour: number): void;
  /** No scene: her day as it stands at an hour, most of it done. */
  standAt(hour: number): void;
}

export async function openDay(language: string): Promise<Day> {
  const spoken = spokenLanguage(language);
  const hour12 = new Intl.DateTimeFormat(spoken, { hour: "numeric" }).resolvedOptions().hour12 === true;
  const [speech, sample] = await Promise.all([loadPlannerSpeech(spoken, { hour12, firstDay: spoken === "en" ? 0 : 1 }), loadSample(spoken)]);
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- one moment, read only
  const now = new Date(2027, 4, 13, 9, 24);
  const plan = dayPlan(now, sample);
  const state = sampleStateIn(now, sample);
  const habitsBut = (waiting: ReadonlySet<string>) => state.habits.map((habit) => ({ ...habit, val: waiting.has(habit.id) ? 0 : habit.goal }));
  const habits = habitsBut(WAITING);
  // An hour of her own (`live`), so that the light can be led through the day.
  const planner = new Planner({ initial: { ...state, live: false, hour: MORNING, habits, accounts: [], moves: [] }, now: () => now, plan, photos: memoryPhotos(), speech });
  let theme = $state("light");
  const load = async (id: string) => void (await Promise.all([themeById(id)?.load?.(), loadLook(id)]));
  return {
    planner,
    get theme() {
      return theme;
    },
    load,
    async dress(id) {
      if (!themeById(id)) return;
      await load(id);
      theme = id;
      document.documentElement.dataset.theme = id;
    },
    begin() {
      plan.begin();
      planner.set((was) => ({ hour: MORNING, habits, today: { ...was.today, mood: null } }));
    },
    turnTo(hour) {
      if (hour > NOON && (planner.s.hour ?? 0) <= NOON) plan.evening();
      planner.set(() => ({ hour }));
    },
    standAt: (hour) => void planner.set(() => ({ hour, habits: habitsBut(STANDS_WAITING) })),
  };
}
