import { closeMainWindow, LaunchProps, PopToRootType, showHUD } from "@raycast/api";
import { randomUUID } from "node:crypto";
import { newCapture } from "./lib/capture";
import { deps, queue, signedIn } from "./lib/raycast";
import { send } from "./lib/send";
import { quickAddWords } from "./lib/words";

/** How long Quick Add waits for another run's lease before leaving its capture to it. */
const WAIT_MS = 5_000;

export default async function QuickAddTask(props: LaunchProps<{ arguments: Arguments.QuickAddTask }>) {
  const c = newCapture(props.arguments.title, props.arguments.notes, Date.now(), randomUUID());
  if (!c) {
    await showHUD("Type a task first");
    return;
  }
  // Kept before anything else: from here on the capture survives a failed send, a closed Raycast, a restart.
  await queue.put(c);
  // Raycast closes at once; the first time it stays open for the sign-in, which shows in it.
  if (await signedIn()) await closeMainWindow({ clearRootSearch: true, popToRootType: PopToRootType.Immediate });
  const d = deps(true);
  let report = await send(d);
  for (const until = Date.now() + WAIT_MS; report.stop === "busy" && Date.now() < until;) {
    await new Promise((r) => setTimeout(r, 250));
    report = await send(d);
  }
  await showHUD(quickAddWords(c.id, report));
}
