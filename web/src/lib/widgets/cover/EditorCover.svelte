<script lang="ts">
  import type { Placement } from "@floating-ui/dom";
  import { untrack } from "svelte";
  import type { Commands, EditorMode } from "../../commands";
  import { shownCover } from "../../model/cover";
  import type { List, Task } from "../../sync";
  import type { PhotosClient } from "../../sync/photos";
  import CoverControls from "./CoverControls.svelte";
  import CoverPicker from "./CoverPicker.svelte";

  // The task editor's cover parts (task cover spec §4, §5.1, A16, A17), mounted ONCE by `TaskEditor` inside
  // its root (right under it: the hidden mark finds the editor's strip and bar) as soon as this chunk has loaded, so the picker's state outlives a cover being set or removed:
  // the strip's controls over the strip (when there is one) and the picker. A `request` (the host's token)
  // opens the picker, or focuses its search when it is open, and is acknowledged through `oncover`. The
  // picker sits at the editor's top: beside it when compact, under the strip when full. Both belong to one
  // task (the editor is not remounted for another): a re-target closes the picker and remounts the
  // controls, so a Reposition under way is dropped, never written onto the next task (as the schedule panel).
  let {
    task,
    list,
    commands,
    session,
    mode,
    request,
    oncover,
    photos,
  }: {
    task: Task;
    /** The task's list: its cover shows when the task has none of its own. */
    list?: List;
    commands: Commands;
    session: string;
    mode: EditorMode;
    request?: number;
    oncover?: () => void;
    photos?: PhotosClient;
  } = $props();

  let open = $state(false);
  /** A hidden mark in the editor's root, which finds the editor's strip (the photo element) and bar (checkbox, schedule, flag). */
  let mark = $state<HTMLElement>();
  const part = (sel: string) => mark?.parentElement?.querySelector<HTMLElement>(`:scope > ${sel}`) ?? undefined;
  // The strip comes and goes with the cover (`TaskEditor` renders it before this component, in the same flush).
  const cover = $derived(shownCover(task, list));
  const strip = $derived(cover && mark ? part(".strip") : undefined);
  let picker = $state<{ focus(): void }>();
  let openFor = "";

  // Before the request effect: a request that re-targets (Set cover… on another task) opens it again.
  $effect.pre(() => {
    const id = task.id;
    untrack(() => {
      if (id !== openFor) open = false;
      openFor = id;
    });
  });

  $effect(() => {
    if (request === undefined) return;
    untrack(() => {
      oncover?.();
      if (open) picker?.focus();
      open = true;
    });
  });

  const placement = $derived<Placement>(mode === "full" ? "bottom-end" : "left-start");
</script>

<i bind:this={mark} hidden></i>
{#if cover && strip}
  {#key task.id}
    <CoverControls {task} {cover} {commands} {session} photo={strip} full={mode === "full"} />
  {/key}
{/if}
{#if open}
  <CoverPicker bind:this={picker} target={{ kind: "task", task }} {commands} {photos} anchor={strip ?? part(".bar") ?? null} open {placement} onclose={() => (open = false)} />
{/if}
