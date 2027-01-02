import { untrack } from "svelte";
import type { Commands } from "../../commands";
import { LIFE_BOOKS_DB } from "../../blob/name";
import { Book } from "../../life/book";
import { BookFileStore } from "../../life/book-files";
import { dayOf } from "../../life/domain/dates";
import { deviceStorage, lastAccount } from "../../life/device";
import { photoApi } from "../../life/photo-api";
import { openPhotoDisk } from "../../life/photo-disk";
import { PhotoStore } from "../../life/photos";
import { Planner } from "../../life/planner.svelte";
import { rateKeeper } from "../../life/rates";
import type { State } from "../../life/domain/types";
import { loadPlannerSpeech, loadSample, spokenLanguage } from "../../life/words/speech";
import { fetchRareLetters } from "../../life/words/rare-letters";
import type { SyncEngine } from "../../sync";
import { todopiaPlan } from "./todopia-plan.svelte";
import type { WeatherAt } from "./weather";

export interface LifeOptions {
  engine: SyncEngine;
  commands: Commands;
  /** The interface's language. */
  language: string;
  /** The clock and the first day of the week, as the calendar has them. */
  habits(): { hour12: boolean; firstDay: number };
  /** How long a task with a time lasts when nobody says, in minutes: Settings → Calendar. */
  taskMinutes(): number;
  /** Where the person is, and whether the weather is shown; null without a place. */
  weather(): WeatherAt | null;
  /** A picture or a book's file stays on this device only, or a text is too long to keep. */
  onproblem(what: "full" | "refused" | "too-large" | "book-full" | "book-refused"): void;
}

/**
 * The life pages' planner while an account is open: it starts with the first page shown and then lives beside the
 * calendar, so that a timer goes on and a page opens at once.
 */
export interface LifeSession {
  readonly planner: Planner;
  readonly weather: WeatherAt | null;
  /** Writes what waits, now: before an undo, before the page goes. */
  flush(): void;
  dispose(): void;
}

/** Accounts in two currencies, the main one counted. Nobody else asks for rates. */
const needsRates = ({ accounts, currency }: State): boolean => accounts.some((account) => account.currency !== currency);

const MINUTE = 60_000;
const refuse = () => "unavailable" as const;

export async function startLife({ engine, commands, language, habits, taskMinutes, weather, onproblem }: LifeOptions): Promise<LifeSession> {
  const spoken = spokenLanguage(language);
  const speech = await loadPlannerSpeech(spoken, habits());
  fetchRareLetters(spoken);

  const photos = new PhotoStore({ disk: () => openPhotoDisk(), api: photoApi(), onRefused: onproblem });
  const files = new BookFileStore({ disk: () => openPhotoDisk(undefined, LIFE_BOOKS_DB), onRefused: (why) => onproblem(`book-${why}`) });
  let isCaughtUp = $state(engine.status === "synced");
  const book = new Book({
    engine,
    // What a person typed before the access ended is kept (billing spec §5.4); the clock and the counts ask nobody to pay.
    write: (mutations, o) => (o.undo ? commands.runSaved : commands.canEdit ? commands.run : refuse)("life.change", { mutations, ...o }) === "ran",
    isCaughtUp: () => isCaughtUp,
    onTooLarge: () => onproblem("too-large"),
  });
  const storage = deviceStorage();
  const rates = rateKeeper({ storage });
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- the day it starts on
  let day = $state(dayOf(new Date()));
  let planner!: Planner;
  const stopEffects = $effect.root(() => {
    planner = new Planner({ initial: book.state, plan: todopiaPlan({ engine, commands, today: () => day, taskMinutes }), photos, files, lastAccount: lastAccount(storage), pastRates: rates, speech });
    planner.market = rates.market;
    $effect(() => {
      planner.locked = !commands.canEdit;
    });
    // Counted when a task changes, not when the planner does: two devices whose zones count a day differently would
    // correct each other for ever.
    $effect(() => {
      const { done } = planner.plan;
      if (commands.canEdit) untrack(() => planner.countTasks(done));
    });
    $effect(() => {
      const { goals } = planner.plan;
      if (isCaughtUp) untrack(() => planner.noticeGoals(goals));
    });
    $effect(() => {
      if (needsRates(planner.s)) askRates();
    });
    $effect(() => {
      if (isCaughtUp || engine.status !== "synced") return;
      isCaughtUp = true;
      untrack(() => book.caughtUp());
    });
    // The pictures are small; a removed book may hold a hundred megabytes of this device.
    $effect(() => {
      if (!isCaughtUp) return;
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- asked once, at the start
      const named = new Set(untrack(() => planner.s.books).map(({ file }) => file?.id));
      void files.keepOnly((id) => named.has(id));
    });
    // The words are here already: only the formats are made anew.
    $effect(() => {
      const { hour12, firstDay } = habits();
      void loadPlannerSpeech(spoken, { hour12, firstDay }).then((next) => (planner.speech = next));
    });
  });
  function askRates() {
    void rates.ask().then((market) => market && (planner.market = market));
  }
  const stopBook = book.connect(planner);

  // Midnight can pass while the planner stays open.
  const tick = () => {
    planner.tick();
    day = planner.s.day;
    if (needsRates(planner.s)) askRates();
  };
  const timer = setInterval(tick, MINUTE);
  const onVisible = () => {
    if (document.visibilityState !== "visible") return;
    tick();
    send();
  };
  const send = () => void [photos.send(), files.send()];
  document.addEventListener("visibilitychange", onVisible);
  addEventListener("online", send);
  send();
  // For `scripts/life-shots.mjs`, which fills a planner on a dev stand; a build leaves it out.
  if (import.meta.env.DEV) Object.assign(globalThis, { tpLife: { planner, loadSample, engine, commands } });

  return {
    planner,
    get weather() {
      return weather();
    },
    flush: () => book.flush(),
    dispose() {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      removeEventListener("online", send);
      stopBook();
      stopEffects();
      photos.close();
      files.close();
    },
  };
}
