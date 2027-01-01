import { isLangCode, languageOfTag, type LangCode } from "./languages";

// Which language the UI runs in (localization spec §5, ADR 0098) and the device's record of it. Pure: the storage is
// passed in; every read and write never throws (blocked or full storage reads as nothing and drops the write).

/**
 * The device mirror of `user_settings.language`: the chosen language's code, absent for Auto (so Auto follows a browser
 * whose language changes). Read at start before anything else; kept on sign-out, as `tp.theme` is.
 */
export const LANG_MIRROR_KEY = "tp.lang";

/** A language choice as it is stored: a code, or `""` for Auto (this device's language). */
export type LangChoice = LangCode | "";

/** The choice `v` names; anything unknown (a newer client's language) reads as Auto. */
export const languageChoice = (v: unknown): LangChoice => (isLangCode(v) ? v : "");

/** The UI language of a choice: the chosen one, else the first of the browser's languages that is ours, else English. */
export function resolveLanguage(choice: LangChoice, browser: readonly string[]): LangCode {
  if (choice !== "") return choice;
  for (const tag of browser) {
    const code = languageOfTag(tag);
    if (code !== undefined) return code;
  }
  return "en";
}

/** The mirrored choice; garbage, a throw or nothing reads as Auto. */
export function readMirror(storage: Pick<Storage, "getItem"> | undefined): LangChoice {
  try {
    return languageChoice(storage?.getItem(LANG_MIRROR_KEY));
  } catch {
    return "";
  }
}

export function writeMirror(storage: Pick<Storage, "setItem" | "removeItem"> | undefined, choice: LangChoice): void {
  try {
    if (choice === "") storage?.removeItem(LANG_MIRROR_KEY);
    else storage?.setItem(LANG_MIRROR_KEY, choice);
  } catch {
    // Blocked or full storage: the next start follows the browser until the settings row is read.
  }
}
