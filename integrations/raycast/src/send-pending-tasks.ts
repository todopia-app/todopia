import { environment, LaunchType, showHUD } from "@raycast/api";
import { deps } from "./lib/raycast";
import { send } from "./lib/send";
import { pendingWords } from "./lib/words";

/**
 * Sends the captures saved while todopia was out of reach. Every 10 minutes in the background (silent, never opening a
 * sign-in: a capture todopia refuses stays queued for a run the person starts), or by hand.
 */
export default async function SendPendingTasks() {
  const byHand = environment.launchType === LaunchType.UserInitiated;
  const report = await send(deps(byHand));
  if (byHand) await showHUD(pendingWords(report) ?? "Nothing waiting — every task is in todopia");
}
