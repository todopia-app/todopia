import { expect, test, type Page } from "@playwright/test";
import { sped } from "./clock";

// The live demo (ADR 0042): the real shell at /app/demo on a local engine — no account, no network, no device storage.

const calendar = (page: Page) => page.getByRole("region", { name: "Calendar" });
const card = (page: Page, title: string) => calendar(page).locator(".card").filter({ hasText: title });
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const todayIso = (page: Page) => page.evaluate(() => new Date().toLocaleDateString("sv"));

const DEVICE = {
  "tp.theme": JSON.stringify({ theme: "midnight", light: "light", dark: "dark", bg: {} }),
  "tp.calendar": '{"view":"day"}',
  "tp.sidebar": '{"hidden":true}',
  "tp.palette.recent": '[{"type":"command","id":"calendar.today"}]',
};

/**
 * Scrolls the lists panel to its end, where Family & friends is: the panel renders only the rows near its view, and how
 * many rows stand above depends on the hour (done tasks are hidden), so the list's rows may not be rendered yet.
 */
async function toFamilyList(page: Page) {
  await page.getByRole("complementary", { name: "Lists" }).evaluate((el) => {
    const scroller = [...el.querySelectorAll<HTMLElement>("*")].find((e) => e.scrollHeight > e.clientHeight + 1 && getComputedStyle(e).overflowY !== "visible");
    scroller?.scrollTo(0, scroller.scrollHeight);
  });
}

/** Opens the demo, collecting every request to the API or the sync endpoints. */
async function openDemo(page: Page, hash = "") {
  const server: string[] = [];
  page.on("request", (r) => {
    const p = new URL(r.url()).pathname;
    // The visit counter (`/api/e`, funnel analytics spec §5.3) is the one call a demo makes: it carries no user data.
    if ((p.startsWith("/api") || p.startsWith("/sync")) && p !== "/api/e") server.push(p);
  });
  await page.goto(`/app/demo${hash}`);
  await expect(card(page, "Team meeting")).toBeVisible();
  return server;
}

/** A JPEG's pixel size, from its frame header (the SOF0 or SOF2 segment). */
function jpegSize(jpeg: Buffer) {
  for (let i = 2; i + 9 < jpeg.length; i += 2 + jpeg.readUInt16BE(i + 2)) {
    if (jpeg[i + 1] === 0xc0 || jpeg[i + 1] === 0xc2) return { width: jpeg.readUInt16BE(i + 7), height: jpeg.readUInt16BE(i + 5) };
  }
  throw new Error("no JPEG frame header");
}

// LinkedIn and X read the HTML only, run no script: the preview of a shared demo link comes from the shell's own tags.
test("a shared demo link has a preview: Open Graph and Twitter card tags in the served HTML", async ({ request }) => {
  const res = await request.get("/app/demo?utm_source=x", { headers: { accept: "text/html" } });
  const html = await res.text();
  const meta = (name: string) => new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`).exec(html)?.[1];

  expect(meta("og:type")).toBe("website");
  expect(meta("og:site_name")).toBe("todopia");
  expect(meta("og:title")).toBeTruthy();
  expect(meta("og:description")).toBeTruthy();
  expect(meta("og:image:alt")).toBeTruthy();
  expect(meta("twitter:card")).toBe("summary_large_image");
  expect(meta("twitter:image")).toBe(meta("og:image"));
  // Every /app path is this one file: a fixed og:url would make them all the demo and drop a shared link's UTM query.
  expect(meta("og:url")).toBeUndefined();

  // Scrapers want an absolute image URL; its file ships with this build, at the size the tags declare.
  const image = new URL(meta("og:image") ?? "about:blank");
  expect(image.href).toBe("https://todopia.app/landing/og-demo.jpg");
  const file = await request.get(image.pathname);
  expect(file.headers()["content-type"]).toBe("image/jpeg");
  expect(jpegSize(await file.body())).toEqual({ width: Number(meta("og:image:width")), height: Number(meta("og:image:height")) });
});

test("the demo opens without an account and never calls the server", async ({ page }) => {
  await page.clock.install();
  const server = await openDemo(page);
  await expect(page.getByRole("link", { name: "Sign up free" })).toHaveAttribute("href", "/app/signup");
  await expect(page.getByRole("link", { name: "Sign up free" })).toHaveAttribute("target", "_top");
  await expect(page.getByText("Not saved on this device")).toHaveCount(0);
  await page.clock.runFor(10_000);
  expect(server).toEqual([]);
});

test("the description's editor loads at the visitor's first input, not for who only watches", async ({ page }) => {
  const editor: string[] = [];
  page.on("request", (r) => {
    if (/\/assets\/editor-[^/]+\.js/.test(r.url())) editor.push(r.url());
  });
  await openDemo(page);
  await page.waitForLoadState("networkidle");
  expect(editor).toEqual([]);
  await page.mouse.move(600, 400);
  await expect.poll(() => editor.length).toBeGreaterThan(0);
});

test("on a phone the demo's Sign up fits the bar", async ({ page }) => {
  // The dry run of 2026-12-10 found "Sign up free" clipped at 375 px: a phone's bar also holds the Pane switch.
  for (const width of [360, 375]) {
    await page.setViewportSize({ width, height: 780 });
    await page.goto("/app/demo");
    // A phone opens on the calendar, as a visitor from a video expects (owner 2026-12-23).
    await expect(page.locator("[data-lists-handle]")).toHaveAccessibleName(/^Show the lists/);
    const signup = page.getByRole("link", { name: "Sign up", exact: true });
    await expect(signup).toHaveAttribute("href", "/app/signup");
    expect(await page.locator("header.bar").evaluate((bar) => bar.scrollWidth <= bar.clientWidth)).toBe(true);
    const box = await signup.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  }
});

test("the demo opens on the week from Monday, as many days as stay readable, today in view", async ({ page }) => {
  await openDemo(page);
  const today = await todayIso(page);
  // 1280 px: the lists (320) and the hour gutter (64) leave four days of at least 180 px (app/demo/view.ts). They
  // start on the week's Monday while today is among them, else today is the right edge.
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay() || 7;
  const left = weekday <= 4 ? addDays(today, 1 - weekday) : addDays(today, -3);
  // The days inside the calendar's scroller (the ribbon renders a buffer of days on both sides, out of view).
  const days = await calendar(page).locator(".day[data-date]").evaluateAll((els) => {
    const box = (els[0]!.closest(".ribbon") ?? els[0]!.parentElement!).getBoundingClientRect();
    return els
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.left >= box.left - 1 && r.right <= box.right + 1;
      })
      .map((el) => (el as HTMLElement).dataset.date);
  });
  expect(days).toEqual([left, addDays(left, 1), addDays(left, 2), addDays(left, 3)]);
  await expect(page.getByRole("button", { name: /4 days/ })).toBeVisible();
});

test("drawing on an empty slot creates a task", async ({ page }) => {
  await openDemo(page);
  // A free stretch on screen in any shown day: no card and no calendar event (the demo's story fills today and its Work
  // calendar the weekdays; a press on an event opens it, it draws nothing) under the start nor 60 px below it.
  const spot = await calendar(page).evaluate((region, viewBottom) => {
    for (const day of region.querySelectorAll<HTMLElement>(".day[data-date]")) {
      // The point must hit this day's own grid (not a neighbour scrolled half out, the sidebar, a card or an event).
      const free = (x: number, y: number) => {
        const el = document.elementFromPoint(x, y);
        return el !== null && day.contains(el) && !el.closest(".card, [data-event-id]");
      };
      const r = day.getBoundingClientRect();
      const x = r.left + r.width / 2;
      if (r.width === 0 || x <= 0 || x >= window.innerWidth) continue;
      const top = Math.max(r.top, 160);
      const bottom = Math.min(r.bottom, viewBottom);
      for (let y = bottom - 80; y > top + 40; y -= 12) if (free(x, y) && free(x, y + 30) && free(x, y + 60)) return { x, y };
    }
    return null;
  }, page.viewportSize()!.height);
  expect(spot).not.toBeNull();
  const { x, y } = spot!;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 10);
  await page.mouse.move(x, y + 60, { steps: 6 });
  await page.mouse.up();
  const draft = calendar(page).locator(".draft input");
  await expect(draft).toBeFocused();
  await page.keyboard.type("Drawn in the demo");
  await page.keyboard.press("Enter");
  await expect(card(page, "Drawn in the demo")).toBeVisible();
});

test("the demo shows notes, subtasks and covers; closed subtasks sit under their parent", async ({ page }) => {
  await openDemo(page);
  const lists = page.getByRole("complementary", { name: "Lists" });
  await toFamilyList(page);
  // "Gift for Mom" has no date, so it never closes with the clock: its done subtask sits under it.
  await expect(lists.getByRole("button", { name: "Ask Dad for ideas", exact: true })).toBeVisible();
  await expect(lists.getByRole("checkbox", { name: "Mark Ask Dad for ideas as not done" })).toBeChecked();
  await card(page, "Lunch outside").click();
  const editor = page.locator("[role=dialog]").filter({ has: page.getByRole("textbox", { name: "Task title" }) });
  await expect(editor.getByText("No laptop.")).toBeVisible();
  await expect(calendar(page).locator(".card.cover").first()).toBeVisible();
});

test("deleting a task with subtasks in the demo takes its subtasks along; Undo brings them back", async ({ page }) => {
  await openDemo(page);
  const lists = page.getByRole("complementary", { name: "Lists" });
  await toFamilyList(page);
  const row = (title: string) => lists.getByRole("button", { name: title, exact: true });
  // A task without a date (it never closes with the clock), so its subtasks have rows at any hour.
  const subtasks = ["Ask Dad for ideas", "Order by Friday"];
  await expect(row("Gift for Mom")).toBeVisible();
  for (const s of subtasks) await expect(row(s)).toBeVisible();
  await row("Gift for Mom").hover();
  await lists.getByRole("button", { name: "Delete Gift for Mom" }).click();
  await expect(row("Gift for Mom")).toHaveCount(0);
  for (const s of subtasks) await expect(row(s)).toHaveCount(0);

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(row("Gift for Mom")).toBeVisible();
  for (const s of subtasks) await expect(row(s)).toBeVisible();
});

test("a theme in the hash repaints the demo without a reload; a reload stays in the demo", async ({ page }) => {
  await openDemo(page);
  await page.keyboard.press("c");
  // The new task's draft takes the focus first: typing before it lands would type into nothing.
  await expect(page.locator("input:focus, textarea:focus")).toHaveCount(1);
  await page.keyboard.type("Kept across themes");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Kept across themes").first()).toBeVisible();
  await page.evaluate(() => ((window as unknown as { marker: number }).marker = 1));
  await page.evaluate(() => (location.hash = "#theme=paper"));
  await expect(page.locator("html")).toHaveAttribute("data-theme", "paper");
  expect(await page.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(1);
  await expect(page.getByText("Kept across themes").first()).toBeVisible();

  await page.reload();
  await expect(page).toHaveURL(/\/app\/demo(#.*)?$/);
  await expect(card(page, "Team meeting")).toBeVisible();
  await expect(page.getByText("Kept across themes")).toHaveCount(0);
});

// Hide the night (spec 2026-11-30 §8 case 29): the demo's settings row is in memory, so the preference works there
// without the server: ⌘K folds the default night (23:00–07:00, two strips) and unfolds it again.
test("⌘K Hide night hours folds the demo's night in memory, without the server", async ({ page }) => {
  const server = await openDemo(page);
  const body = calendar(page).locator(".ribbon .body");
  const collapsed = /(^|\s)night(\s|$)/;
  const palette = page.locator('[data-overlay="palette"]');
  // The app's ⌘ / Ctrl follows the platform the page reports (this project's device is a Windows Chrome), not the host.
  const mod = await page.evaluate(() => {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    return /^(mac|iphone|ipad)/i.test(nav.userAgentData?.platform || nav.platform || "") ? "Meta" : "Control";
  });
  const run = async (title: string) => {
    await page.keyboard.press(`${mod}+k`);
    await palette.getByRole("combobox", { name: "Search or run a command" }).fill(title);
    await palette.getByRole("option", { name: new RegExp(`^${title}`) }).click();
    await expect(palette).toHaveCount(0);
  };
  // The demo opens with its night hidden.
  await expect(body).toHaveClass(collapsed);
  await run("Show night hours");
  await expect(body).not.toHaveClass(collapsed);
  await run("Hide night hours");
  await expect(body).toHaveClass(collapsed);
  await expect(calendar(page).locator("[data-night-strip]")).toHaveCount(2);
  await expect(calendar(page).getByRole("button", { name: /^Show night hours, / })).toBeVisible();
  await run("Show night hours");
  await expect(body).not.toHaveClass(collapsed);
  await expect(calendar(page).locator("[data-night-strip]")).toHaveCount(0);
  expect(server).toEqual([]);
});

test("the theme in the start URL applies at once", async ({ page }) => {
  await openDemo(page, "#theme=blossom");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "blossom");
});

test("a real account's device data is untouched by a demo session", async ({ page }) => {
  await page.addInitScript((device) => {
    for (const [k, v] of Object.entries(device)) localStorage.setItem(k, v);
  }, DEVICE);
  await openDemo(page);
  await page.keyboard.press("w");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("today");
  await page.keyboard.press("Enter");
  await page.evaluate(() => (location.hash = "#theme=paper"));
  await expect(page.locator("html")).toHaveAttribute("data-theme", "paper");
  const after = await page.evaluate((keys) => Object.fromEntries(keys.map((k) => [k, localStorage.getItem(k)])), Object.keys(DEVICE));
  expect(after).toEqual(DEVICE);
  const dbs = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
  expect(dbs).not.toContain("todopia");
  expect(dbs).not.toContain("todopia-blobs");
});

const imported = async (p: Page) => {
  await expect(card(p, "Team meeting")).toBeVisible();
  await expect(p.getByRole("button", { name: "Deep work, phone off" }).first()).toBeVisible();
  await expect(p.getByRole("dialog")).toHaveCount(0);
};

// The scenes of the landing's Features (`src/app/demo/scenes`): each plays to its end in the app as it is. A change of the app
// that moves what a scene presses fails here.
for (const [scene, left] of Object.entries({
  plan: async (p: Page) => {
    await expect(card(p, "Start my side project")).toBeVisible();
    await expect(calendar(p).getByRole("checkbox", { name: "Mark Lunch outside as not done" })).toBeChecked();
  },
  covers: (p: Page) => expect(card(p, "Pizza with old friends")).toHaveClass(/\bcover\b/),
  weather: (p: Page) => expect(card(p, "Walk without my phone")).toContainText("14:45"),
  goals: (p: Page) => expect(p.getByRole("checkbox", { name: 'Mark Finish "Deep Work" ch. 4 as not done' }).first()).toBeVisible(),
  tasks: (p: Page) => expect(p.getByRole("dialog").getByRole("checkbox", { name: "Complete Day trip to Sintra" })).toBeVisible(),
  shortcuts: async (p: Page) => {
    await expect(card(p, "Lunch outside")).toBeVisible();
    await expect(p.locator("html")).toHaveAttribute("data-theme", "christmas");
  },
  google: (p: Page) => expect(calendar(p).getByText("School concert")).toBeVisible(),
  // What the preview counted is what came in, and the settings are closed over it.
  ticktick: imported,
  todoist: async (p: Page) => {
    await imported(p);
    // Its files hold no completed task.
    await expect(calendar(p).getByRole("checkbox", { checked: true })).toHaveCount(0);
  },
})) {
  test(`the ${scene} scene plays to its end, with nothing sent to the server`, async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width: 1200, height: 750 });
    const errors: string[] = [];
    const server: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("request", (r) => /\/(api|sync)\b/.test(new URL(r.url()).pathname) && server.push(r.url()));
    await page.addInitScript(() => {
      const heard = ((window as unknown as { heard: string[] }).heard = []) as string[];
      addEventListener("message", (e) => heard.push(...Object.keys((e.data ?? {}) as object)));
    });
    const said = (what: string) => page.evaluate((w) => (window as unknown as { heard: string[] }).heard.includes(w), what);
    await page.goto(`/app/demo#scene=${scene}`);
    await expect.poll(() => said("ready"), { timeout: 15_000 }).toBe(true);
    await page.evaluate(() => postMessage("play", location.origin));
    await sped(page, () => said("done"));
    await left(page);
    expect(errors).toEqual([]);
    expect(server).toEqual([]);
  });
}

// Today playing by itself on the first screen of chillplanner.com (`src/app/demo/day`): Today alone in a frame, on the same stage.
for (const [device, size] of Object.entries({ phone: { width: 390, height: 640 }, laptop: { width: 1440, height: 960 } })) {
  test(`the day in Today plays to its end on a ${device}, with nothing sent to the server and nothing kept`, async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize(size);
    const errors: string[] = [];
    const server: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("request", (r) => /^\/(api|sync)\b/.test(new URL(r.url()).pathname) && server.push(r.url()));
    await page.addInitScript(() => {
      const heard = ((window as unknown as { heard: string[] }).heard = []) as string[];
      addEventListener("message", (e) => heard.push(...Object.keys((e.data ?? {}) as object)));
    });
    const said = (what: string) => page.evaluate((w) => (window as unknown as { heard: string[] }).heard.includes(w), what);
    await page.goto("/chill/day/#lang=ru&theme=ann");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "ann");
    await sped(page, () => said("ready"));
    await page.evaluate(() => postMessage("play", location.origin));
    await sped(page, () => said("done"));
    // The mood is picked, both habits are ticked, and it is evening: the greeting says so in the page's language.
    await expect(page.getByRole("button", { name: "Хорошо", exact: true })).toHaveAttribute("aria-pressed", "true");
    for (const habit of ["Тренировка", "Написать близким"]) await expect(page.getByRole("button", { name: habit, exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("вечера");
    expect(errors).toEqual([]);
    expect(server).toEqual([]);
    expect(await page.evaluate(async () => [localStorage.length, sessionStorage.length, (await indexedDB.databases()).length])).toEqual([0, 0, 0]);
  });
}
