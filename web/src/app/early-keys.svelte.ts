/**
 * What is typed between a dialog's shortcut and the dialog: its chunk is still loading, nothing holds the keyboard, and the
 * letters would run as the calendar's shortcuts. They are kept for its field instead.
 */
export function earlyKeys(o: { isOpen: () => boolean; isLoading: () => boolean; close: () => void }): { readonly text: string } {
  let text = $state("");
  $effect(() => {
    if (!o.isOpen()) text = ""; // it was for that opening alone
  });
  const waiting = $derived(o.isOpen() && o.isLoading());
  $effect(() => {
    if (!waiting) return;
    const type = (e: KeyboardEvent) => {
      e.stopImmediatePropagation(); // the shell's shortcuts, on the window too
      if (e.metaKey || e.ctrlKey) return; // the browser's own (reload, a new tab)
      e.preventDefault();
      if (e.key === "Escape") o.close();
      else if (e.key === "Backspace") text = text.slice(0, -1);
      else if (e.key.length === 1) text += e.key;
    };
    window.addEventListener("keydown", type, true);
    return () => window.removeEventListener("keydown", type, true);
  });
  return {
    get text() {
      return text;
    },
  };
}
