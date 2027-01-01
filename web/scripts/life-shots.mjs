// Pictures of the life pages on a running dev stand, for looking at a theme, an hour, a page or a language:
//
//   node scripts/life-shots.mjs --out /tmp/shots --theme midnight,neon --page today,money --hour 8,14,22 [--phone] [--full] [--lang ru] [--clip hero]
//
// `--fill` writes the example planner into the dev account once. The stand is TP_STAND (http://localhost:5570); the
// session is the dev account's (ADR 0087), read from server/.env.local of TP_ENV_FILE and never printed, or TP_SESSION
// (`worker dev-session`), for an account with nothing in it.
import { mkdirSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const { values: o } = parseArgs({
  options: {
    out: { type: "string", default: "/tmp/life-shots" },
    theme: { type: "string", default: "light" },
    page: { type: "string", default: "today" },
    hour: { type: "string", default: "" },
    lang: { type: "string", default: "en" },
    size: { type: "string", default: "1440x900" },
    clip: { type: "string", default: "" },
    phone: { type: "boolean", default: false },
    full: { type: "boolean", default: false },
    fill: { type: "boolean", default: false },
  },
});
const stand = process.env.TP_STAND ?? "http://localhost:5570";
const env = readFileSync(process.env.TP_ENV_FILE ?? new URL("../../server/.env.local", import.meta.url), "utf8");
const token = process.env.TP_SESSION ?? env.match(/^TP_DEV_ACCOUNT_TOKEN=["']?([^"'\n]+)/m)?.[1];
if (!token) throw new Error("no TP_DEV_ACCOUNT_TOKEN in the env file");
mkdirSync(o.out, { recursive: true });

const [width, height] = o.phone ? [390, 844] : o.size.split("x").map(Number);
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: o.phone ? 2 : 1, hasTouch: o.phone, isMobile: o.phone, colorScheme: "light", reducedMotion: "no-preference" });
await context.addCookies([{ name: "tp_session", value: token, domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);
await context.addInitScript((lang) => localStorage.setItem("tp.lang", lang), o.lang);
const page = await context.newPage();
page.on("pageerror", (error) => console.error("page error:", error.message));
const lists = (text) => text.split(",").filter(Boolean);

let first = true;
for (const name of lists(o.page)) {
  // A start without a fragment opens the page used last; the calendar is asked for by name.
  await page.goto(`${stand}/app/${{ calendar: "#calendar", reset: "checkin" }[name] ?? name}`);
  if (name !== "calendar") await page.locator("main.pp .page").waitFor({ timeout: 30_000 });
  else await page.locator('[data-testid="shell"]').waitFor();
  if (first && o.fill) {
    await page.evaluate(async () => {
      const { planner, loadSample, engine, commands } = globalThis.tpLife;
      const { sampleStateIn } = await import("/src/lib/life/domain/sample-state.ts");
      const { doneTasks: _own, ...sample } = sampleStateIn(new Date(), await loadSample("en"));
      planner.set(sample);
      // Its goals are todopia's own, their steps the calendar's tasks (ADR 0100).
      const add = (fields) => commands.run("goal.create", { id: fields.id, fields: { prefix: "", unit: "", startValue: 0, targetValue: 1, startDate: new Date().toISOString().slice(0, 10), milestones: [], measure: 0, ...fields, id: undefined }, ...(fields.now && { firstCheckin: { date: new Date().toISOString().slice(0, 10), value: fields.now } }) });
      const listId = [...engine.lists.values()].find((list) => list.kind === 1)?.id;
      const studio = crypto.randomUUID();
      await add({ id: studio, title: "Open my own studio", why: "A door with my name on it", area: "work", color: "blue", deadline: "2027-09-30", measure: 1 });
      await add({ id: crypto.randomUUID(), title: "Swim 100 km", why: "One lap at a time, all year", area: "body", color: "orange", deadline: "2027-12-31", unit: "km", targetValue: 100, now: 38 });
      await add({ id: crypto.randomUUID(), title: "Six weeks of breathing room", why: "So a slow month is only a slow month", area: "money", color: "green", deadline: "2027-08-31", prefix: "$", targetValue: 4200, now: 2650 });
      await new Promise((resolve) => setTimeout(resolve, 500));
      ["Pick the neighbourhood", "Save the deposit", "View five spaces", "Sign the lease", "Throw a party"].forEach((title, index) => {
        const id = crypto.randomUUID();
        commands.run("task.create", { id, title, listId, goalId: studio });
        if (index < 2) commands.run("task.toggleDone", { id });
      });
      // Its notes are todopia's own too (ADR 0102).
      for (const [title, text, pinned] of [
        ["Kyoto shortlist", "- Philosopher’s Path before eight\n- Nishiki Market, hungry\n- One night in a ryokan"],
        ["Things Mum said", "You can start again at four in the afternoon. The day does not mind."],
        ["Songs to learn", "1. Blackbird\n2. Dust in the Wind\n3. The one Theo hums"],
        ["Dinner that always works", "Roast tomatoes, white beans, a lot of olive oil. Bread. **Do not skip the lemon.**", true],
        ["Studio wish list", "- North light\n- A sink big enough for brushes\n- Neighbours who like music\n- Under 40 minutes by bike", true],
      ]) {
        commands.run("note.create", { title, text });
        const made = [...engine.tasks.values()].findLast((task) => task.title === title && task.status === 4);
        if (pinned && made) commands.run("note.togglePin", { id: made.id });
      }
    });
    await page.waitForTimeout(2500);
  }
  first = false;
  for (const theme of lists(o.theme)) {
    await page.evaluate((id) => globalThis.tpPreviewTheme(id), theme);
    await page.waitForFunction((id) => document.documentElement.dataset.theme === id, theme);
    // The picture runs through its sunrise first, and takes no hour before that.
    if (name === "today" && o.hour) await page.waitForTimeout(1800);
    const hours = name === "today" && o.hour ? lists(o.hour) : [""];
    // The slider stands there only for somebody who keeps an hour of their own.
    if (hours[0]) await page.evaluate(() => globalThis.tpLife.planner.set(() => ({ live: false })));
    for (const hour of hours) {
      if (hour) {
        await page.locator(".scrub input").evaluate((input, value) => {
          input.value = value;
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }, hour);
      }
      await page.waitForTimeout(hour ? 2600 : 1600);
      const file = `${o.out}/${[name, theme, hour && `h${hour}`, o.phone && "phone", o.lang !== "en" && o.lang].filter(Boolean).join("-")}.png`;
      if (o.clip) await page.locator(`.${o.clip}`).first().screenshot({ path: file });
      else if (o.full) {
        // The page scrolls inside the shell: a window as tall as the page shows all of it.
        const tall = await page.locator("main.pp").evaluate((main) => main.scrollHeight + (innerHeight - main.clientHeight)).catch(() => height);
        await page.setViewportSize({ width, height: Math.min(6000, Math.max(height, tall)) });
        await page.waitForTimeout(400);
        await page.screenshot({ path: file });
        await page.setViewportSize({ width, height });
      } else await page.screenshot({ path: file });
      console.log(file);
    }
  }
}
await browser.close();
