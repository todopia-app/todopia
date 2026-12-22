import { expect, test, type Locator, type Page } from "@playwright/test";
import { PDF, chunksLoaded, description, files, images, openFull, renditions, secondDevice, sendFiles, slowStore, statesSeen, storedIds, watchStates, withTask } from "./attachments-helpers";
import { keysUnder } from "./s3";
import { AUTH_PORT } from "./stack";
import { modKey, openTrash, pressKeys, sidebar, signedInPage, trashEntry, trashPanel, openSettings } from "./session";

// Attachments through the real app, server and S3 stand-in, the part that is Chromium only (M5d spec §11.1): a first
// paste offline, a paste followed at once by a reload, two tabs and the Web Lock, a dropped PDF and its download name, resize by handle and by "⋯", the quota, remove and the usage, trash /
// restore / Delete forever down to the stand-in's keys, and the answer to a client of protocol 3. (`attachments.spec.ts`
// is the part WebKit runs too, with the voice note: its microphone is a stub, `stubMicrophone`: Chromium's own fake
// device, `--use-fake-device-for-media-stream`, leaves `getUserMedia` pending forever on the macOS development machine.)

const state = (block: Locator) => block.getAttribute("data-state");

/** Opens the command palette, runs the command `title`. */
async function runCommand(page: Page, title: string): Promise<void> {
  await page.keyboard.press(`${await modKey(page)}+k`);
  const field = page.getByRole("combobox", { name: "Search or run a command" });
  await expect(field).toBeFocused();
  await field.fill(title);
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-overlay="palette"]')).toHaveCount(0);
}

/** Selects the block (a click on its empty edge, not on a button inside it). */
async function select(block: Locator): Promise<void> {
  const box = (await block.boundingBox())!;
  await block.click({ position: { x: box.width - 6, y: box.height / 2 } });
  await expect(block).toHaveClass(/ProseMirror-selectednode/);
}

test("a first paste while offline is shown at once and uploads when the connection returns", async ({ browser }) => {
  const { page, editor, workspaceId } = await withTask(browser);
  // The page's idle preloads fetch what a paste needs (A28: the editor's attachments chunk, the controller's effects):
  // nothing is warmed by a paste first. A page that has not fetched them in time would be a product finding.
  await expect.poll(() => chunksLoaded(page), { timeout: 15_000 }).toEqual({ nodes: true, effects: true });

  await page.context().setOffline(true);
  await page.clock.install(); // before the paste: the upload's timers are on this clock
  await description(editor).click();
  await sendFiles(description(editor), "paste", [{ name: "offline.png", type: "image/png", png: [320, 200] }]);
  const image = images(editor);
  await expect(image).toHaveCount(1);
  await expect(image.locator("img")).toBeVisible();
  await expect(page.getByText("Attachments could not load")).toHaveCount(0);
  await page.clock.runFor(10_000);
  expect(await state(image)).not.toBe("ready");
  expect(await storedIds(workspaceId)).toHaveLength(0);

  await page.context().setOffline(false);
  await expect(image).toHaveAttribute("data-state", "ready", { timeout: 30_000 });
  expect(await storedIds(workspaceId)).toHaveLength(1);
  await page.context().close();
});

test("a paste followed at once by a reload keeps the block, the reference and the original; the upload finishes once", async ({ browser }) => {
  const { page, editor, workspaceId } = await withTask(browser);
  await slowStore(page);
  await description(editor).click();
  await sendFiles(description(editor), "paste", [{ name: "quick.png", type: "image/png", png: [400, 250] }]);
  await expect(images(editor)).toHaveCount(1);
  await page.reload(); // before the preview, the save or the upload
  await expect(sidebar(page).getByRole("status")).toHaveCount(0);

  const back = await openFull(page, "Pack");
  await watchStates(back);
  const image = images(back);
  await expect(image).toHaveCount(1);
  await expect(image.locator("img")).toBeVisible(); // painted from the device's copy, not "Attachment unavailable"
  await expect(image).toHaveAttribute("data-state", "ready", { timeout: 30_000 });
  expect(await statesSeen(page)).not.toContain("unavailable");
  await expect.poll(() => image.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(400);

  const { o, p } = await renditions(workspaceId);
  expect(o).toHaveLength(1);
  expect(p.length).toBeLessThanOrEqual(1);
  await page.context().close();
});

test("two tabs: the tab that was uploading closes, the other takes the lock and finishes; each object is stored once", async ({ browser }) => {
  const { page: first, editor, workspaceId } = await withTask(browser);
  const context = first.context();
  const store = new RegExp(`127\\.0\\.0\\.1:(?!${AUTH_PORT})\\d+/tp-e2e-[^/]+/ws/`);
  // Every PUT to the stand-in: which tab sent it and when it started; and the ones that completed.
  const started: { page: Page; at: number; path: string }[] = [];
  const stored: string[] = [];
  context.on("request", (r) => {
    if (r.method() === "PUT" && store.test(r.url())) started.push({ page: r.frame().page(), at: Date.now(), path: new URL(r.url()).pathname });
  });
  context.on("requestfinished", (r) => {
    if (r.method() === "PUT" && store.test(r.url())) stored.push(new URL(r.url()).pathname);
  });
  // The first tab's requests to the stand-in are held by a gate that only its closing opens: it is uploading, and
  // nothing of it completes, until it is gone (no timing to guess).
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  first.on("close", () => open());
  await first.route(new RegExp(`127\\.0\\.0\\.1:(?!${AUTH_PORT})\\d+/tp-e2e-`), async (route) => {
    await gate;
    await route.abort().catch(() => {}); // the tab is gone
  });
  await description(editor).click();
  await sendFiles(description(editor), "paste", [{ name: "two.png", type: "image/png", png: [400, 250] }]);
  await expect(images(editor)).toHaveAttribute("data-state", "uploading", { timeout: 15_000 });
  await expect.poll(() => started.some((s) => s.page === first && s.path.endsWith("/o"))).toBe(true);
  await first.keyboard.press("Escape"); // writes the description

  // The second tab of the same browser sees the picture as another device's upload.
  const second = await context.newPage();
  await second.goto("/app/");
  await expect(sidebar(second).getByRole("status")).toHaveCount(0);
  const there = images(await openFull(second, "Pack"));
  await expect(there).toHaveCount(1);
  await expect(there).not.toHaveAttribute("data-state", "ready");
  expect(stored).toEqual([]); // the first tab holds the lock and its PUT is held: nothing stored yet

  const closedAt = Date.now();
  await first.close(); // the tab is closed as a user does: the lock goes; the second tab walks the device store
  await expect(there).toHaveAttribute("data-state", "ready", { timeout: 40_000 });
  // The handover: every PUT of the second tab started after the first closed, and it stored the original.
  const mine = started.filter((s) => s.page === second);
  expect(mine.some((s) => s.path.endsWith("/o"))).toBe(true);
  expect(mine.every((s) => s.at >= closedAt)).toBe(true);
  expect((await renditions(workspaceId)).o).toHaveLength(1);
  expect(stored.filter((u) => u.endsWith("/o"))).toHaveLength(1); // the closed tab's never completed
  expect(new Set(stored).size).toBe(stored.length); // none stored twice
  await context.close();
});

test("a dropped PDF is a card, opens in a tab and downloads under its name", async ({ browser }) => {
  const { page, editor } = await withTask(browser);
  await description(editor).click();
  await sendFiles(description(editor), "drop", [{ name: "invoice.pdf", type: "application/pdf", text: PDF }]);
  const card = files(editor);
  await expect(card).toHaveCount(1);
  await expect(card.getByRole("button", { name: /^invoice\.pdf, \d+ B, PDF$/ })).toBeVisible();
  await expect(card).toHaveAttribute("data-state", "ready", { timeout: 20_000 });

  // "Download attachment" on the selected block (the caret is in the paragraph after it: ↑ selects it): the file is saved as invoice.pdf.
  await page.keyboard.press("ArrowUp");
  await expect(card).toHaveClass(/ProseMirror-selectednode/);
  const download = page.waitForEvent("download");
  await runCommand(page, "Download attachment");
  expect((await download).suggestedFilename()).toBe("invoice.pdf");

  // The card opens the original in a new tab (the browser shows a PDF).
  // (Chromium's headless shell has no PDF viewer: the tab downloads or stays blank, so the request is what is checked.)
  const asked = page.context().waitForEvent("request", (r) => /\/api\/attachments\/[0-9a-f-]{36}\/original$/.test(r.url()));
  const opened = page.context().waitForEvent("page");
  await card.getByRole("button", { name: /^invoice\.pdf/ }).click();
  await asked;
  await (await opened).close();
  await page.context().close();
});

test("a name with emoji, quotes and brackets is kept in the text, the card and the downloaded file", async ({ browser }) => {
  const name = 'Q3 résumé 📎 "final" [v2](x).pdf';
  const { page, editor } = await withTask(browser);
  await description(editor).click();
  await sendFiles(description(editor), "paste", [{ name, type: "application/pdf", text: PDF }]);
  const card = files(editor);
  await expect(card.getByRole("button", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, \\d+ B, PDF$`) })).toBeVisible();
  await expect(card).toHaveAttribute("data-state", "ready", { timeout: 20_000 });

  // Saved and read back from the stored markdown: the escaping round-trips.
  await page.keyboard.press("Escape");
  await expect(description(editor)).toHaveCount(0);
  await page.reload();
  const back = await openFull(page, "Pack");
  await expect(files(back).getByRole("button", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, `) })).toBeVisible();

  await select(files(back));
  const download = page.waitForEvent("download");
  await runCommand(page, "Download attachment");
  // Chromium replaces the double quote when it names the file on disk; the rest of the name is kept as it is.
  expect((await download).suggestedFilename()).toBe(name.replaceAll('"', "_"));
  await page.context().close();
});

test("an image resizes by its handle and from ⋯; the size survives a reload and shows on a second device", async ({ browser }) => {
  const { page, editor } = await withTask(browser);
  await description(editor).click();
  await sendFiles(description(editor), "paste", [{ name: "wide.png", type: "image/png", png: [1000, 600] }]);
  const image = images(editor);
  await expect(image).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  const width = () => image.evaluate((n) => (n as HTMLElement).style.width);
  expect(await width()).toBe(""); // the default size

  // A drag of the right handle to the left: a width in per cent, snapped to 5.
  await image.locator("img").click();
  const handle = image.locator(".att-handle-right");
  await expect(handle).toBeVisible();
  const h = (await handle.boundingBox())!;
  const column = await image.evaluate((n) => n.parentElement!.clientWidth);
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + h.width / 2 - column * 0.35, h.y + h.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(width).toMatch(/^\d+%$/);
  const dragged = parseInt(await width(), 10);
  expect(dragged % 5).toBe(0);
  expect(dragged).toBeGreaterThanOrEqual(20);
  expect(dragged).toBeLessThan(100);

  // Kept: the description is written when the editor closes; a reload reads it back.
  await page.keyboard.press("Escape");
  await expect(description(editor)).toHaveCount(0);
  await page.reload();
  const back = await openFull(page, "Pack");
  await expect.poll(() => images(back).evaluate((n) => (n as HTMLElement).style.width)).toBe(`${dragged}%`);

  // The same from "⋯": Small is 33 %.
  await images(back).locator("img").click();
  await images(back).getByRole("button", { name: "Image size" }).click();
  await images(back).getByRole("menuitem", { name: "Small" }).click();
  await expect.poll(() => images(back).evaluate((n) => (n as HTMLElement).style.width)).toBe("33%");
  await page.keyboard.press("Escape");
  await expect(description(back)).toHaveCount(0);

  const other = await secondDevice(browser, page, "Pack");
  await expect.poll(() => images(other.editor).evaluate((n) => (n as HTMLElement).style.width)).toBe("33%");
  await other.context.close();
  await page.context().close();
});

test("under a small quota a 2 MB paste is refused with a notice and inserts nothing", async ({ browser }) => {
  const { page, editor } = await withTask(browser, "Pack", { quota: "1MB" });
  await description(editor).click();
  await sendFiles(description(editor), "paste", [{ name: "big.bin", type: "application/octet-stream", random: 2 * 1024 * 1024 }]);
  await expect(page.getByText(/^Not enough space/)).toBeVisible();
  await expect(files(editor)).toHaveCount(0);
  await expect(images(editor)).toHaveCount(0);

  // A file that fits still goes in.
  await sendFiles(description(editor), "paste", [{ name: "small.bin", type: "application/octet-stream", random: 100 * 1024 }]);
  await expect(files(editor)).toHaveCount(1);
  await expect(files(editor)).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  await page.context().close();
});

test("removing a file frees its space: the Storage section's usage drops", async ({ browser }) => {
  const { page, editor } = await withTask(browser);
  await description(editor).click();
  await sendFiles(description(editor), "paste", [{ name: "data.bin", type: "application/octet-stream", random: 600 * 1024 }]);
  await expect(files(editor)).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  const used = async () => (await (await page.request.get("/api/attachments/usage")).json()) as { used: number; quota: number };
  await expect.poll(async () => (await used()).used, { timeout: 10_000 }).toBe(600 * 1024);

  await page.keyboard.press("Escape"); // writes the description, closes the editor
  await openSettings(page, "Storage");
  await expect(page.getByText("600 KB of 1 GB used")).toBeVisible();
  await page.keyboard.press("Escape"); // closes the settings

  const back = await openFull(page, "Pack");
  await select(files(back));
  await page.keyboard.press("Backspace");
  await expect(files(back)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await used()).used, { timeout: 10_000 }).toBe(0);

  await openSettings(page, "Storage");
  await expect(page.getByText("0 B of 1 GB used")).toBeVisible();
  await page.context().close();
});

test("trash keeps the files, restore brings the task back, Delete forever removes the objects from the store", async ({ browser }) => {
  const { page, editor, workspaceId } = await withTask(browser);
  await description(editor).click();
  await sendFiles(description(editor), "paste", [{ name: "shot.png", type: "image/png", png: [300, 200] }]);
  await expect(images(editor)).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  expect(await storedIds(workspaceId)).toHaveLength(1);
  await page.keyboard.press("Escape");
  await expect(description(editor)).toHaveCount(0);

  const row = () => page.getByRole("complementary", { name: "Lists" }).locator("[data-task-id]").filter({ hasText: "Pack" });
  const trash = async () => {
    await expect(row()).toBeVisible();
    await row().getByRole("button", { name: /^Pack/ }).first().focus();
    await pressKeys(page, ["Delete"]);
    await expect(row()).toHaveCount(0);
    await page.locator("body").click({ position: { x: 1, y: 300 } });
    await openTrash(page);
  };

  // In the trash the objects stay; Restore brings the task back with its picture.
  await trash();
  await trashEntry(page, "“Pack”").getByRole("button", { name: /^Restore / }).click();
  await trashPanel(page).getByRole("button", { name: "Close trash" }).click();
  await expect(row()).toBeVisible();
  const back = await openFull(page, "Pack");
  await expect(images(back)).toHaveAttribute("data-state", "ready");
  await expect.poll(() => images(back).locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  expect(await storedIds(workspaceId)).toHaveLength(1);
  await page.keyboard.press("Escape");

  // Delete forever: the stand-in holds nothing under the attachment's prefix within seconds.
  const before = await keysUnder(`ws/${workspaceId}/`);
  expect(before.length).toBeGreaterThan(0);
  await trash();
  await trashEntry(page, "“Pack”").getByRole("button", { name: /^Delete .* forever$/ }).click();
  await page.getByRole("dialog", { name: "Delete “Pack” forever?" }).getByRole("button", { name: "Delete forever" }).click();
  await expect(trashPanel(page).getByText("Trash is empty")).toBeVisible();
  await expect.poll(() => keysUnder(`ws/${workspaceId}/`), { timeout: 5_000, intervals: [250] }).toEqual([]);
  await page.context().close();
});

// Protocol 7 (list covers) raised the floor again: a version-6 client is refused like a version-3 one.
test("a client of protocol 3, 4, 5 or 6 is told to upgrade, by the HTTP sync endpoint", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const url = `/sync/bootstrap?ws=${workspaceId}`;
  for (const headers of [{ "X-TP-Protocol": "3" }, { "X-TP-Protocol": "4" }, { "X-TP-Protocol": "5" }, { "X-TP-Protocol": "6" }, {} as Record<string, string>]) {
    const old = await page.request.get(url, { headers });
    expect(old.status()).toBe(426);
    expect(await old.json()).toEqual({ error: "upgrade_required", min: 7 });
  }
  expect((await page.request.get(url, { headers: { "X-TP-Protocol": "7" } })).status()).toBe(200);
  await page.context().close();
});
