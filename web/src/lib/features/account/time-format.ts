import { TimeFormat, type UserSettings } from "../../core/pb/todopia/sync/v1/entities_pb";
import type { TimeFormatChoice } from "../../model/settings";

// The settings row's time format as the Calendar section's choice. Its own module: only the lazy
// settings chunk reads it, so it stays out of the shell (task cover R9 size lever).

export function timeFormatChoice(s: UserSettings | undefined): TimeFormatChoice {
  return s?.timeFormat === TimeFormat.H24 ? "24h" : s?.timeFormat === TimeFormat.H12 ? "12h" : "locale";
}
