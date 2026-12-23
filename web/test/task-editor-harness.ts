import { expect, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../src/lib/ui/tokens.css";
import { ListKind, TimeFormat, type Goal, type Tag, type TaskCover, type Task, type TaskTag, type UserSettings } from "../src/lib/core/pb/todopia/sync/v1/entities_pb";
import { uuidv7 } from "../src/lib/core/id";
import { commandDefs, createCommands, createRegistry, isApplePlatform, type CommandContext, type EditorMode } from "../src/lib/commands";
import type { DragItem } from "../src/lib/model/drop";
import type { DropZones } from "../src/lib/widgets/drag";
import type * as EditorModule from "../src/lib/widgets/editor";
import type * as CoverPickerModule from "../src/lib/widgets/cover-picker";
import type { AttachmentsPort } from "../src/lib/widgets/editor/attachments/port";
import TaskEditor from "../src/lib/widgets/TaskEditor.svelte";
import { fakeContext, fakeEngine, fakeView } from "./commands-fixtures";
import { list, settings as settingsRow, task } from "./sync-fixtures";

// Shared harness for the task editor browser tests (`src/lib/widgets/TaskEditor*.browser.test.ts`,
// split so Vitest runs them in parallel).

export const mod = isApplePlatform() ? "Meta" : "Control";
export const loadEditor = () => import("../src/lib/widgets/editor");
export const loadCoverPicker = () => import("../src/lib/widgets/cover-picker");

export async function setup(
  o: {
    tasks?: Task[];
    tags?: Tag[];
    taskTags?: TaskTag[];
    /** The workspace's goals (goals spec §6.7), trashed ones included. */
    goals?: Goal[];
    id?: string;
    mode?: EditorMode;
    settings?: UserSettings[];
    loadEditor?: () => Promise<typeof EditorModule>;
    loadCoverPicker?: () => Promise<typeof CoverPickerModule>;
    coverRequest?: number;
    occurrence?: string;
    zones?: DropZones<DragItem>;
    attachments?: AttachmentsPort;
    takeFocus?: boolean | "title";
    /** A cover on the Inbox list `l1`, in place before the editor mounts (list covers). */
    listCover?: TaskCover;
    /** The account's access (billing spec §5.4); default: no row, can edit. */
    access?: CommandContext["access"];
    /** The selected subtasks (the selection's `editor` items) and the port that drops them. */
    picked?: ReadonlySet<string>;
    onunpick?: () => void;
  } = {},
) {
  const engine = fakeEngine({
    reactive: true,
    lists: [list("l1", { kind: ListKind.INBOX, name: "Inbox", sortKey: "a", ...(o.listCover ? { cover: o.listCover } : {}) }), list("l2", { name: "Work", sortKey: "b", color: "green" })],
    tasks: o.tasks ?? [task("t1", { title: "Buy a gift", listId: "l1" })],
    tags: o.tags,
    taskTags: o.taskTags,
    goals: o.goals,
    settings: o.settings ?? [settingsRow("s1", "u1", { weekStart: 1, timeFormat: TimeFormat.H24 })],
  });
  const ctx = fakeContext(engine, { inboxId: () => "l1", view: fakeView({ reactive: true }), ...(o.access ? { access: o.access } : {}) });
  const commands = createCommands(ctx, createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const onnavigate = vi.fn();
  const oncover = vi.fn();
  const ondragout = vi.fn();
  const id = o.id ?? "t1";
  const mode = o.mode ?? "compact";
  // The app's port knows the editor is open (task.expandEditor / task.closeEditor are available).
  ctx.ui.openEditor({ id, mode });
  const session = uuidv7();
  const screen = await render(TaskEditor, {
    props: {
      engine,
      commands,
      notifications: ctx.notifications,
      id,
      mode,
      session,
      userId: "u1",
      occurrence: o.occurrence,
      loadEditor: o.loadEditor ?? loadEditor,
      loadCoverPicker: o.loadCoverPicker ?? loadCoverPicker,
      coverRequest: o.coverRequest,
      oncover,
      onnavigate,
      zones: o.zones,
      ondragout,
      attachments: o.attachments,
      takeFocus: o.takeFocus,
      isCollapsed: ctx.view.isCollapsed,
      picked: o.picked,
      onunpick: o.onunpick,
    },
  });
  return { engine, ctx, commands, run, onnavigate, oncover, ondragout, screen, session };
}

export type Setup = Awaited<ReturnType<typeof setup>>;

export const calls = (s: Setup, id: string) => s.run.mock.calls.filter((c) => c[0] === id);
export const saves = (s: Setup) => calls(s, "task.setDescription");

/** The description's TipTap field, once the chunk has loaded. */
export async function description(s: Setup): Promise<HTMLElement> {
  await expect.poll(() => s.screen.container.querySelector('[contenteditable="true"]')).not.toBeNull();
  return s.screen.container.querySelector<HTMLElement>('[contenteditable="true"]')!;
}

/** Puts the caret at the end of the description and types `text`. */
export async function typeInDescription(s: Setup, text: string) {
  const el = await description(s);
  await userEvent.click(el);
  await expect.poll(() => el.contains(document.activeElement)).toBe(true);
  const last = el.lastElementChild ?? el;
  const range = document.createRange();
  range.selectNodeContents(last);
  range.collapse(false);
  document.getSelection()!.removeAllRanges();
  document.getSelection()!.addRange(range);
  await userEvent.keyboard(text);
}

/** The subtask section's heading text, whitespace collapsed. */
export const heading = (section: Element) => section.querySelector("h3")?.textContent?.replace(/\s+/g, " ").trim();

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
