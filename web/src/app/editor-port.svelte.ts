import { uuidv7 } from "../lib/core/id";
import type { EditorMode, UiPorts } from "../lib/commands";

// The task editor's UI ports (spec M2c §6.2, §6.5 "Flush"): `openEditor` / `closeEditor` record the
// wanted target and apply it in a microtask, after calling the mounted editor's `flush()`. So the
// description is saved before every re-target, mode change and close, and never inside the command
// that asked for the change (the runner forbids nested runs, ADR 0005). Calls of one tick apply
// once, the last wins. `editor()` answers the wanted target at once, so a command that runs before
// the microtask sees the state it will be in.

/** The open editor: its task, its size and its session (ADR 0008's coalesce key part, ruling R5). */
export interface EditorTarget {
  readonly id: string;
  readonly mode: EditorMode;
  /** Minted when the editor opens or moves to another task; kept when only the mode changes (`⤢`). */
  readonly session: string;
  /** Whether a move to this task moves focus to the title (false for `j` / `k`, M4c A11); a remount (`⤢`) always does. */
  readonly focus: boolean | "title";
  /**
   * The occurrence of a repeating task it was opened from (M5b A12, `YYYY-MM-DD`): a calendar card's.
   * A move to another occurrence of the same task keeps the session; `TaskEditorHost` drops a stale one.
   */
  readonly occurrence?: string;
  /**
   * The picker request token (task cover A16): a counter the port bumps for every `openEditor` with
   * `cover: true`, kept while the target stays the same task and dropped when it moves to another.
   * `TaskEditorHost` opens the picker when it is newer than the one it last handled, so a second
   * "Set cover…" on the open editor opens it again.
   */
  readonly cover?: number;
  /** The new-subtask request token (`subtask: true`), as `cover`: the editor focuses its "Add subtask" field once for each. */
  readonly subtask?: number;
}

export interface EditorPort {
  readonly port: Pick<UiPorts, "openEditor" | "closeEditor" | "editor">;
  /** The applied target (reactive), `null` while closed. */
  readonly current: EditorTarget | null;
  /** The mounted editor, flushed before each change; returns the function that unregisters it. */
  register(e: { flush(): void }): () => void;
}

type Wanted = { id: string; mode: EditorMode; focus: boolean | "title"; occurrence?: string; cover?: number; subtask?: number } | null;

export function createEditorPort(newSession: () => string = uuidv7): EditorPort {
  let current = $state.raw<EditorTarget | null>(null);
  let wanted: Wanted = null;
  let scheduled = false;
  let requests = 0;
  let mounted: { flush(): void } | undefined;

  function apply() {
    scheduled = false;
    mounted?.flush();
    const w = wanted;
    const c = current;
    if (w === null) current = null;
    else if (c === null || c.id !== w.id) current = { ...w, session: newSession() };
    else {
      // The same task: a mode change remounts (focus); an open of the shown task after a `j` / `k`
      // re-target (Enter, a click on its row) takes focus; the occurrence follows the last open.
      // A picker or new-subtask request is kept until the next one (a later plain open does not ask for it again).
      const focus = c.focus || w.focus || c.mode !== w.mode;
      const cover = w.cover ?? c.cover;
      const subtask = w.subtask ?? c.subtask;
      if (c.mode !== w.mode || c.focus !== focus || c.occurrence !== w.occurrence || c.cover !== cover || c.subtask !== subtask) {
        current = { ...c, mode: w.mode, focus, occurrence: w.occurrence, ...(cover === undefined ? {} : { cover }), ...(subtask === undefined ? {} : { subtask }) };
      }
    }
  }

  function want(w: Wanted) {
    wanted = w;
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(apply);
  }

  return {
    port: {
      openEditor: (o) => want({ id: o.id, mode: o.mode, focus: o.focus ?? true, occurrence: o.occurrence, ...(o.cover ? { cover: ++requests } : {}), ...(o.subtask ? { subtask: ++requests } : {}) }),
      closeEditor: () => want(null),
      editor: () => {
        const t = scheduled ? wanted : current;
        return t && (t.occurrence === undefined ? { id: t.id, mode: t.mode } : { id: t.id, mode: t.mode, occurrence: t.occurrence });
      },
    },
    get current() {
      return current;
    },
    register(e) {
      mounted = e;
      return () => {
        if (mounted === e) mounted = undefined;
      };
    },
  };
}
