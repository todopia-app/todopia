import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "../../../ui/tokens.css";
import { fakePort, type FakePort } from "../../../../../test/attachments-port";
import { loadAttachments } from "../attachments-chunk";
import { createMarkdownEditor, type MarkdownEditor } from "../markdown";
import "./attachments.css";

// The recorder (M5d spec §7.2, §8.4, A25): `/voice` and "Record voice note" ask for the microphone and
// show a block at the caret — the timer, the level, Stop (`Enter`), Cancel (`Esc`); Stop ingests the
// note with its length and 48 peaks; closing the editor keeps the note on its task. The browser's
// microphone is a stream from an oscillator, `MediaRecorder` a fake that hands over bytes.

beforeAll(async () => {
  await loadAttachments();
});

class FakeRecorder {
  static made: FakeRecorder[] = [];
  static failStart = false;
  static isTypeSupported = (m: string) => m === "audio/webm;codecs=opus";
  mimeType: string;
  state = "inactive";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  started: { mimeType?: string; audioBitsPerSecond?: number } | undefined;
  constructor(
    readonly stream: MediaStream,
    options: { mimeType?: string; audioBitsPerSecond?: number },
  ) {
    this.mimeType = options.mimeType ?? "";
    this.started = options;
    FakeRecorder.made.push(this);
  }
  start() {
    if (FakeRecorder.failStart) throw new DOMException("no", "InvalidStateError");
    this.state = "recording";
  }
  /** The recorder ends on its own (a headset drops, a mic is unplugged): the bytes so far, then `stop` or `error`. */
  endSelf(event: "stop" | "error") {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array(300)], { type: this.mimeType }) });
    if (event === "stop") this.onstop?.();
    else this.onerror?.();
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array(400)], { type: this.mimeType }) });
    queueMicrotask(() => this.onstop?.());
  }
}

let stream: MediaStream;
const mounted: MarkdownEditor[] = [];
const hosts: HTMLElement[] = [];

beforeEach(() => {
  FakeRecorder.made = [];
  FakeRecorder.failStart = false;
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  const ctx = new AudioContext();
  const osc = ctx.createOscillator();
  const dest = ctx.createMediaStreamDestination();
  osc.connect(dest);
  osc.start();
  stream = dest.stream;
  vi.spyOn(navigator.mediaDevices, "getUserMedia").mockImplementation(async () => stream);
});

afterEach(() => {
  for (const ed of mounted.splice(0)) ed.destroy();
  for (const el of hosts.splice(0)) el.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount(markdown: string, port: FakePort) {
  const el = document.createElement("div");
  el.style.width = "600px";
  document.body.append(el);
  hosts.push(el);
  const ed = createMarkdownEditor(el, { markdown, placeholder: "Description", onUpdate: () => {}, onBlur: () => {}, attachments: port });
  mounted.push(ed);
  return { ed, el, tiptap: (el.querySelector(".ProseMirror") as TiptapEditorHTMLElement).editor! };
}

const block = (el: HTMLElement) => el.querySelector<HTMLElement>(".att-rec");

describe("recording a voice note", () => {
  it("shows the block at the caret with a timer that advances; Enter stops and ingests the note with its length and 48 peaks", async () => {
    const port = fakePort();
    const { ed, el, tiptap } = mount("Before.\n\nAfter.", port);
    ed.focus();
    tiptap.commands.setTextSelection(3);
    ed.pick("voice");
    await expect.poll(() => block(el)).not.toBeNull();
    // Between the two paragraphs' blocks: after the caret's block.
    const kids = [...el.querySelector(".ProseMirror")!.children];
    expect(kids.indexOf(block(el)!)).toBe(1);
    expect(block(el)!.getAttribute("aria-label")).toBe("Recording voice note");
    expect(FakeRecorder.made[0]!.started).toEqual({ mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 32000 });
    const time = block(el)!.querySelector(".att-time")!;
    expect(time.textContent).toBe("0:00");
    await expect.poll(() => time.textContent, { timeout: 3000 }).toBe("0:01");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => port.ingest).toHaveBeenCalledOnce();
    const [file, extra] = vi.mocked(port.ingest).mock.calls[0]!;
    expect(file).toBeInstanceOf(File);
    expect(file.type).toBe("audio/webm;codecs=opus");
    expect(file.name).toMatch(/^Voice note · 0:0\d$/);
    expect(extra!.durationMs).toBeGreaterThanOrEqual(1000);
    expect(extra!.durationMs).toBeLessThan(3000);
    expect(extra!.waveform).toBeInstanceOf(Uint8Array);
    expect(extra!.waveform).toHaveLength(48);
    expect(extra!.taskId).toBe("task-1");
    // The block is gone and the note's reference is in the description, between the paragraphs.
    await expect.poll(() => block(el)).toBeNull();
    expect(ed.getMarkdown()).toMatch(/^Before\.\n\n\[Voice note · 0:0\d\]\(att:[0-9a-f-]{36}\)\n\nAfter\.$/);
    // The microphone was released.
    expect(stream.getTracks().every((t) => t.readyState === "ended")).toBe(true);
  });

  it("Stop by its button does the same", async () => {
    const port = fakePort();
    const { ed, el } = mount("", port);
    ed.focus();
    ed.pick("voice");
    await expect.poll(() => block(el)).not.toBeNull();
    block(el)!.querySelector<HTMLElement>('[aria-label^="Stop recording"]')!.click();
    await expect.poll(() => port.ingest).toHaveBeenCalledOnce();
    await expect.poll(() => block(el)).toBeNull();
    // The empty paragraph the caret was in is replaced by the block.
    expect(ed.getMarkdown()).toMatch(/^\[Voice note · 0:0\d\]\(att:[0-9a-f-]{36}\)$/);
  });

  it("Esc cancels: nothing is ingested or inserted, the block goes, the microphone is released", async () => {
    const port = fakePort();
    const { ed, el } = mount("Text.", port);
    ed.focus();
    ed.pick("voice");
    await expect.poll(() => block(el)).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => block(el)).toBeNull();
    expect(port.ingest).not.toHaveBeenCalled();
    expect(ed.getMarkdown()).toBe("Text.");
    expect(stream.getTracks().every((t) => t.readyState === "ended")).toBe(true);
    // Recording again works.
    ed.pick("voice");
    await expect.poll(() => block(el)).not.toBeNull();
    block(el)!.querySelector<HTMLElement>('[aria-label^="Cancel recording"]')!.click();
    await expect.poll(() => block(el)).toBeNull();
  });

  it("a denied microphone says so and inserts nothing", async () => {
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValue(new DOMException("denied", "NotAllowedError"));
    const port = fakePort();
    const { ed, el } = mount("Text.", port);
    ed.focus();
    ed.pick("voice");
    await expect.poll(() => port.notify).toHaveBeenCalledWith("Microphone access is off for this site");
    expect(block(el)).toBeNull();
    expect(port.ingest).not.toHaveBeenCalled();
    expect(ed.getMarkdown()).toBe("Text.");
  });

  it("no microphone and no recorder in the browser have their own notices", async () => {
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValue(new DOMException("none", "NotFoundError"));
    const port = fakePort();
    const { ed } = mount("", port);
    ed.pick("voice");
    await expect.poll(() => port.notify).toHaveBeenCalledWith("The microphone could not start");
    vi.stubGlobal("MediaRecorder", undefined);
    ed.pick("voice");
    await expect.poll(() => port.notify).toHaveBeenCalledWith("This browser can't record voice notes");
  });

  it("attachments off: nothing starts", async () => {
    const port = fakePort({ enabled: false });
    const { ed, el } = mount("", port);
    ed.pick("voice");
    await new Promise((r) => setTimeout(r, 100));
    expect(block(el)).toBeNull();
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  });

  it("closing the editor while recording stops and keeps the note on the task it was recorded for", async () => {
    const port = fakePort();
    const { ed, el } = mount("Text.", port);
    ed.focus();
    ed.pick("voice");
    await expect.poll(() => block(el)).not.toBeNull();
    port.taskId = undefined; // the editor has closed: `task()` answers nothing now
    ed.destroy();
    await expect.poll(() => port.append).toHaveBeenCalledOnce();
    expect(port.ingest).toHaveBeenCalledWith(expect.any(File), expect.objectContaining({ taskId: "task-1", waveform: expect.any(Uint8Array) }));
    expect(vi.mocked(port.append).mock.calls[0]![0]).toBe("task-1");
    expect(vi.mocked(port.append).mock.calls[0]![1]).toMatch(/^\[Voice note · 0:0\d\]\(att:[0-9a-f-]{36}\)$/);
    expect(stream.getTracks().every((t) => t.readyState === "ended")).toBe(true);
  });

  it("closing the editor when its task cannot take the note (trashed meanwhile, its description full) says so (final review)", async () => {
    const port = fakePort();
    vi.mocked(port.append).mockReturnValue(false);
    const { ed, el } = mount("Text.", port);
    ed.focus();
    ed.pick("voice");
    await expect.poll(() => block(el)).not.toBeNull();
    ed.destroy();
    await expect.poll(() => port.notify).toHaveBeenCalledWith("The voice note could not be added to its task");
    expect(port.append).toHaveBeenCalledOnce();
  });

  it("re-targeting the field to another task's text keeps the note the same way", async () => {
    const port = fakePort();
    const { ed, el } = mount("One.", port);
    ed.focus();
    ed.pick("voice");
    await expect.poll(() => block(el)).not.toBeNull();
    ed.setMarkdown("Another task.");
    await expect.poll(() => port.append).toHaveBeenCalledOnce();
    expect(block(el)).toBeNull();
    expect(ed.getMarkdown()).toBe("Another task.");
  });

  it("while recording, Enter and Esc are the recorder's: the editor around never sees them", async () => {
    const port = fakePort();
    const { ed, el } = mount("Text.", port);
    const seen: string[] = [];
    el.addEventListener("keydown", (e) => seen.push(e.key));
    ed.focus();
    ed.pick("voice");
    await expect.poll(() => block(el)).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => block(el)).toBeNull();
    expect(seen).not.toContain("Escape");
  });

  for (const event of ["stop", "error"] as const) {
    it(`a recorder that ends by itself (${event}) mid-take: the mic is released at once and Stop still ingests what was collected`, async () => {
      const port = fakePort();
      const { ed, el } = mount("Text.", port);
      ed.focus();
      ed.pick("voice");
      await expect.poll(() => block(el)).not.toBeNull();
      FakeRecorder.made[0]!.endSelf(event);
      expect(stream.getTracks().every((t) => t.readyState === "ended")).toBe(true);
      await userEvent.keyboard("{Enter}");
      await expect.poll(() => port.ingest).toHaveBeenCalledOnce();
      const [file, extra] = vi.mocked(port.ingest).mock.calls[0]!;
      expect(file.size).toBe(300);
      expect(extra!.waveform).toHaveLength(48);
      await expect.poll(() => block(el)).toBeNull();
      expect(ed.getMarkdown()).toMatch(/\[Voice note · 0:0\d\]\(att:[0-9a-f-]{36}\)/);
    });
  }

  it("a recorder that ended by itself can still be cancelled: nothing ingested, the block goes", async () => {
    const port = fakePort();
    const { ed, el } = mount("Text.", port);
    ed.focus();
    ed.pick("voice");
    await expect.poll(() => block(el)).not.toBeNull();
    FakeRecorder.made[0]!.endSelf("error");
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => block(el)).toBeNull();
    expect(port.ingest).not.toHaveBeenCalled();
  });

  it("a recorder that is inactive without having said so: Stop settles at once", async () => {
    const port = fakePort();
    const { ed, el } = mount("", port);
    ed.focus();
    ed.pick("voice");
    await expect.poll(() => block(el)).not.toBeNull();
    FakeRecorder.made[0]!.state = "inactive"; // no event at all
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => port.ingest).toHaveBeenCalledOnce();
    expect(stream.getTracks().every((t) => t.readyState === "ended")).toBe(true);
  });

  it("start() throwing releases the mic and the audio context, says the microphone could not start and inserts nothing", async () => {
    FakeRecorder.failStart = true;
    const close = vi.spyOn(AudioContext.prototype, "close");
    const port = fakePort();
    const { ed, el } = mount("Text.", port);
    ed.focus();
    ed.pick("voice");
    await expect.poll(() => port.notify).toHaveBeenCalledWith("The microphone could not start");
    expect(stream.getTracks().every((t) => t.readyState === "ended")).toBe(true);
    expect(close).toHaveBeenCalled();
    expect(block(el)).toBeNull();
    expect(port.ingest).not.toHaveBeenCalled();
    expect(ed.getMarkdown()).toBe("Text.");
  });
});
