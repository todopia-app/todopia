import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { keysUnder, setStorageQuota } from "./s3";
import { createTasksIn, fullEditor, openEditor, sidebar, signedInPage } from "./session";
import { AUTH_ORIGIN, AUTH_PORT } from "./stack";

// Shared by `attachments.spec.ts` (Chromium and WebKit) and `attachments-store.spec.ts` (Chromium): the clipboard
// and the drop built in the page, the description's blocks, a second device of the same user, the stand-in's keys.

/**
 * A browser context for these specs. Playwright's WebKit keeps an ephemeral context's IndexedDB in memory and cannot
 * store a Blob in it (the transaction aborts, the database stalls), so WebKit gets a persistent context in a temp
 * directory (removed when it closes); the device store of attachments (`todopia-blobs`) holds Blobs.
 */
export async function newContext(browser: Browser, options: Parameters<Browser["newContext"]>[0] = {}): Promise<BrowserContext> {
  const type = browser.browserType();
  if (type.name() !== "webkit") return browser.newContext(options);
  const dir = mkdtempSync(join(tmpdir(), "tp-wk-"));
  const context = await type.launchPersistentContext(dir, options ?? {});
  context.on("close", () => rmSync(dir, { recursive: true, force: true }));
  return context;
}

// A tiny valid PDF (one empty page), hard-coded.
export const PDF = "%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 72 72]>>endobj\ntrailer<</Root 1 0 R/Size 4>>\n%%EOF\n";

export interface Pasted {
  name: string;
  type: string;
  /** Where the bytes come from: a canvas PNG of this size, a WAV tone of this many seconds, a text, or this many random bytes. */
  png?: [number, number];
  wav?: number;
  text?: string;
  random?: number;
}

/** Fires a `paste` or `drop` carrying `files` at `target` (the clipboard / the data transfer is built in the page). */
export async function sendFiles(target: Locator, event: "paste" | "drop", files: Pasted[]): Promise<void> {
  await target.evaluate(
    async (node, { event, files }) => {
      const dt = new DataTransfer();
      for (const f of files) {
        let part: BlobPart;
        if (f.png) {
          const c = document.createElement("canvas");
          [c.width, c.height] = f.png;
          const g = c.getContext("2d")!;
          g.fillStyle = "#2f855a";
          g.fillRect(0, 0, c.width, c.height);
          g.fillStyle = "#fff";
          g.fillRect(c.width / 4, c.height / 4, c.width / 2, c.height / 2);
          part = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/png"));
        } else if (f.wav) {
          // 16-bit mono PCM at 8 kHz: a 440 Hz tone, playable by every engine.
          const n = Math.round(8000 * f.wav);
          const buf = new DataView(new ArrayBuffer(44 + n * 2));
          const str = (at: number, t: string) => [...t].forEach((ch, i) => buf.setUint8(at + i, ch.charCodeAt(0)));
          str(0, "RIFF");
          buf.setUint32(4, 36 + n * 2, true);
          str(8, "WAVEfmt ");
          buf.setUint32(16, 16, true);
          buf.setUint16(20, 1, true);
          buf.setUint16(22, 1, true);
          buf.setUint32(24, 8000, true);
          buf.setUint32(28, 16000, true);
          buf.setUint16(32, 2, true);
          buf.setUint16(34, 16, true);
          str(36, "data");
          buf.setUint32(40, n * 2, true);
          for (let i = 0; i < n; i++) buf.setInt16(44 + i * 2, Math.round(Math.sin((i / 8000) * 2 * Math.PI * 440) * 8000), true);
          part = buf;
        } else if (f.random) {
          const bytes = new Uint8Array(f.random);
          for (let i = 0; i < bytes.length; i += 65536) crypto.getRandomValues(bytes.subarray(i, Math.min(i + 65536, bytes.length)));
          part = bytes;
        } else part = f.text ?? "";
        dt.items.add(new File([part], f.name, { type: f.type }));
      }
      const rect = (node as HTMLElement).getBoundingClientRect();
      const init = { bubbles: true, cancelable: true, composed: true };
      node.dispatchEvent(
        event === "paste"
          ? new ClipboardEvent("paste", { ...init, clipboardData: dt })
          : new DragEvent("drop", { ...init, dataTransfer: dt, clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2 }),
      );
    },
    { event, files },
  );
}

export const description = (editor: Locator) => editor.getByRole("textbox", { name: "Description" });
export const images = (editor: Locator) => description(editor).locator(".att-image");
export const files = (editor: Locator) => description(editor).locator(".att-file");
export const voices = (editor: Locator) => description(editor).locator(".att-file.att-audio");

/**
 * A microphone: `getUserMedia` answers with the stream of an oscillator, which `MediaRecorder` records like any
 * input (both engines: Chromium's own fake device leaves `getUserMedia` pending on the macOS development machine).
 */
export async function stubMicrophone(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const getUserMedia = async () => {
      const audio = new AudioContext();
      const oscillator = audio.createOscillator();
      const out = audio.createMediaStreamDestination();
      oscillator.connect(out);
      oscillator.start();
      return out.stream;
    };
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
  });
}

/** A signed-in user with one task, its full editor open on the description (`mic`: with `stubMicrophone`). */
export async function withTask(browser: Browser, title = "Pack", o: { mic?: boolean; quota?: string; context?: Parameters<Browser["newContext"]>[0] } = {}) {
  const user = await signedInPage(browser, {
    context: o.context,
    newContext: async (c) => {
      const context = await newContext(browser, c);
      if (o.mic) await stubMicrophone(context);
      return context;
    },
  });
  if (o.quota) {
    // The quota comes with the account when the page loads: a reload after `worker storage-quota`.
    setStorageQuota(user.email, o.quota);
    await user.page.reload();
    await expect(sidebar(user.page).getByRole("status")).toHaveCount(0);
  }
  await createTasksIn(user.page, "Inbox", [title]);
  const editor = await openEditor(user.page, title, "full");
  await expect(description(editor)).toBeVisible();
  return { ...user, editor };
}

/** The same user on a second device, with the task `title` open in its full editor. */
export async function secondDevice(browser: Browser, page: Page, title: string): Promise<{ page: Page; editor: Locator; context: BrowserContext }> {
  const context = await newContext(browser, { baseURL: AUTH_ORIGIN });
  await context.addCookies(await page.context().cookies());
  const other = await context.newPage();
  await other.goto("/app/");
  await expect(sidebar(other).getByRole("status")).toHaveCount(0);
  return { page: other, editor: await openFull(other, title), context };
}

/** Opens the full editor of a task that has attachments (its row's name then ends in ", has attachments"). */
export async function openFull(page: Page, title: string): Promise<Locator> {
  await sidebar(page).locator("[data-task-id]").filter({ hasText: title }).getByRole("button", { name: new RegExp(`^${title}`) }).first().dblclick();
  const editor = fullEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue(title);
  return editor;
}

/** Delays every request to the stand-in (a browser's PUT), so a state between paste and ready can be seen. */
export async function slowStore(page: Page, ms = 1500): Promise<void> {
  await page.route(new RegExp(`127\\.0\\.0\\.1:(?!${AUTH_PORT})\\d+/tp-e2e-`), async (route) => {
    await new Promise((r) => setTimeout(r, ms));
    await route.continue().catch(() => {}); // the page may have closed meanwhile
  });
}

/** The ids of the attachments of the workspace, from the keys in the stand-in. */
export async function storedIds(workspaceId: string): Promise<string[]> {
  return [...new Set((await keysUnder(`ws/${workspaceId}/`)).map((k) => k.split("/")[2]!))];
}

/** Records a voice note at the caret of the description (`/voice`, a second of input, Stop) and returns its block. */
export async function recordVoice(page: Page, editor: Locator): Promise<Locator> {
  await description(editor).click();
  await page.keyboard.type("/voice");
  await page.keyboard.press("Enter");
  const recorder = page.getByRole("group", { name: "Recording voice note" });
  await expect(recorder).toBeVisible();
  await expect(recorder.getByRole("timer")).toHaveText("0:01");
  await recorder.getByRole("button", { name: "Stop recording (Enter)" }).click();
  await expect(recorder).toHaveCount(0);
  const note = voices(editor);
  await expect(note).toHaveCount(1);
  await expect(note.getByRole("button", { name: /^Voice note, \d+ seconds?$/ })).toBeVisible();
  await expect(note).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  return note;
}

/**
 * Plays a voice note's player: in Chromium to its end (its bytes decode); headless WebKit does not reliably
 * advance real playback (final review I3), so there it is played, then paused. Never a "can't be played" notice.
 */
export async function expectPlays(browser: Browser, page: Page, play: Locator): Promise<void> {
  await play.click();
  await expect(play).toHaveAttribute("aria-pressed", "true");
  if (browser.browserType().name() === "webkit") await play.click();
  await expect(play).toHaveAttribute("aria-pressed", "false", { timeout: 15_000 });
  await expect(page.getByText("This voice note can't be played on this device")).toHaveCount(0);
}

/** The task `title` on a second device: its voice note is ready and plays (the original came through the server). */
export async function expectVoicePlays(browser: Browser, page: Page, title: string): Promise<void> {
  const second = await secondDevice(browser, page, title);
  const there = voices(second.editor);
  await expect(there).toHaveAttribute("data-state", "ready");
  const play = there.locator(".att-play");
  await expect(play).toHaveAttribute("aria-pressed", "false");
  await expectPlays(browser, second.page, play);
  await second.context.close();
}

/** Which of the attachments chunks the page has fetched: the editor's (nodes, paste) and the controller's effects (the queue). */
export const chunksLoaded = (page: Page) =>
  page.evaluate(() => {
    const names = performance.getEntriesByType("resource").map((r) => r.name);
    return { nodes: names.some((n) => /\/assets\/attachments-(?!effects)[\w-]+\.js$/.test(n)), effects: names.some((n) => /\/assets\/attachments-effects-[\w-]+\.js$/.test(n)) };
  });

/** Every `data-state` the description's blocks show from now on (a `MutationObserver` in the page), read with `statesSeen`. */
export async function watchStates(editor: Locator): Promise<void> {
  await description(editor).evaluate((root) => {
    const seen = new Set<string>();
    (window as unknown as { __states: Set<string> }).__states = seen;
    const take = () => root.querySelectorAll<HTMLElement>(".att").forEach((n) => n.dataset.state && seen.add(n.dataset.state));
    take();
    new MutationObserver(take).observe(root, { subtree: true, attributes: true, attributeFilter: ["data-state"], childList: true });
  });
}

export const statesSeen = (page: Page) => page.evaluate(() => [...(window as unknown as { __states: Set<string> }).__states]);

/** The attachments' keys in the stand-in (`ws/<workspace>/<id>/o` or `/p`) split by rendition. */
export async function renditions(workspaceId: string): Promise<{ o: string[]; p: string[] }> {
  const keys = await keysUnder(`ws/${workspaceId}/`);
  return { o: keys.filter((k) => k.endsWith("/o")), p: keys.filter((k) => k.endsWith("/p")) };
}
