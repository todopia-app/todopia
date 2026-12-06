import type { AnyCommand, Command, CommandId } from "./types";

export interface Registry {
  get<K extends CommandId>(id: K): Command<K> | undefined;
  /** In registration order. */
  all(): readonly AnyCommand[];
}

const MODIFIERS = ["shift", "alt", "mod"] as const;

/** A printable ASCII character that is not a letter or a digit (`?`, `/`, `,`…). */
export function isSymbolKey(key: string): boolean {
  return key.length === 1 && /[!-~]/.test(key) && !/[A-Za-z0-9]/.test(key);
}

function malformed(s: string): never {
  throw new Error(`commands: malformed shortcut "${s}"`);
}

function normalizeSingle(s: string, whole: string): string {
  const parts = s.split("+");
  const key = parts.pop() ?? "";
  if (key === "") malformed(whole);
  const mods = new Set<string>();
  for (const p of parts) {
    if (!(MODIFIERS as readonly string[]).includes(p) || mods.has(p)) malformed(whole);
    mods.add(p);
  }
  // A symbol key matches the character it produces, whatever Shift does (spec §3.1).
  if (isSymbolKey(key) && mods.has("shift")) {
    throw new Error(`commands: shortcut "${whole}" uses shift with a symbol key`);
  }
  const prefix = MODIFIERS.filter((m) => mods.has(m))
    .map((m) => `${m}+`)
    .join("");
  return prefix + (key.length === 1 ? key.toLowerCase() : key);
}

/**
 * Canonical form of a shortcut (spec §2.5, M4a §3): modifiers in the order `shift+alt+mod+`, a
 * single-character key lower-cased, a named key as is. A sequence is two unmodified keys
 * separated by one space (`"g i"`). Throws on a malformed shortcut, on `shift+` with a symbol key
 * (`shift+?` could never match) and on a modifier inside a sequence.
 */
export function normalizeShortcut(s: string): string {
  if (!s.includes(" ")) return normalizeSingle(s, s);
  const keys = s.split(" ");
  if (keys.length !== 2) malformed(s);
  return keys
    .map((k) => {
      // `"+"` alone is not a key of the grammar, so any `+` means a modifier (or a malformed key).
      if (k === "" || k.includes("+")) malformed(s);
      return normalizeSingle(k, s);
    })
    .join(" ");
}

/**
 * Collects the commands; throws on a duplicate id, a duplicate (canonical) shortcut — plain
 * shortcuts and key bindings (ADR 0015) checked together; only key bindings of different commands may
 * share a key (ADR 0039), a plain shortcut and a command's own repeated binding never —, a key binding
 * that is a sequence, or a sequence whose first key is also a single-key shortcut or binding (`g` and
 * `g i`: ambiguous).
 */
export function createRegistry(cmds: readonly AnyCommand[]): Registry {
  const byId = new Map<CommandId, AnyCommand>();
  // A combo's owners in registration order: one plain shortcut, or the commands that bind the key.
  const byShortcut = new Map<string, { plain: boolean; ids: CommandId[] }>();
  const claim = (s: string, id: CommandId, plain: boolean) => {
    const owners = byShortcut.get(s);
    if (owners === undefined) {
      byShortcut.set(s, { plain, ids: [id] });
      return;
    }
    if (plain || owners.plain || owners.ids.includes(id)) {
      throw new Error(`commands: duplicate shortcut "${s}" (${owners.ids[0]}, ${id})`);
    }
    owners.ids.push(id);
  };
  for (const c of cmds) {
    if (byId.has(c.id)) throw new Error(`commands: duplicate command id "${c.id}"`);
    byId.set(c.id, c);
    if (c.shortcut !== undefined) claim(normalizeShortcut(c.shortcut), c.id, true);
    for (const k of c.keys ?? []) {
      const s = normalizeShortcut(k.shortcut);
      if (s.includes(" ")) throw new Error(`commands: key binding "${k.shortcut}" of ${c.id} is a sequence`);
      claim(s, c.id, false);
    }
  }
  for (const [s, { ids }] of byShortcut) {
    const first = s.split(" ")[0]!;
    if (first === s) continue;
    const single = byShortcut.get(first);
    if (single !== undefined) {
      throw new Error(`commands: sequence "${s}" (${ids[0]}) starts with the shortcut "${first}" (${single.ids[0]})`);
    }
  }
  const all = [...cmds];
  return {
    get: <K extends CommandId>(id: K) => byId.get(id) as Command<K> | undefined,
    all: () => all,
  };
}
