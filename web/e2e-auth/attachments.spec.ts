import { expect, test } from "@playwright/test";
import { description, expectPlays, expectVoicePlays, files, images, recordVoice, secondDevice, sendFiles, slowStore, storedIds, voices, withTask } from "./attachments-helpers";
import { fullEditor } from "./session";

// Attachments through the real app, server and S3 stand-in (M5d spec §11.1), the part that runs in Chromium and in
// WebKit (`auth-webkit`): a pasted screenshot is visible before it is stored (`data-state` uploading → ready) and
// reaches a second device, the viewer opens the original, a voice note plays on a second device. The rest is
// `attachments-store.spec.ts` (Chromium).

test("a pasted screenshot is visible at once, uploads, becomes ready and shows on a second device", async ({ browser }) => {
  const { page, editor, workspaceId } = await withTask(browser);
  await slowStore(page);
  await description(editor).click();
  await sendFiles(description(editor), "paste", [{ name: "screenshot.png", type: "image/png", png: [640, 400] }]);

  const image = images(editor);
  await expect(image).toHaveCount(1);
  // Visible before it is stored: painted from the pasted file while the PUT is still held back.
  await expect(image.locator("img")).toBeVisible();
  await expect(image).toHaveAttribute("data-state", /^(local|uploading)$/);
  await expect(image).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  expect(await image.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(640);
  expect(await storedIds(workspaceId)).toHaveLength(1);

  const second = await secondDevice(browser, page, "Pack");
  const there = images(second.editor);
  await expect(there).toHaveCount(1);
  await expect(there).toHaveAttribute("data-state", "ready");
  await expect(there.locator("img")).toBeVisible();
  await expect.poll(() => there.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await second.context.close();
  await page.context().close();
});

test("the viewer opens the picture, swaps to the original, walks the images and closes with Escape", async ({ browser }) => {
  const { page, editor } = await withTask(browser);
  await description(editor).click();
  await sendFiles(description(editor), "paste", [
    { name: "first.png", type: "image/png", png: [800, 500] },
    { name: "second.png", type: "image/png", png: [500, 800] },
  ]);
  await expect(images(editor)).toHaveCount(2);
  await expect(images(editor).nth(0)).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  await expect(images(editor).nth(1)).toHaveAttribute("data-state", "ready", { timeout: 20_000 });

  await images(editor).nth(0).locator("img").click();
  await images(editor).nth(0).getByRole("button", { name: "Open", exact: true }).click();
  const viewer = page.locator("[data-att-viewer]");
  await expect(viewer).toBeVisible();
  const picture = viewer.locator("img");
  // The original is served by the app's own URL (a 302 to a short-lived link to the stand-in) and swaps in once loaded.
  await expect(picture).toHaveAttribute("src", /\/api\/attachments\/[0-9a-f-]{36}\/original$/);
  await expect.poll(() => picture.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(800);
  await expect(viewer.getByText("1 / 2")).toBeVisible();

  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByText("2 / 2")).toBeVisible();
  await expect.poll(() => picture.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(500);

  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(fullEditor(page)).toBeVisible(); // Escape closed the viewer only
  await page.context().close();
});

test("a recorded voice note is a player, uploads and plays on a second device", async ({ browser }) => {
  const { page, editor } = await withTask(browser, "Pack", { mic: true });
  await recordVoice(page, editor);
  await expectVoicePlays(browser, page, "Pack");
  await page.context().close();
});

test("a dropped audio file is a player with its length that uploads and plays; one that cannot be read is a file card", async ({ browser }) => {
  const { page, editor } = await withTask(browser);
  await description(editor).click();
  await sendFiles(description(editor), "drop", [
    { name: "tone.wav", type: "audio/wav", wav: 1.5 },
    { name: "broken.mp3", type: "audio/mpeg", text: "this is not audio" },
  ]);

  // The audio file: audio with the probed duration (the server takes audio only with one), a player, ready.
  const tone = voices(editor);
  await expect(tone).toHaveCount(1);
  await expect(tone).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  await expect(tone.getByRole("button", { name: "Voice note, 2 seconds" })).toBeVisible();
  await expectPlays(browser, page, tone.locator(".att-play"));

  // The unreadable one: a file card with its name and size, uploaded, no "Upload failed".
  const card = files(editor).filter({ hasNot: page.locator(".att-pill") });
  await expect(card).toHaveCount(1);
  await expect(card.getByRole("button", { name: /^broken\.mp3, 17 B, MP3$/ })).toBeVisible();
  await expect(card).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  await expect(page.getByText("Upload failed")).toHaveCount(0);
  await page.context().close();
});
