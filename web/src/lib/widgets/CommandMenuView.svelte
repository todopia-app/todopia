<script lang="ts" module>
  import type { CommandId } from "../commands";

  /**
   * One entry of a `CommandMenu`: a command with its arguments, a header naming the group under it, or a hairline
   * before another kind of action (it ends the header's group too).
   * - `icon` (raw `Icon` paths) stands for the action's own (`MENU_ICONS`); `reopens` is the icon of a closing command
   *   that now reopens. `dot` is a CSS colour drawn instead.
   * - `checked` makes the row a radio (`true` = current).
   * - `inline`: consecutive entries with the same one share a line, a group of that name; `short`, the few words under the
   *   icon, makes it a bar of tiles (the title stays the name and the tooltip, with the key).
   * - `label` stands for the title and `hint` (a `pill`) for the key: the account menu's plan row.
   * - `onchoose` runs in the command's place: a step of the surface itself before it (a form it opens).
   */
  export type MenuEntry =
    | {
        id: CommandId;
        args?: unknown;
        dot?: string;
        checked?: boolean;
        icon?: string;
        reopens?: boolean;
        inline?: string;
        short?: string;
        label?: string;
        hint?: string;
        pill?: boolean;
        onchoose?: () => void;
      }
    | { header: string }
    | { divider: true };
</script>

<script lang="ts">
  import { isApplePlatform, matchesShortcut, type Commands } from "../commands";
  import type { Snippet } from "svelte";
  import type { MenuItem } from "../ui";
  import Menu from "../ui/Menu.svelte";
  import { FLAG_OFF, MENU_ICONS, PRIORITY_TONES, ROTATE } from "./menu-icons";
  import { ariaShortcut, formatShortcut } from "./shortcut";

  // A `Menu` filled from command entries (spec M1c §2.6): the label is the command's title for these args, the icon the
  // action's, the hint the key that runs it with these args (`keyFor`: a key binding, or the plain shortcut of an entry
  // without args) for this platform, `danger` comes from the command, and an entry whose command is internal (ADR 0005)
  // or unavailable is dropped. A header or a hairline shows only with a row under it, a hairline only with one above it
  // too: a group whose every command is unavailable leaves nothing behind.
  // Choosing an item, by a press, `Enter` or its own key while the menu is open, runs the command; the `Menu` closes
  // itself afterwards. `top` is drawn above the rows.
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
    entries: readonly MenuEntry[];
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
    // Waiting for the row that will show them.
    let divided = false;
    let header: MenuItem | undefined;
    entries.forEach((e, i) => {
      if ("divider" in e) {
        divided = items.length > 0;
        header = undefined;
        return;
      }
      if ("header" in e) {
        header = { id: `header-${i}`, label: e.header, header: true };
        return;
      }
      const { danger, internal } = commands.meta(e.id);
      if (internal || !loose.available(e.id, e.args)) return;
      const id = `entry-${i}`;
      const key = commands.keyFor(e.id, e.args);
      const priority = e.id === "task.setPriority" ? (e.args as { priority: number }).priority : undefined;
      if (header) {
        items.push({ ...header, divided });
        divided = false;
        header = undefined;
      }
      items.push({
        id,
        label: e.label ?? loose.title(e.id, e.args),
        hint: e.hint ?? (key && formatShortcut(key, apple)),
        keys: key && ariaShortcut(key, apple),
        danger,
        dot: e.dot,
        checked: e.checked,
        icon: e.icon ?? (e.reopens ? ROTATE : priority === 0 ? FLAG_OFF : MENU_ICONS[e.id]),
        tone: PRIORITY_TONES[priority ?? 0],
        divided,
        inline: e.inline,
        short: e.short,
        shortcut: key,
        pill: e.pill,
      });
      divided = false;
      run[id] = e.onchoose ?? (() => loose.run(e.id, e.args));
    });
    return { items, run };
  });

  const keyed = (e: KeyboardEvent) => built.items.find((i) => i.shortcut && matchesShortcut(e, i.shortcut, apple))?.id;

  function onselect(id: string) {
    built.run[id]?.();
  }
</script>

<Menu items={built.items} {anchor} {at} {onselect} {onclose} {top} {keyed} />
