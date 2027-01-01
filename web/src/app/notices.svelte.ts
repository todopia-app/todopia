import { t as tr } from "../lib/core/i18n";
import type { ProviderName } from "../lib/auth";
import { isOAuthErrorCode, messageFor, providerName, type Notice } from "../lib/commands";

// Notices (spec M1c §4.5): the toasts `app` shows for its `notify` port. Info notices go after
// 5 s, errors after 8 s, at most three are visible (the oldest goes). A notice with an action is
// dismissed as soon as the history changes (another command runs, or a reject drops a step;
// `dismissActions`, wired to `commands.onHistoryChange`), so its action always refers to the step
// it was shown for.

export interface ToastItem {
  id: number;
  message: string;
  tone: "info" | "error";
  /** For `ui/ToastHost`. */
  actionLabel?: string;
  action?: Notice["action"];
}

const LIFETIME = { info: 5_000, error: 8_000 } as const;
const VISIBLE = 3;

export interface Notices {
  readonly list: ToastItem[];
  push(n: Notice): number;
  dismiss(id: number): void;
  dismissActions(): void;
  /** Clears every pending timer (the owner unmounts); the list is left as it is. */
  dispose(): void;
}

export function createNotices(
  o: { setTimeout?: typeof setTimeout; clearTimeout?: typeof clearTimeout } = {},
): Notices {
  // Called as plain functions: `window.setTimeout` throws when called as a method of another object.
  const set = o.setTimeout ?? globalThis.setTimeout;
  const clear = o.clearTimeout ?? globalThis.clearTimeout;
  let list = $state.raw<ToastItem[]>([]);
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- timers are not rendered
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  let next = 1;

  function dismiss(id: number) {
    const t = timers.get(id);
    if (t !== undefined) clear(t);
    timers.delete(id);
    if (list.some((n) => n.id === id)) list = list.filter((n) => n.id !== id);
  }

  return {
    get list() {
      return list;
    },
    push(n) {
      const id = next++;
      const tone = n.tone ?? "info";
      const item: ToastItem = { id, message: n.message, tone };
      if (n.action) {
        item.action = n.action;
        item.actionLabel = n.action.label;
      }
      list = [...list, item];
      while (list.length > VISIBLE) dismiss(list[0]!.id);
      timers.set(
        id,
        set(() => dismiss(id), n.ms ?? LIFETIME[tone]),
      );
      return id;
    },
    dismiss,
    dismissActions() {
      for (const n of list) if (n.action) dismiss(n.id);
    },
    dispose() {
      for (const t of timers.values()) clear(t);
      timers.clear();
    },
  };
}

const PROVIDERS: ReadonlySet<string> = new Set<ProviderName>(["google", "github", "linkedin"]);

/**
 * The result of an OAuth link flow in the start URL (`/app?linked=<provider>` or
 * `/app?error=<code>`, M1b §2.4): the notice to show, and whether the account data must be
 * refreshed (a new provider is linked). Unknown values show nothing.
 */
export function linkResult(search: string): { notice: Notice; refresh: boolean } | undefined {
  const q = new URLSearchParams(search);
  const linked = q.get("linked");
  if (linked !== null && PROVIDERS.has(linked)) {
    return { notice: { message: tr("{provider} linked", { provider: providerName(linked as ProviderName) }) }, refresh: true };
  }
  const error = q.get("error");
  if (isOAuthErrorCode(error)) return { notice: { tone: "error", message: messageFor(error) }, refresh: false };
  return undefined;
}
