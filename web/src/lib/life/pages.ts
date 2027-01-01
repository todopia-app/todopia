/** The pages beside the calendar (ADR 0097), in the order of the menu. An id is also the path, `/app/journal`, but for `reset`. */
export const LIFE_PAGES = ["today", "goals", "journal", "library", "money", "vision", "notes", "reset", "trophies"] as const;
export type LifePage = (typeof LIFE_PAGES)[number] | "area";

export const LIFE_AREAS = ["body", "mind", "work", "money", "home", "social", "growth"] as const;
export type LifeArea = (typeof LIFE_AREAS)[number];

export const isLifePage = (id: string): id is LifePage => id === "area" || (LIFE_PAGES as readonly string[]).includes(id);
export const isLifeArea = (id: string | undefined): id is LifeArea => (LIFE_AREAS as readonly (string | undefined)[]).includes(id);

/** `/app/reset` is where a forgotten password is set (`features/auth/routes.ts`), so the weekly check-in has a path of its own. */
const CHECK_IN = "checkin";
/** The page of a path's part after `/app/`; undefined when it names none. */
export const pageOfPath = (part: string): LifePage | undefined => (part === CHECK_IN ? "reset" : part !== "reset" && isLifePage(part) ? part : undefined);

/** `/app/today`, `/app/area/body`. */
export const pagePath = (page: LifePage, area?: LifeArea): `/app/${string}` => (page === "area" ? `/app/area/${area ?? LIFE_AREAS[0]}` : `/app/${page === "reset" ? CHECK_IN : page}`);
