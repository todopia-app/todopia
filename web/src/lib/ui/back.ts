// A phone's back gesture or button closes what is open, not the app (owner 2026-12-23): Chrome on Android gives it to the
// newest `CloseWatcher`, in a tab and in the installed app, and leaves the page only when there is none. Every dialog,
// popover and menu asks for one while it is up, and the shell for what it shows over the calendar. Only with a finger: a
// desktop's `Esc` is a close request too, and each layer has its own rule for that. Safari and Firefox have no such thing.

interface Watcher {
  onclose: (() => void) | null;
  destroy(): void;
}

/** Calls `close` for each back until the returned function is called. */
export function onBack(close: () => void): () => void {
  const Ctor = (globalThis as { CloseWatcher?: new () => Watcher }).CloseWatcher;
  if (!Ctor || !matchMedia("(pointer: coarse)").matches) return () => {};
  let watcher: Watcher | undefined;
  let done = false;
  const arm = () => {
    watcher = new Ctor();
    // One watcher hears one back: a layer that stays up (it refused, or shows its next part) hears the next one too.
    watcher.onclose = () => {
      watcher = undefined;
      close();
      setTimeout(() => !done && arm());
    };
  };
  arm();
  return () => {
    done = true;
    watcher?.destroy();
  };
}
