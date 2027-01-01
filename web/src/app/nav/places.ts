import { t } from "../../lib/core/i18n";
import type { Route } from "../../lib/commands";
import { LIFE_AREAS, type LifeArea, type LifePage } from "../../lib/life/pages";
import type { NavIconName } from "./icons";

/** A place the menus lead to: the calendar, or a page beside it (ADR 0097). */
export interface Place {
  page: Exclude<LifePage, "area"> | "calendar";
  icon: NavIconName;
  label: string;
  /** Its own colour, for its icon. A theme may set `--nav-<page>` instead. */
  colour: string;
}

const place = (page: Place["page"] & NavIconName, label: string, colour: string): Place => ({ page, icon: page, label, colour: `var(--nav-${page}, ${colour})` });

export const PLACES: readonly Place[] = [
  place("today", t("Today"), "#c2628a"),
  place("calendar", t("Calendar"), "#5b7fb4"),
  place("goals", t("Goals"), "#4f8a78"),
  place("journal", t("Journal"), "#8a76bd"),
  place("library", t("Books"), "#a0713f"),
  place("money", t("Money"), "#5f9c86"),
  place("vision", t("Pinboard"), "#cc6f55"),
  place("notes", t("Notes"), "#c79843"),
  place("reset", t("Weekly check-in"), "#6b7cc4"),
  place("trophies", t("Keepsakes"), "#b3842c"),
];

export interface AreaPlace {
  area: LifeArea;
  label: string;
  colour: string;
}
const AREA_LOOKS: Record<LifeArea, Omit<AreaPlace, "area">> = {
  body: { label: t("Body"), colour: "#cc6f55" },
  mind: { label: t("Mind"), colour: "#8a76bd" },
  work: { label: t("Craft"), colour: "#5b7fb4" },
  money: { label: t("Money"), colour: "#5f9c86" },
  home: { label: t("Home"), colour: "#c79843" },
  social: { label: t("People"), colour: "#c96a8d" },
  growth: { label: t("Play"), colour: "#4a97a8" },
};
export const AREA_PLACES: readonly AreaPlace[] = LIFE_AREAS.map((area) => ({ area, ...AREA_LOOKS[area] }));
export const AREAS_COLOUR = "var(--nav-areas, #4a97a8)";

/** On a phone's bar, either side of the plus; the rest waits under More. */
const THUMB: readonly Place["page"][] = ["today", "calendar", "journal"];
export const THUMB_PLACES = PLACES.filter((p) => THUMB.includes(p.page));
export const MORE_PLACES = PLACES.filter((p) => !THUMB.includes(p.page));

/** Whether a route is this place. Settings and an assistant's request lie over the place they were opened from. */
export const isAt = (at: Route, page: Place["page"]): boolean => (page === "calendar" ? at.name === "home" : at.name === "page" && at.page === page);

