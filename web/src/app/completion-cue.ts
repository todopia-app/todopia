import { celebrate } from "../lib/ui/celebrations.svelte";

type Sound = "bubble" | "glass" | "snowball" | "ghost" | "drop" | "sparkle" | "breeze" | "bowl" | "compass" | "spoon" | "oil" | "meteor" | "hum" | "stutter" | "koto";
interface SoundModule {
  playCompletion(sound: Sound, now: number): void;
  playPreview(sound: Sound): void;
}
interface FanfareModule {
  playDayClosed(sound: Sound): void;
}

/** A sound whose chunk arrives later than this after the completion is dropped: late is worse than silent. */
const LATE_MS = 150;

/**
 * What `UiPorts.completed` does: marks the ids celebrating and plays the completion sound, unless it is Off.
 * Loaded, it plays on the spot (inside the user's gesture); not yet, it plays once the chunk arrives if that is
 * quick, and a failed load stays silent. Never awaits, never throws.
 */
export function createCompletionCue(deps: {
  sound: () => Sound | "off";
  load: () => Promise<SoundModule>;
  loaded: () => SoundModule | undefined;
  now: () => number;
}): (ids: readonly string[]) => void {
  return (ids) => {
    celebrate(ids);
    const sound = deps.sound();
    if (sound === "off") return;
    const t0 = deps.now();
    const ready = deps.loaded();
    if (ready) {
      ready.playCompletion(sound, t0);
      return;
    }
    deps.load().then(
      (m) => {
        const now = deps.now();
        if (now - t0 <= LATE_MS) m.playCompletion(sound, now);
      },
      () => {},
    );
  };
}

/**
 * What `UiPorts.previewSound` does (the settings preview): loaded, it plays on the spot, inside the user's gesture
 * (Safari lets a context start only there); not yet, it plays once the chunk arrives if that is within the same
 * 150 ms as a completion, else it is dropped. Never awaits, never throws, leaves no rejection.
 */
export function createPreviewCue(deps: {
  load: () => Promise<SoundModule>;
  loaded: () => SoundModule | undefined;
  now: () => number;
}): (sound: Sound) => void {
  return (sound) => {
    const ready = deps.loaded();
    if (ready) {
      ready.playPreview(sound);
      return;
    }
    const t0 = deps.now();
    deps.load().then(
      (m) => {
        if (deps.now() - t0 <= LATE_MS) m.playPreview(sound);
      },
      () => {},
    );
  };
}

/** A day closing this long after this tab's last completion is not that completion's doing (another device, a sync): silent. */
const RECENT_MS = 1000;
/** Days closing together (a series' completion touches several) play one fanfare. */
const ONCE_MS = 600;

/**
 * What the app does when a day's ring closes on screen (`ui` `onDayClosed`, UX polish 2): the fanfare in the
 * completion sound's voice, only while celebrations are on and the sound is not Off, and only right after a
 * completion in this tab (`completedAt`). Loaded or quick to load, as a completion; never awaits, never throws.
 */
export function createDayClosedCue(deps: {
  sound: () => Sound | "off";
  celebrations: () => boolean;
  completedAt: () => number | undefined;
  load: () => Promise<FanfareModule>;
  loaded: () => FanfareModule | undefined;
  now: () => number;
}): () => void {
  let playedAt = -Infinity;
  return () => {
    const sound = deps.sound();
    const t0 = deps.now();
    const at = deps.completedAt();
    if (!deps.celebrations() || sound === "off" || at === undefined || t0 - at > RECENT_MS || t0 - playedAt < ONCE_MS) return;
    playedAt = t0;
    const ready = deps.loaded();
    if (ready) {
      ready.playDayClosed(sound);
      return;
    }
    deps.load().then(
      (m) => {
        if (deps.now() - t0 <= LATE_MS) m.playDayClosed(sound);
      },
      () => {},
    );
  };
}
