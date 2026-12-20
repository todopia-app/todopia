<script lang="ts">
  import { isApplePlatform, type CommandId, type Commands } from "../commands";
  import type { Snippet } from "svelte";
  import { Menu, type MenuItem } from "../ui";
  import { ariaShortcut, formatShortcut } from "./shortcut";

  // A `Menu` filled from command entries (spec M1c §2.6): the label is the command's title for
  // these args, the hint the key that runs it with these args (`keyFor`: a key binding, or the plain
  // shortcut of an entry without args) for this platform, `danger` comes from the command, and an
  // entry whose command is internal (ADR 0005) or unavailable is dropped (a header left without
  // entries goes too).
  // Choosing an item runs the command; the `Menu` closes itself afterwards.
  // `dot` is a CSS colour drawn before the label; `checked` makes the row a radio (`true` = current).
  // `icon` (raw `Icon` paths) and `divided` pass through to the row; `top` is drawn above the rows. `label` stands for
  // the title and `hint` (a `pill`) for the key: the account menu's plan row. `onchoose` runs in the command's place: a
  // step of the surface itself before it (a form it opens).
  type Entry =
    | { id: CommandId; args?: unknown; dot?: string; checked?: boolean; icon?: string; divided?: boolean; label?: string; hint?: string; pill?: boolean; onchoose?: () => void }
    | { header: string };

  let {
    commands,
    entries,
    anchor,
    at,
    onclose,
    top,
  }: {
    top?: Snippet;
    commands: Commands;
    entries: Entry[];
    anchor?: HTMLElement;
    at?: { x: number; y: number };
    onclose: () => void;
  } = $props();

  // The per-id argument types cannot be checked for a runtime entry; the registry's `when`
  // validates the args it needs.
  type Loose = {
    available(id: CommandId, args?: unknown): boolean;
    title(id: CommandId, args?: unknown): string;
    run(id: CommandId, args?: unknown): unknown;
  };
  const loose = $derived(commands as unknown as Loose);
  const apple = isApplePlatform();

  const built = $derived.by(() => {
    const items: MenuItem[] = [];
    const run: Record<string, () => void> = {};
    entries.forEach((e, i) => {
      if ("header" in e) {
        items.push({ id: `header-${i}`, label: e.header, header: true });
        return;
      }
      const { danger, internal } = commands.meta(e.id);
      if (internal || !loose.available(e.id, e.args)) return;
      const id = `entry-${i}`;
      const key = commands.keyFor(e.id, e.args);
      items.push({
        id,
        label: e.label ?? loose.title(e.id, e.args),
        hint: e.hint ?? (key === undefined ? undefined : formatShortcut(key, apple)),
        keys: key === undefined ? undefined : ariaShortcut(key, apple),
        danger,
        dot: e.dot,
        checked: e.checked,
        icon: e.icon,
        divided: e.divided,
        pill: e.pill,
      });
      run[id] = e.onchoose ?? (() => loose.run(e.id, e.args));
    });
    // Drop a header with nothing under it (before the next header or the end).
    const kept = items.filter((item, i) => !item.header || (i + 1 < items.length && !items[i + 1]!.header));
    return { items: kept, run };
  });

  function onselect(id: string) {
    built.run[id]?.();
  }
</script>

<Menu items={built.items} {anchor} {at} {onselect} {onclose} {top} />
