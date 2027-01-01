// Turns the notes the life pages once kept for themselves (`life_record`, before ADR 0102) into todopia's notes, in the list
// "Notes", on a development stand (Vite, whose pages expose `tpLife`):
//
//   TP_STAND=http://localhost:5570 node scripts/notes-to-todopia.mjs            says what it would do
//   TP_STAND=http://localhost:5570 node scripts/notes-to-todopia.mjs --write    does it
//
// Every change is the app's own command, as the account of the session (TP_SESSION, else the dev account's of
// TP_ENV_FILE; never printed). A note keeps its record's id, so a second run makes none twice; a record goes only once the
// server has taken its note. The server must know the pin (migration 00068). A life area is left behind: notes have none.
import { readFileSync } from "node:fs";
import { chromium } from "playwright";

const stand = process.env.TP_STAND ?? "http://localhost:5570";
const env = readFileSync(process.env.TP_ENV_FILE ?? new URL("../../server/.env.local", import.meta.url), "utf8");
const token = process.env.TP_SESSION ?? env.match(/^TP_DEV_ACCOUNT_TOKEN=["']?([^"'\n]+)/m)?.[1];
if (!token) throw new Error("no TP_DEV_ACCOUNT_TOKEN in the env file");

const browser = await chromium.launch();
const context = await browser.newContext();
await context.addCookies([{ name: "tp_session", value: token, domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);
// The list "Notes" is named in the language the person reads.
if (process.env.TP_LANG) await context.addInitScript((lang) => localStorage.setItem("tp.lang", lang), process.env.TP_LANG);
const page = await context.newPage();
page.on("pageerror", (error) => console.error("page error:", error.message));
await page.goto(`${stand}/app/notes`);
await page.locator("main.pp .page").waitFor({ timeout: 60_000 });
await page.waitForFunction(() => globalThis.tpLife?.engine.status === "synced", undefined, { timeout: 60_000 });
await page.waitForTimeout(1500);

const said = await page.evaluate(async (write) => {
  const { engine, commands } = globalThis.tpLife;
  const { purgeRecord } = await import("/src/lib/life/mutations.ts");
  const { noteOf } = await import("/src/lib/life/domain/jots.ts");
  const taken = async () => {
    for (let n = 0; engine.pending > 0 && n < 100; n++) await new Promise((resolve) => setTimeout(resolve, 100));
    return engine.pending === 0;
  };
  const old = [...engine.lifeRecords.values()].filter((one) => one.collection === "notes").map((record) => ({ record, note: JSON.parse(record.data) }));
  // The one changed first goes first, so that they stand in the same order after.
  old.sort((a, b) => (a.note.at ?? 0) - (b.note.at ?? 0));
  const lines = [];
  for (const { record, note } of old) {
    const title = (note.t ?? "").trim();
    const text = (note.b ?? "").trim();
    // A jotted one had its first forty letters as the title and all of it as the text.
    const isJotted = text !== "" && !text.includes("\n") && (title === "" || title === text || (title === text.slice(0, 40).trim() && text.length > 40));
    const made = isJotted ? noteOf(text) : { title: (title || text.split("\n")[0]).slice(0, 500), ...(text && { text }) };
    if (!made.title) {
      lines.push("(an empty one: left where it is)");
      continue;
    }
    lines.push(`${made.title}${note.pin ? ", pinned" : ""}${made.text ? `, ${made.text.length} letters` : ""}`);
    if (!write) continue;
    if (!engine.tasks.has(record.id)) {
      if (commands.run("note.create", { id: record.id, ...made }) !== "ran") throw new Error(`not made: ${made.title}`);
      // The server's word first: a note it refuses rolls back, and its record must still be there then.
      if (!(await taken()) || !engine.tasks.has(record.id)) throw new Error(`the server did not take: ${made.title}`);
    }
    const task = engine.tasks.get(record.id);
    if (note.pin && !task.pinned && !task.deletedAt) {
      commands.run("note.togglePin", { id: record.id });
      if (!(await taken()) || !engine.tasks.get(record.id)?.pinned) throw new Error(`the server did not take the pin of: ${made.title}`);
    }
    commands.run("life.change", { mutations: [purgeRecord(record.id)], undo: false });
  }
  if (write && !(await taken())) throw new Error("some changes still wait for the server");
  return lines;
}, process.argv.includes("--write"));
console.log(said.length ? said.join("\n") : "no notes of the life pages here");
await browser.close();
