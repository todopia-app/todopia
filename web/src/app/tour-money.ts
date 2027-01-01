import type { Component } from "svelte";
import { lang } from "../lib/core/i18n";
import type { Piece } from "../lib/features/onboarding";
import { PAGES } from "../lib/features/life/pages";
import { sampleStateIn } from "../lib/life/domain/sample-state";
import { memoryPhotos } from "../lib/life/memory-photos";
import { NO_PLAN } from "../lib/life/plan";
import { Planner } from "../lib/life/planner.svelte";
import { loadPlannerSpeech, loadSample, spokenLanguage } from "../lib/life/words/speech";
import TourMoney from "./TourMoney.svelte";

/**
 * The Money page with the sample month in it, in memory and in the app's language, for the welcome tour of Chill
 * Planner. Here and not in the tour: a feature imports no other. A chunk of its own, fetched when that scene is near.
 */
export async function openTourMoney(): Promise<Piece> {
  const spoken = spokenLanguage(lang());
  const english = spoken === "en";
  const [{ default: Page }, speech, sample] = await Promise.all([PAGES.money.load(), loadPlannerSpeech(spoken, { hour12: english, firstDay: english ? 0 : 1 }), loadSample(spoken)]);
  // The twentieth: on a month's first days there would be nothing to show.
  const today = new Date();
  const now = new Date(today.getFullYear(), today.getMonth(), 20, 12);
  // Without the sample's accounts: in four currencies and without the day's rates they would be a riddle here.
  const planner = new Planner({ initial: { ...sampleStateIn(now, sample), accounts: [], moves: [] }, now: () => now, plan: NO_PLAN, photos: memoryPhotos(), speech });
  return { component: TourMoney as unknown as Component<Record<string, unknown>>, props: { planner, Page } };
}
