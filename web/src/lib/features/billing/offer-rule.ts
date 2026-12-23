import { timestampMs } from "@bufbuild/protobuf/wkt";
import { deviceZone, wallClock } from "../../core/time";
import type { Task, UserSettings } from "../../sync";

/**
 * Whether the account came back (owner 2026-12-23): at `nowMs` it is a later day than the day the account was created, on
 * the person's own clock (the settings' zone, the device's until it is known), and it has a task that is not in Trash.
 */
export function cameBack(row: UserSettings, tasks: Iterable<Task>, nowMs: number): boolean {
  if (!row.createdAt) return false;
  const zone = row.timezone || deviceZone();
  if (wallClock(nowMs, zone).day <= wallClock(timestampMs(row.createdAt), zone).day) return false;
  for (const t of tasks) if (!t.deletedAt) return true;
  return false;
}
