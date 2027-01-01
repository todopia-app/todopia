import type { Component } from "svelte";
import { lang, t, tc } from "../../core/i18n";
import type { Args, CommandId } from "../../commands";

// The scenes of the welcome tour (onboarding spec §3-4, owner 2026-12-23): the landing's window, `/app/demo#scene=<id>` playing one
// feature after another in the real app. Their order, words, icons and times are the landing's (`index.html`, `landing/features.ts`);
// `scenes.test.ts` compares them, so a change there is a change here.

export interface TourScene {
  id: string;
  label: string;
  /** The inner markup of its 24 × 24 icon (`ui/Icon` `paths`). */
  icon: string;
  /** What it shows, step by step; the scene says which step it is at. */
  steps: readonly string[];
  /** How long it plays: the light that fills its tab. */
  ms: number;
  /** Doing for real what the scene shows. */
  cta?: { label: string; command: Extract<CommandId, "import.open" | "calendars.connect"> } | { label: string; command: "nav.settingsSection"; args: Args<"nav.settingsSection">[0] };
  /** Not on a phone: it is about a keyboard. */
  wide?: true;
  /** Where it plays, in the theme `look`; none: the demo's scene of its id. */
  address?: (look: string) => string;
  /** When each of its steps begins, in ms: the tour counts for a scene that does not say where it is. */
  beats?: readonly number[];
  /** It stands still and is dressed in these themes, one with each step. */
  dresses?: readonly string[];
  /** A piece of the app that `app` hands in (`money`), in place of a frame. */
  piece?: true;
}

/** A piece of another feature, with what it is given beside the tour's `theme`. */
export interface Piece {
  component: Component<Record<string, unknown>>;
  props: Record<string, unknown>;
}

/** Another app's mark: filled, in the tabs' own colour, scaled from its own `size` to the icon's 24. */
const mark = (size: number, paths: string) => `<g fill="currentColor" stroke="none" transform="scale(${24 / size})">${paths}</g>`;

export const TOUR_SCENES: readonly TourScene[] = [
  {
    id: "plan",
    label: tc("tour", "Plan"),
    icon: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    steps: [t("Drag a task onto your day."), t("Move the whole afternoon."), t("Get it done.")],
    ms: 12_200,
  },
  {
    id: "goals",
    label: t("Goals"),
    icon: '<path d="m8 3 4 8 5-5 5 15H2L8 3z"/>',
    steps: [t("Log your progress."), t("Reach a milestone."), t("Finish the next step.")],
    ms: 10_100,
  },
  {
    id: "shortcuts",
    label: t("Shortcuts"),
    icon: '<path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3z"/>',
    steps: [t("Change the whole look."), t("Clear a day."), t("Take it back.")],
    ms: 9850,
    wide: true,
  },
  {
    id: "covers",
    label: t("Covers"),
    icon: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
    steps: [t("Find a photo."), t("Put it on the task."), t("Enjoy your week.")],
    ms: 8550,
  },
  {
    id: "weather",
    label: t("Weather"),
    icon: '<path d="M12 2v2M4.93 4.93l1.41 1.41M20 12h2M19.07 4.93l-1.41 1.41M15.95 12.65a4 4 0 0 0-5.93-4.13M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6Z"/>',
    steps: [t("See the rain coming."), t("Find the sunny day."), t("Move your walk there.")],
    ms: 7750,
  },
  {
    id: "tasks",
    label: t("Tasks"),
    icon: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m8 12 3 3 5-6"/>',
    steps: [t("Keep the details together."), t("Size the pictures."), t("Break it into subtasks.")],
    ms: 10_500,
  },
  {
    id: "google",
    label: "Google Calendar",
    icon: mark(18, '<path d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/><path d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.33-1.58-5.04-3.7H.96v2.33A9 9 0 0 0 9 18z"/><path d="M3.96 10.72A5.41 5.41 0 0 1 3.68 9c0-.6.1-1.18.28-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3-2.33z"/><path d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3 2.33C4.67 5.16 6.66 3.58 9 3.58z"/>'),
    steps: [t("Show your meetings."), t("Add the family's plans."), t("Hide what you don't need.")],
    ms: 8750,
    cta: { label: t("Connect Google Calendar"), command: "calendars.connect" },
  },
  {
    id: "ticktick",
    label: t("TickTick import"),
    icon: mark(24, '<path d="M12 0C5.383 0 0 5.383 0 12s5.383 12 12 12 12-5.383 12-12h-2.7c0 5.128-4.172 9.3-9.3 9.3-5.128 0-9.3-4.172-9.3-9.3 0-5.128 4.172-9.3 9.3-9.3V0Z"/><path d="M19.4 2.583l-7.505 9.371L8.388 9.08l-2.002 2.436 4.741 3.888a1.573 1.573 0 0 0 2.231-.233l8.504-10.617L19.4 2.583Z"/>'),
    steps: [t("Drop your TickTick file."), t("See what comes along."), t("Your week is here.")],
    ms: 9000,
    cta: { label: t("Import from TickTick"), command: "import.open" },
  },
  {
    id: "todoist",
    label: t("Todoist import"),
    icon: mark(32, '<path fill-rule="evenodd" d="M4 0h24c2.2 0 4 1.8 4 4v24c0 2.2-1.8 4-4 4H4c-2.2 0-4-1.8-4-4v-5.374l.057.033c1.365.794 4.592 2.674 5.382 3.12.478.27.936.263 1.397-.003l6.328-3.641.012-.007.035-.02 6.575-3.784c.277-.16.291-.652-.02-.829l-.217-.124c-.316-.18-.726-.413-.901-.516a1.02 1.02 0 0 0-.998.012c-.154.09-10.5 6.038-10.847 6.235a1.349 1.349 0 0 1-1.338 0L0 19.927v-2.693l.057.033c1.365.795 4.592 2.674 5.382 3.12.478.27.936.264 1.397-.002.276-.16 3.307-1.903 6.367-3.664l.024-.014 6.559-3.775c.277-.16.291-.651-.02-.828l-.217-.124c-.316-.18-.726-.414-.901-.517a1.02 1.02 0 0 0-.998.012c-.154.09-10.5 6.039-10.847 6.235a1.349 1.349 0 0 1-1.338 0L0 14.535v-2.693l.056.033a943.17 943.17 0 0 0 5.383 3.12c.478.27.936.264 1.397-.002l6.374-3.668.008-.005c3.2-1.84 6.426-3.698 6.568-3.78.277-.16.291-.65-.02-.828l-.217-.124c-.317-.18-.727-.414-.901-.516a1.02 1.02 0 0 0-.998.012c-.154.089-10.5 6.038-10.847 6.235a1.349 1.349 0 0 1-1.338 0L0 9.143V4c0-2.2 1.8-4 4-4Z"/>'),
    steps: [t("Drop your Todoist backup."), t("See what comes along."), t("Your week is here.")],
    ms: 9000,
    cta: { label: t("Import from Todoist"), command: "import.open" },
  },
];

/** Today alone, as chillplanner.com's first screen has it (`src/app/demo/day`): the same talk as a scene of the demo. */
const day = (look: string) => `/chill/day/#lang=${lang()}&theme=${look}`;

/**
 * The tour on Chill Planner (ADR 0111, ADR 0110): what its buyer has, and nothing that only the full version has. Short and calm:
 * four scenes.
 */
export const CHILL_SCENES: readonly TourScene[] = [
  {
    id: "today",
    label: t("Today"),
    icon: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    steps: [t("Say how your day feels."), t("Tick a habit and see it bloom."), t("Watch the day turn to evening.")],
    ms: 11_500,
    address: day,
    beats: [0, 2000, 5700],
  },
  {
    id: "themes",
    label: t("Theme"),
    icon: '<circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/><circle cx="6.5" cy="12.5" r=".5"/><path d="M12 2a10 10 0 1 0 0 20c.9 0 1.6-.7 1.6-1.7 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1a1.6 1.6 0 0 1 1.6-1.7h2c3.1 0 5.6-2.5 5.6-5.5C22 6 17.5 2 12 2z"/>',
    steps: [t("Every theme is a place of its own."), t("The whole planner wears it."), t("Change it whenever you like.")],
    ms: 9000,
    address: day,
    beats: [0, 3000, 6000],
    dresses: ["blossom", "lavender", "nordic"],
    cta: { label: t("Choose a theme"), command: "nav.settingsSection", args: { section: "appearance" } },
  },
  {
    id: "money",
    label: t("Money"),
    icon: '<path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
    steps: [t("Write down what you spend."), t("See where it went."), t("Know what is left.")],
    ms: 8000,
    beats: [0, 2700, 5400],
    piece: true,
  },
  TOUR_SCENES[0]!,
];
