/** Named keys shown short on every platform (M4c A25): the arrows as glyphs, `Escape` as `Esc`. Three more glyphs on Apple platforms. */
const ARROWS: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Escape: "Esc" };
const APPLE_KEYS: Record<string, string> = { Enter: "↵", Backspace: "⌫", Delete: "⌦" };

/**
 * A registry shortcut as `aria-keyshortcuts` names it: `Meta+K` / `Control+K`, `Shift+Meta+Z`,
 * `Alt+ArrowUp`, `X`, `Backspace`, `Space` (a single character upper-cased; the modifiers in the
 * shortcut's order, `mod` the platform's). `undefined` for a sequence (`g i`), which the attribute
 * cannot express (its spaces separate alternatives).
 */
export function ariaShortcut(shortcut: string, apple: boolean): string | undefined {
  if (shortcut.includes(" ")) return undefined;
  const parts = shortcut.split("+");
  const raw = parts.pop() ?? "";
  const name: Record<string, string> = { mod: apple ? "Meta" : "Control", alt: "Alt", shift: "Shift" };
  return [...parts.map((m) => name[m] ?? m), raw.length === 1 ? raw.toUpperCase() : raw].join("+");
}

/**
 * A registry shortcut (`[shift+][alt+][mod+]key`) as shown in a menu: `⇧⌘Z` on Apple platforms,
 * `Ctrl+Shift+Z` elsewhere. A single-character key is upper-cased (a symbol is its own upper
 * case: `?`); the arrows, `Enter`, `Backspace`, `Delete` and `Space` show as glyphs (`⌥↑` /
 * `Alt+↑`, `↵` / `Enter`, `⌫` / `Backspace`, `⌦` / `Del`, `Space`), `Escape` as `Esc`, any other named key as is. A
 * sequence (`g i`) shows its keys separated by a thin space (U+2009): `G I`.
 */
export function formatShortcut(shortcut: string, apple: boolean): string {
  if (shortcut.includes(" ")) {
    return shortcut
      .split(" ")
      .map((k) => formatShortcut(k, apple))
      .join("\u2009");
  }
  const parts = shortcut.split("+");
  const raw = parts.pop() ?? "";
  const named = ARROWS[raw] ?? (apple ? APPLE_KEYS[raw] : raw === "Delete" ? "Del" : undefined);
  const key = named ?? (raw.length === 1 ? raw.toUpperCase() : raw);
  if (apple) {
    const symbol: Record<string, string> = { shift: "⇧", alt: "⌥", mod: "⌘" };
    return parts.map((m) => symbol[m] ?? m).join("") + key;
  }
  const name: Record<string, string> = { mod: "Ctrl", alt: "Alt", shift: "Shift" };
  const order = ["mod", "alt", "shift"];
  const mods = order.filter((m) => parts.includes(m)).map((m) => name[m]);
  return [...mods, key].join("+");
}
