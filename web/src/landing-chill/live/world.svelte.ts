import "../../lib/ui/fonts.css";
import "../../lib/ui/tokens.css";
import "../../lib/features/life/ui/ui.css";
import "../../lib/features/life/art/art.css";
import "../../lib/features/life/today/today.css";
import "../../lib/features/life/planner.css";
import "../../lib/features/life/touch.css";
import { dayOf } from "../../lib/life/domain/dates";
import { sampleStateIn } from "../../lib/life/domain/sample-state";
import { memoryPhotos } from "../../lib/life/memory-photos";
import { NO_PLAN, type Plan, type PlanNote } from "../../lib/life/plan";
import { Planner } from "../../lib/life/planner.svelte";
import { loadPlannerSpeech, loadSample, type Language } from "../../lib/life/words/speech";
import { loadLook } from "../../lib/features/life/look.svelte";
import { themeById } from "../../lib/ui/themes/catalog";

// One planner behind all live pieces of the page: Aria's (`sample-state.ts`), in memory, in the page's language. What a
// visitor changes is gone with the page.

export interface World {
  readonly planner: Planner;
  /** The theme that every piece wears: the place chosen above. */
  readonly theme: string;
}

/**
 * Her day: today, and in the first half of a month its middle Thursday, or the month's money and moods would be one line
 * long. The hour goes on.
 */
function herNow(): Date {
  const now = new Date();
  if (now.getDate() >= 14) return now;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a moment that is read, never watched
  const middle = new Date(now.getFullYear(), now.getMonth(), 14, now.getHours(), now.getMinutes());
  middle.setDate(14 + ((4 - middle.getDay() + 7) % 7));
  return middle;
}

/** Where a calendar begins with Sunday: English as the app has it, Portuguese as in Brazil. */
const SUNDAY_FIRST = new Set<string>(["en", "pt", "hi", "ja", "ko"]);

let theme = $state("light");
let scheme = Promise.resolve();

/** Dresses every piece in another theme, once its sheets are here: the pieces never stand undressed. */
export function dress(id: string): Promise<void> {
  const info = themeById(id);
  if (!info) return scheme;
  return (scheme = Promise.all([info.load?.(), loadLook(id)]).then(
    () => {
      theme = id;
      document.documentElement.dataset.theme = id;
    },
    (error: unknown) => console.warn(`chill: the theme ${id} did not load`, error),
  ));
}

async function open(language: Language, notes: readonly (readonly [title: string, text: string])[]): Promise<World> {
  // As a clock and a calendar of its speakers go; the page knows no region.
  const hour12 = new Intl.DateTimeFormat(language, { hour: "numeric" }).resolvedOptions().hour12 === true;
  const [speech, sample] = await Promise.all([loadPlannerSpeech(language, { hour12, firstDay: SUNDAY_FIRST.has(language) ? 0 : 1 }), loadSample(language)]);
  const now = herNow();
  const today = dayOf(now);
  const state = sampleStateIn(now, sample);
  const waiting = new Set(["move", "walk", "friend", "cook", "guitar", "phone"]);
  const at = (title: string, s: number, e: number) => ({ id: title, date: today, title, s, e, c: "#5b7fb4" });
  const plan: Plan = {
    ...NO_PLAN,
    on: (day) => (day === today ? [at(sample.events.shoot, 11, 13), at(sample.events.dinner, 19, 21)] : []),
    notes: notes.map(([title, text], i): PlanNote => ({ id: String(i), title, text, list: { id: "notes", name: "", c: "#5b7fb4" }, pinned: i === 0, at: 0 })),
  };
  const planner = new Planner({
    initial: {
      ...state,
      // Her own hour, so that the slider of the day is there; a bright morning to begin with.
      live: false,
      hour: 10.5,
      habits: state.habits.map((habit) => (waiting.has(habit.id) ? { ...habit, val: 0 } : { ...habit, val: habit.goal })),
      accounts: [],
      moves: [],
      // The card of words lies half under a picture when the board is narrow.
      board: state.board.filter(({ words }) => words !== sample.board.words),
    },
    now: herNow,
    plan,
    photos: memoryPhotos(),
    speech,
  });
  return {
    planner,
    get theme() {
      return theme;
    },
  };
}

let world: Promise<World> | undefined;
/** The same world for every piece. */
export const openWorld = (language: string): Promise<World> =>
  // The pinned notes are the page's own words, in the HTML of the last piece.
  (world ??= open(language as Language, JSON.parse(document.querySelector<HTMLElement>('[data-live="also"]')!.dataset.notes!)));
