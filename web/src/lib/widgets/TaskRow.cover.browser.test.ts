import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import "../ui/tokens.css";
import { ListKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { commandDefs, createCommands, createRegistry } from "../commands";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { cover, covered, list, task } from "../../../test/sync-fixtures";
import TaskRow from "./TaskRow.svelte";

// A task's row never shows its cover (list covers spec §4.6, owner 2026-12-22): a list is for scanning, the photo is the
// calendar's and the editor's.

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

async function row(t: ReturnType<typeof task>) {
  const engine = fakeEngine({ reactive: true, lists: [list("l1", { kind: ListKind.INBOX, name: "Inbox", cover: cover() })], tasks: [t] });
  const commands = createCommands(fakeContext(engine), createRegistry(commandDefs));
  const screen = await render(TaskRow, { props: { task: t, commands, depth: 2, onopen: () => {} } });
  cleanup = () => void screen.unmount();
  return screen.container.querySelector<HTMLElement>(".row")!;
}

describe("a covered task's row", () => {
  it("is a plain row, with its own cover or its list's: no photo, no halo", async () => {
    for (const t of [covered("t1", { title: "Own", listId: "l1" }), task("t2", { title: "Inherits", listId: "l1" })]) {
      const el = await row(t);
      expect(el.style.cssText).not.toContain("--cover");
      expect(getComputedStyle(el, "::before").content).toBe("none");
      expect(getComputedStyle(el.querySelector(".title")!).textShadow).toBe("none");
      cleanup?.();
    }
  });
});
