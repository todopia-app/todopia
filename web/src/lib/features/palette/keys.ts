/**
 * `⌘K` on Apple platforms, `Ctrl+K` elsewhere (no other modifier), also where the layout types
 * another letter on that key (`л` on `KeyK`: the code counts when the key is one non-ASCII
 * character, as in the keymap, spec M4a §3.1).
 */
export function isModK(e: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, apple: boolean): boolean {
  if ((apple ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return false;
  const k = e.key;
  return k.length === 1 && k.charCodeAt(0) > 0x7f ? e.code === "KeyK" : k.toLowerCase() === "k";
}
