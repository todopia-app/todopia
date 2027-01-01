import { t } from "../../core/i18n";
import type { CommandId, Commands } from "../../commands";
import { formatShortcut } from "../../widgets";

// The cheat sheet's groups (spec M4a §6), by command id prefix. Built from the registry at each
// open: no second table of shortcuts.

export const GROUPS = ["General", "Navigation", "Calendar", "Tasks"] as const;
export type Group = (typeof GROUPS)[number];

const GROUP_LABELS: Record<Group, string> = { General: t("General"), Navigation: t("Navigation"), Calendar: t("Calendar"), Tasks: t("Tasks") };

/** A group's name in the UI language (its key is the English one). */
export const sheetGroupLabel = (g: Group): string => GROUP_LABELS[g];

/** `nav.*` Navigation, `calendar.*` Calendar, `task.*` / `list.*` / `tag.*` Tasks, anything else General. */
export function groupOf(id: string): Group {
  const prefix = id.slice(0, id.indexOf("."));
  if (prefix === "nav") return "Navigation";
  if (prefix === "calendar") return "Calendar";
  if (prefix === "task" || prefix === "list" || prefix === "tag") return "Tasks";
  return "General";
}

export type SheetSource = Pick<Commands, "ids" | "meta" | "title" | "available" | "bindings">;

export interface SheetRow {
  id: CommandId;
  title: string;
  /** Formatted, one per key ("Delete task": `⌫`, `⌦`). */
  keys: string[];
}

/**
 * Every registered command with a key, available or not (internal ones never show), grouped in
 * `GROUPS` order with registry order inside; empty groups are dropped. A command's rows: its plain
 * shortcut titled by the command (none when that title needs arguments), then one row per key
 * binding (ADR 0015), titled by the command for the binding's arguments when they resolve and are
 * available now, else by the binding's own title; rows with the same title merge into one with all
 * their keys.
 */
export function shortcutGroups(commands: SheetSource, apple: boolean): Array<{ name: Group; rows: SheetRow[] }> {
  const by = new Map<Group, SheetRow[]>(GROUPS.map((g) => [g, []]));
  for (const id of commands.ids()) {
    if (commands.meta(id).internal) continue;
    const rows: SheetRow[] = [];
    const add = (shortcut: string, title: string) => {
      const keys = formatShortcut(shortcut, apple);
      const same = rows.find((r) => r.title === title);
      if (same) same.keys.push(keys);
      else rows.push({ id, title, keys: [keys] });
    };
    const loose = commands as unknown as { title(id: CommandId, a?: unknown): string; available(id: CommandId, a?: unknown): boolean };
    const plain = commands.meta(id).shortcut;
    if (plain !== undefined) {
      try {
        add(plain, loose.title(id));
      } catch {
        // a title that needs arguments: no row
      }
    }
    for (const k of commands.bindings(id)) {
      let title = k.title;
      try {
        const a = k.args();
        if (a !== undefined && loose.available(id, a)) title = loose.title(id, a);
      } catch {
        // keep the binding's own title
      }
      add(k.shortcut, title);
    }
    by.get(groupOf(id))!.push(...rows);
  }
  return GROUPS.flatMap((name) => {
    const rows = by.get(name)!;
    return rows.length > 0 ? [{ name, rows }] : [];
  });
}
