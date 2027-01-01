<script lang="ts">
  import { onMount } from "svelte";
  import type { Commands } from "../../commands";
  import { t } from "../../core/i18n";
  import { plainTitle } from "../../core/title-links";
  import { listDisplayName } from "../../model/list-name";
  import type { AddTarget } from "../../model/sidebar";
  import { inboxId } from "../../model/tasks";
  import type { SyncEngine } from "../../sync";
  import { TextInput } from "../../ui";
  import { taskIndent, taskInset } from "../../widgets";

  // The inline new-task field of a group (M4b spec §8.3, A24, A25), in place of its "+ Add task"
  // row. `Enter` runs `task.create {title, group}`: when it ran, the field clears and stays (the new
  // row appears above it); when unavailable (a blank title, a list gone meanwhile) the text stays.
  // `Esc` closes. Blur creates when there is text, then closes; an empty blur closes. A blur caused
  // by a pointer press waits until the press is over (pointer up, then the click it makes): the new
  // row would otherwise push the rows below down under the pointer, and a click on another group's
  // "+ Add task" would miss it. The placeholder names where the task goes. `data-app-undo`: `⌘Z` in the empty field undoes the last command.
  // `backlog` (the sidebar's backlog mode, M5a A16, A32): it creates backlog tasks and says so.
  // `parentId` instead of `group` (add-subtask spec 2026-11-20): the field after a task's subtasks creates
  // subtasks of it (`task.create {title, parentId}`).
  let {
    engine,
    group,
    parentId,
    top,
    depth,
    backlog = false,
    commands,
    onclose,
  }: ({ group: AddTarget; parentId?: undefined } | { group?: undefined; parentId: string }) & {
    engine: SyncEngine;
    /** UX polish 4, a list row's "+": the field at the top of the list creates there (`task.create {top}`). */
    top?: true;
    depth: number;
    backlog?: boolean;
    commands: Commands;
    onclose: () => void;
  } = $props();

  let value = $state("");
  let closed = false;
  // A pointer is down anywhere on the page.
  let pressed = false;
  onMount(() => {
    const down = () => (pressed = true);
    const up = () => (pressed = false);
    addEventListener("pointerdown", down, true);
    addEventListener("pointerup", up, true);
    addEventListener("pointercancel", up, true);
    return () => {
      removeEventListener("pointerdown", down, true);
      removeEventListener("pointerup", up, true);
      removeEventListener("pointercancel", up, true);
    };
  });

  // Whole sentences per priority: a Russian adjective agrees with its noun («с высоким приоритетом»).
  const PRIORITY = { 3: t("Add a High priority task"), 2: t("Add a Medium priority task"), 1: t("Add a Low priority task") } as Record<number, string>;
  const BACKLOG_PRIORITY = {
    3: t("Add a backlog task with High priority"),
    2: t("Add a backlog task with Medium priority"),
    1: t("Add a backlog task with Low priority"),
  } as Record<number, string>;
  /** A list's name as the sidebar shows it (the Inbox in the UI language); undefined for none. */
  const listName = (id: string | undefined) => {
    const l = id === undefined ? undefined : engine.lists.get(id);
    return l === undefined ? undefined : listDisplayName(l, inboxId(engine));
  };
  const placeholder = $derived.by(() => {
    if (parentId !== undefined) {
      const title = plainTitle(engine.tasks.get(parentId)?.title ?? "").trim() || t("Untitled task");
      return backlog ? t("Add a backlog subtask to {title}", { title }) : t("Add a subtask to {title}", { title });
    }
    if (group === undefined) return "";
    if (backlog) {
      if (group.by === "priority") return group.priority === 0 ? t("Add a backlog task without priority") : BACKLOG_PRIORITY[group.priority];
      if (group.by === "tag")
        return group.tagId === null ? t("Add a backlog task without tags") : t("Add a backlog task tagged #{tag}", { tag: engine.tags.get(group.tagId)?.name ?? "" });
      return t("Add a backlog task to {list}", { list: listName(group.listId) ?? "" });
    }
    if (group.by === "priority") return group.priority === 0 ? t("Add a task without priority") : PRIORITY[group.priority];
    if (group.by === "tag" && group.tagId !== null) return t("Add a task tagged #{tag}", { tag: engine.tags.get(group.tagId)?.name ?? "" });
    return t("Add a task to {list}", { list: listName(group.by === "list" ? group.listId : inboxId(engine)) ?? t("Inbox") });
  });

  function focusInput(node: HTMLElement) {
    node.querySelector("input")?.focus();
  }

  const create = () => {
    const where = parentId !== undefined ? { parentId } : top ? { group, top } : { group };
    const r = commands.run("task.create", backlog ? { title: value, ...where, backlog: true } : { title: value, ...where });
    if (r === "ran") return true;
    if (r === "unavailable" || r === "paywall") return false;
    // A Tag group's create waits for UUIDv5's lazy chunk (an effect, then it runs again): accepted now, the field clears,
    // and the text comes back only if the load failed and nothing was written.
    const text = value;
    void r.then((o) => {
      if (!o.ok && value === "") value = text;
    });
    return true;
  };

  function close() {
    if (closed) return;
    closed = true;
    onclose();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (create()) value = "";
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }

  function commit() {
    if (closed) return;
    if (value.trim() !== "") create();
    close();
  }

  function onblur() {
    if (closed) return;
    if (!pressed) return commit();
    // After the press: its `click` is dispatched right after `pointerup`, before this timeout.
    const done = () => {
      removeEventListener("pointerup", done, true);
      removeEventListener("pointercancel", done, true);
      setTimeout(commit);
    };
    addEventListener("pointerup", done, true);
    addEventListener("pointercancel", done, true);
  }
</script>

<div class="draft" style:--indent={taskIndent(depth)} style:--inset={taskInset(depth)} use:focusInput>
  <TextInput
    bind:value
    {placeholder}
    attrs={{ "aria-label": t("New task"), "data-app-undo": "", "data-task-title": "", autocomplete: "off", onkeydown, onblur }}
  />
</div>

<style>
  /* The task rows' height and pill: the field's fill spans what a task row's highlight does (from `--inset`, a little
     before the checkbox, to the row's end), its text starts at the checkbox, where "Add task"'s plus is. */
  .draft {
    display: flex;
    align-items: center;
    box-sizing: border-box;
    height: 100%;
    padding-left: var(--inset);
  }
  .draft :global(input) {
    padding-left: calc(var(--indent) - var(--inset));
    border-radius: var(--radius-control);
  }
</style>
