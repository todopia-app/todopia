// Turns the goals the life pages once kept for themselves (`life_record`, before ADR 0100) into todopia's goals, their steps
// into tasks of the Inbox, on a development stand (Vite, whose pages expose `tpLife`):
//
//   TP_STAND=http://localhost:5570 node scripts/goals-to-todopia.mjs            says what it would do
//   TP_STAND=http://localhost:5570 node scripts/goals-to-todopia.mjs --write    does it
//
// Every change is the app's own command, as the account of the session (TP_SESSION, else the dev account's of
// TP_ENV_FILE; never printed). A goal keeps its record's id, so a second run makes none twice; a record goes only once its
// goal is there. The server must know the goal's new fields (migration 00066). A deadline in words stays with the reason.
import { readFileSync } from "node:fs";
import { chromium } from "playwright";

const stand = process.env.TP_STAND ?? "http://localhost:5570";
const env = readFileSync(process.env.TP_ENV_FILE ?? new URL("../../server/.env.local", import.meta.url), "utf8");
const token = process.env.TP_SESSION ?? env.match(/^TP_DEV_ACCOUNT_TOKEN=["']?([^"'\n]+)/m)?.[1];
if (!token) throw new Error("no TP_DEV_ACCOUNT_TOKEN in the env file");

const browser = await chromium.launch();
const context = await browser.newContext();
await context.addCookies([{ name: "tp_session", value: token, domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);
const page = await context.newPage();
page.on("pageerror", (error) => console.error("page error:", error.message));
await page.goto(`${stand}/app/goals`);
await page.locator("main.pp .page").waitFor({ timeout: 60_000 });
await page.waitForFunction(() => globalThis.tpLife?.engine.status === "synced", undefined, { timeout: 60_000 });
await page.waitForTimeout(1500);

const said = await page.evaluate(async (write) => {
  const { engine, commands } = globalThis.tpLife;
  const { purgeRecord } = await import("/src/lib/life/mutations.ts");
  const { uuidv7 } = await import("/src/lib/core/id.ts");
  const HUES = { body: "orange", mind: "purple", work: "blue", money: "green", home: "amber", social: "pink", growth: "blue" };
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const today = new Date().toLocaleDateString("sv");
  const inbox = [...engine.lists.values()].find((list) => list.kind === 1)?.id;
  if (!inbox) throw new Error("no Inbox");
  const ran = async (outcome) => {
    const result = await outcome;
    return result === "ran" || result?.ok === true;
  };
  const lines = [];
  for (const record of [...engine.lifeRecords.values()].filter((one) => one.collection === "goals")) {
    const old = JSON.parse(record.data);
    const [, month, year] = /^([A-Z][a-z]{2}) (\d{4})$/.exec(old.by ?? "") ?? [];
    // The last day of the month; one that is over is no deadline.
    const end = month && MONTHS.includes(month) ? new Date(Date.UTC(Number(year), MONTHS.indexOf(month) + 1, 0)).toISOString().slice(0, 10) : "";
    const why = [old.why === "Because I want to." ? "" : (old.why ?? ""), end || !old.by ? "" : `(${old.by})`].filter(Boolean).join(" ").slice(0, 500);
    const bySteps = Array.isArray(old.steps);
    const money = ["$", "€", "£", "₽"].includes(old.unit);
    const target = Number(old.goal) > 0 ? Number(old.goal) : 1;
    const fields = {
      title: (old.t || "—").slice(0, 200),
      why,
      area: old.area in HUES ? old.area : "",
      color: HUES[old.area] ?? "blue",
      deadline: end > today ? end : "",
      startDate: today,
      milestones: [],
      measure: bySteps ? 1 : 0,
      prefix: !bySteps && money ? old.unit : "",
      unit: bySteps || money ? "" : (old.unit ?? "").slice(0, 24),
      startValue: 0,
      targetValue: bySteps ? 1 : target,
    };
    lines.push(`${fields.title}: ${bySteps ? `${old.steps.length} steps` : `${old.val ?? 0} of ${target}`}${fields.deadline ? `, by ${fields.deadline}` : ""}`);
    if (!write) continue;
    if (!engine.goals.has(record.id)) {
      const first = !bySteps && Number(old.val) > 0 ? { firstCheckin: { date: today, value: Number(old.val) } } : {};
      if (!(await ran(commands.run("goal.create", { id: record.id, fields, ...first })))) throw new Error(`not made: ${fields.title}`);
    }
    // A run that broke off left some of the steps.
    const made = new Set(engine.stepsOf(record.id).map((task) => task.title));
    for (const step of old.steps ?? []) {
      if (!step.t?.trim() || made.has(step.t.trim())) continue;
      const id = uuidv7();
      if (!(await ran(commands.run("task.create", { id, title: step.t, listId: inbox, goalId: record.id })))) throw new Error(`no step: ${step.t}`);
      if (step.done) await ran(commands.run("task.toggleDone", { id }));
    }
    // The server's word first: a goal it refuses rolls back, and its record must still be there then.
    for (let n = 0; engine.pending > 0 && n < 100; n++) await new Promise((resolve) => setTimeout(resolve, 100));
    if (engine.pending > 0 || !engine.goals.has(record.id)) throw new Error(`the server did not take: ${fields.title}`);
    await ran(commands.run("life.change", { mutations: [purgeRecord(record.id)], undo: false }));
  }
  for (let n = 0; write && engine.pending > 0 && n < 100; n++) await new Promise((resolve) => setTimeout(resolve, 100));
  return lines;
}, process.argv.includes("--write"));
console.log(said.length ? said.join("\n") : "no goals of the life pages here");
await browser.close();
