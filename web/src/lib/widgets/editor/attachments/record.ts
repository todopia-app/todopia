import type { Editor } from "@tiptap/core";
import { NodeSelection, Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { t } from "../../../core/i18n";
import { insertFiles, refusal } from "./paste";
import type { AttachmentsPort } from "./port";
import { MicError, startTake, type Env, type Take } from "./recorder";
import { button, clock, el } from "./view";
import { BARS } from "./waveform";

// The recorder block (M5d spec §7.2, §8.4, A25): `/voice` or "Record voice note" asks for the
// microphone and, once it is granted, shows a block at the caret — the player's capsule with a red
// Stop (`Enter`) where Play will be, the elapsed time, live bars of the input's level and Cancel
// (`Esc`). The block is a widget decoration, not part of the document: nothing is saved or synced
// until Stop, which ingests the note (`attachment.create` with its duration and 48 peaks) and puts
// the player in its place. Denied, nothing is inserted and a notice says why. Closing the editor, or
// re-targeting it to another task, while recording stops the note and keeps it: it is ingested for the
// task it was recorded for and its reference appended to that task's description (`port.append`),
// since the field it was meant for is gone.

interface Rec {
  pos: number;
  dom: HTMLElement;
}

const key = new PluginKey<Rec | null>("attachmentRecorder");

/** The widget at the recording's place (mapped through the edits made while recording). */
export function recorderPlugin(): Plugin<Rec | null> {
  return new Plugin<Rec | null>({
    key,
    state: {
      init: () => null,
      apply(tr, rec) {
        const meta = tr.getMeta(key) as Rec | null | undefined;
        if (meta !== undefined) return meta;
        return rec && { ...rec, pos: tr.mapping.map(rec.pos) };
      },
    },
    props: {
      decorations(state) {
        const rec = key.getState(state);
        return rec ? DecorationSet.create(state.doc, [Decoration.widget(rec.pos, rec.dom, { key: "att-rec", side: -1, stopEvent: () => true, ignoreSelection: true })]) : DecorationSet.empty;
      },
    },
    view: (view) => ({
      // The editor went (`destroy`), or its state was replaced by a fresh one (`setMarkdown`: another task):
      // the recording stops and keeps the note.
      update: (v) => {
        if (key.getState(v.state) === null) sessions.get(view.dom)?.close();
      },
      destroy: () => sessions.get(view.dom)?.close(),
    }),
  });
}

const sessions = new WeakMap<Element, Session>();

/** Where in the document the block goes: after the caret's top-level block, in place of an empty paragraph. */
function placeOf(state: EditorState): number {
  const sel = state.selection;
  if (sel instanceof NodeSelection || sel.$to.depth === 0) return sel.to;
  const top = sel.$to.node(1);
  return top.type.name === "paragraph" && top.content.size === 0 ? sel.$to.before(1) : sel.$to.after(1);
}

function messageOf(e: unknown): string {
  const reason = e instanceof MicError ? e.reason : "failed";
  if (reason === "denied") return t("Microphone access is off for this site");
  if (reason === "unsupported") return t("This browser can't record voice notes");
  return t("The microphone could not start");
}

/** How many live bars the recorder shows: the player's count, so Stop swaps one capsule for its twin. */
const LIVE_BARS = BARS;

/** The recorder block's elements: the timer and the live bars are drawn by `tick`. */
function block(stop: () => void, cancel: () => void) {
  const dom = el("div", "att att-rec");
  dom.contentEditable = "false";
  dom.setAttribute("role", "group");
  dom.setAttribute("aria-label", t("Recording voice note"));
  const time = el("span", "att-time", "0:00");
  time.setAttribute("role", "timer");
  // The last LIVE_BARS levels, newest on the right; they scroll left as the take goes on.
  const wave = el("span", "att-wave");
  wave.setAttribute("aria-hidden", "true");
  const levels = Array<number>(LIVE_BARS).fill(0);
  const bars = levels.map(() => wave.appendChild(el("i", "att-bar-i")));
  const stopBtn = button(t("Stop recording (Enter)"), "square", stop);
  stopBtn.classList.add("att-stop");
  const cancelBtn = button(t("Cancel recording (Esc)"), "x", cancel);
  dom.append(stopBtn, time, wave, cancelBtn);
  return {
    dom,
    tick(take: Take) {
      time.textContent = clock(Math.floor(take.elapsed() / 1000) * 1000); // whole seconds elapsed, not rounded up
      levels.shift();
      levels.push(Math.sqrt(take.level()));
      bars.forEach((bar, i) => (bar.style.height = `${Math.max(12, Math.round(levels[i]! * 100))}%`));
    },
    busy() {
      dom.setAttribute("aria-busy", "true");
      stopBtn.disabled = cancelBtn.disabled = true;
    },
  };
}

/** One recording of one editor. */
class Session {
  private over = false;
  private readonly ui = block(() => void this.finish(true), () => void this.finish(false));
  private readonly timer = setInterval(() => this.ui.tick(this.take), 100);

  constructor(
    private readonly editor: Editor,
    private readonly port: AttachmentsPort,
    private readonly take: Take,
    private readonly taskId: string,
    private readonly dom: HTMLElement,
  ) {
    this.dom.addEventListener("keydown", this.onKey, true);
  }

  /** The block's DOM. */
  get block(): HTMLElement {
    return this.ui.dom;
  }

  /** Enter stops and keeps, Esc cancels: taken before the editor and the task editor around it see them. */
  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "Enter" && e.key !== "Escape")) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    void this.finish(e.key === "Enter");
  };

  /** The editor is going: stop and keep. */
  close(): void {
    void this.finish(true);
  }

  /** Whether the document still shows this recording's block. */
  private shown(): boolean {
    return !this.editor.isDestroyed && key.getState(this.editor.state) !== null;
  }

  async finish(keep: boolean): Promise<void> {
    if (this.over) return;
    this.over = true;
    clearInterval(this.timer);
    this.dom.removeEventListener("keydown", this.onKey, true);
    sessions.delete(this.dom);
    if (!keep) {
      this.take.cancel();
      return this.clear();
    }
    this.ui.busy();
    let rec;
    try {
      rec = await this.take.stop();
    } catch {
      this.clear();
      return this.port.notify(t("The recording could not be saved"));
    }
    const file = new File([rec.blob], t("Voice note · {clock}", { clock: clock(rec.durationMs) }), { type: rec.blob.type });
    const extra = { durationMs: rec.durationMs, waveform: rec.waveform, taskId: this.taskId };
    if (this.shown()) {
      const pos = key.getState(this.editor.state)!.pos;
      this.clear();
      return insertFiles(this.editor, this.port, [file], { pos }, extra);
    }
    // The field is gone: the note is kept on its task.
    this.clear();
    const r = this.port.ingest(file, extra);
    // Not appended: the row stays unreferenced (the GC purges it after 30 days), so the user is told.
    if (r.ok) {
      if (!this.port.append(this.taskId, r.markdown)) this.port.notify(t("The voice note could not be added to its task"));
    } else {
      const m = r.reason === "off" ? undefined : refusal(r.reason, this.port);
      if (m) this.port.notify(m);
    }
  }

  /** Removes the block from the document, when there is a document. */
  private clear(): void {
    if (this.editor.isDestroyed || key.getState(this.editor.state) === null) return;
    this.editor.view.dispatch(this.editor.state.tr.setMeta(key, null));
  }
}

/** Starts a recording at the caret. `env`: the browser's parts, replaceable by a test. */
export async function record(editor: Editor, port: AttachmentsPort, env?: Env): Promise<void> {
  const dom = editor.view.dom;
  if (!port.enabled() || sessions.has(dom)) return;
  if (!(await port.load())) return port.notify(t("Attachments could not load. Check your connection and try again."));
  const taskId = port.task();
  if (taskId === undefined || editor.isDestroyed || sessions.has(dom)) return;
  let take: Take;
  try {
    take = await startTake(env);
  } catch (e) {
    return port.notify(messageOf(e));
  }
  // The editor closed while the browser asked: nothing was shown, nothing is kept.
  if (editor.isDestroyed || sessions.has(dom)) return take.cancel();
  const s = new Session(editor, port, take, taskId, dom);
  sessions.set(dom, s);
  editor.view.dispatch(editor.state.tr.setMeta(key, { pos: placeOf(editor.state), dom: s.block }));
  editor.view.focus();
}
