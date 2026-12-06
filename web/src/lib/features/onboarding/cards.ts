import type { CommandId } from "../../commands";

// The welcome tour's cards (onboarding spec §4, owner 2026-11-30): one main feature per card, in this order. A new
// feature is one more entry here and its clip recorded by `scripts/landing-media.mjs`; the modal does not change.
// Texts are short, plain, second person; `{key}` in a text shows `key`'s shortcut as a key chip.

/** A looping clip (`/landing/<name>-{light,dark}.mp4` with its last frame as the poster) or a still picture. */
export type TourMedia = { kind: "loop"; name: string } | { kind: "still"; name: string };

/** A card's button: a command run through the registry, or a link (`href: null` shows "Coming soon" instead). */
export type TourCta =
  | { kind: "command"; label: string; command: "import.open" | "calendars.connect"; pro?: boolean }
  | { kind: "link"; label: string; href: string | null };

export interface TourCard {
  id: string;
  /** The line in the list (short). */
  label: string;
  /** The card's heading. */
  title: string;
  text: string;
  media: TourMedia;
  /** A Pro feature (the pricing's list); a label until billing exists. */
  pro?: boolean;
  /** The command whose shortcut a `{key}` in the text shows. */
  key?: CommandId;
  ctas?: readonly TourCta[];
}

/** "Included in your 14-day Pro trial" under the list: off until billing and the trial exist (spec §3). */
export const SHOW_TRIAL_LINE = false;

export const TOUR_CARDS: readonly TourCard[] = [
  {
    id: "drag",
    label: "Plan by dragging",
    title: "Plan by dragging",
    text: "Drag across the calendar to make a task of any length. Drag it to move, pull its edge to change the time.",
    media: { kind: "loop", name: "step-drag" },
  },
  {
    id: "lists",
    label: "Inbox and lists",
    title: "Inbox and lists",
    text: "Everything without a time waits in the Inbox and your lists. Drop a task on the calendar when you know when.",
    media: { kind: "loop", name: "step-lists" },
  },
  {
    id: "done",
    label: "Check it off",
    title: "Check it off, feel it",
    text: "Tick a task and the day's ring fills. Every theme has its own little moment.",
    media: { kind: "loop", name: "step-done" },
  },
  {
    id: "undo",
    label: "Undo anything",
    title: "Undo anything",
    text: "Moved the wrong task? Press {key}. Every change steps back, so nothing here is scary to try.",
    media: { kind: "loop", name: "feature-undo" },
    key: "app.undo",
  },
  {
    id: "palette",
    label: "⌘K does it all",
    title: "One key for everything",
    text: "Press {key} and type: every action, every setting and every task is there. Your hands never leave the keyboard.",
    media: { kind: "loop", name: "feature-palette" },
    key: "app.palette",
  },
  {
    id: "details",
    label: "Subtasks and notes",
    title: "Subtasks, notes, files",
    text: "Open a task to break it into subtasks, write a description, attach pictures, voice notes and files.",
    media: { kind: "loop", name: "feature-subtasks" },
  },
  {
    id: "reminders",
    label: "Reminders",
    title: "Reminders",
    text: "Get a nudge before a task starts, on every device you use. Free: 1 per task, Pro: up to 5.",
    media: { kind: "loop", name: "tour-reminders" },
  },
  {
    id: "covers",
    label: "Covers",
    title: "A photo on a task",
    text: "Give a task or a whole list a cover photo, so your week looks like your life.",
    media: { kind: "loop", name: "tour-covers" },
    pro: true,
  },
  {
    id: "themes",
    label: "Themes",
    title: "Make it yours",
    text: "Fifteen themes, each with its own colours, font, pointer and sound.",
    media: { kind: "loop", name: "tour-themes" },
    pro: true,
  },
  {
    id: "import",
    label: "Bring your tasks",
    title: "Bring your tasks",
    text: "Planning somewhere else? Import your TickTick backup in seconds, and see your Google Calendar beside your tasks.",
    media: { kind: "loop", name: "tour-import" },
    ctas: [
      { kind: "command", label: "Import from TickTick", command: "import.open" },
      { kind: "command", label: "Connect Google Calendar", command: "calendars.connect", pro: true },
    ],
  },
  {
    id: "weather",
    label: "Weather",
    title: "Weather on your calendar",
    text: "See the forecast on each day and hour, so you plan the walk for the sunny afternoon.",
    media: { kind: "loop", name: "tour-weather" },
    pro: true,
  },
  {
    id: "android",
    label: "Android app",
    title: "On your phone too",
    text: "todopia for Android: your calendar, widgets on the home screen, a task added from the lock screen.",
    media: { kind: "still", name: "tour-android" },
    ctas: [{ kind: "link", label: "Download", href: null }],
  },
];

/** The files of a card's media in the scheme on screen, served from `public/landing/`. */
export function mediaSrc(m: TourMedia, dark: boolean): { video?: string; poster: string } {
  const base = `/landing/${m.name}-${dark ? "dark" : "light"}`;
  return m.kind === "loop" ? { video: `${base}.mp4`, poster: `${base}.webp` } : { poster: `${base}.webp` };
}
