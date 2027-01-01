// The public page `/ai` (docs/specs/2026-12-13-ai-assistants-design.md §1.3): how to connect an AI assistant to todopia,
// rendered from the same catalogue Settings shows (`src/lib/assistants/catalog.ts`, so the steps are written once). Static HTML in the landing's look,
// written by `generate.mjs` with the compare pages and listed in the sitemap by it. Pure: the catalogue is the argument.
// The copy follows the plan's rule: no "MCP", "OAuth", "token", "endpoint", "server", "JSON" or "transport" above
// "For developers", the one collapsed part at the end.
import { MARKS } from "../../src/lib/assistants/marks.ts";
import { esc, foot, head } from "./render.mjs";

/** @typedef {import("../../src/lib/assistants/catalog.ts").CatalogEntry} CatalogEntry */

export const AI_PAGE = {
  title: "Use todopia with your AI assistant: Claude, ChatGPT, Gemini",
  description: "Plan your day by talking to Claude, ChatGPT, Gemini or your coding agent. Connect it in a minute; every change is listed in Settings.",
  h1: "Plan your day by talking to your AI assistant",
  lead: "Connect Claude, ChatGPT, Gemini or your coding agent in a minute. Ask in plain words; your plan changes.",
  asks: [
    { kind: "Plan", text: "Plan my tomorrow, the most important things first" },
    { kind: "Reschedule", text: "Move everything I didn't finish today to Friday" },
    { kind: "Capture", text: "Add 'call mom' Sunday at 6 pm and remind me an hour before" },
    { kind: "Reach a goal", text: "I want to run a half marathon in spring. Break it into small steps" },
    { kind: "Get ready", text: "We fly to Lisbon on Friday evening. Don't let me forget anything" },
    { kind: "Review", text: "What did I get done this week?" },
  ],
  can: [
    "See your day or your week: your tasks, repeating ones included.",
    "Find tasks by words, list, tag, priority, status or date.",
    "Add tasks, up to 50 at once, with a date and time, a repeat, reminders, a priority and tags.",
    "Change them: reschedule, rename, put in order, complete, reopen, set aside, or skip one day of a repeating task.",
    "Create, rename, colour and nest lists and tags, and give a task or a list a cover you chose.",
    "Attach files, and read the words of a text file.",
    "Set your goals, break them into steps, and log the number you are at.",
    "Tick habits, count glasses of water, write down how you slept, and put books with covers on your shelf.",
    "If you let it see Money: write down what you spend, file a bank statement, check your balances, and tell you where the month went.",
    "If you let it see your journal: read it back to you and add to it.",
    "Change your settings: the theme, the language, your week, default reminders and the rest.",
    "Move things to Trash, bring them back, and undo what an assistant changed. Delete from Trash for good, after asking you.",
  ],
  cannot: [
    "See your money or your journal unless you allow it: you are asked when you connect it, and can change it in Settings at any time. It can't allow itself.",
    "Change your account, password, sign-in or plan, or pay for anything.",
    "Connect or disconnect a calendar or another assistant.",
    "See the events of the calendars you connected, or their names. It can show or hide one you name.",
    "See pictures or listen to recordings you attached.",
    "Import a file from another app, or export your data: you do that in Settings.",
  ],
  privacy: "todopia sends your assistant only what it asks to read, when you use it. Disconnect it any time in Settings. Everything it changes is listed there, and you can undo it for 30 days; only what it deletes from Trash is gone for good.",
  developers: "Streamable HTTP, OAuth 2.1 sign-in (PKCE), client ID metadata documents or dynamic registration. Scopes: tasks:read and tasks:write.",
};

/** A line of text with a Copy button that `ai.ts` shows and wires (`data-copy` is the text copied). */
function copyRow(/** @type {string} */ text, /** @type {string} */ label) {
  return `<div class="ai-code"><code>${esc(text)}</code><button type="button" class="ai-copy" data-copy="${esc(text)}" aria-label="Copy ${esc(label)}" hidden>Copy</button></div>`;
}

function terminal(/** @type {string} */ command, /** @type {string} */ label) {
  const lines = command.split("\n").map((l) => `<span class="prompt">$</span> ${esc(l)}`);
  return `<div class="ai-code ai-term"><pre class="terminal" aria-label="${esc(label)}"><code>${lines.join("\n")}</code></pre><button type="button" class="ai-copy" data-copy="${esc(command)}" aria-label="Copy the commands" hidden>Copy</button></div>`;
}

function panel(/** @type {CatalogEntry} */ e, /** @type {string} */ url) {
  const steps = e.steps.map((s) => `            <li>${esc(s)}</li>`).join("\n");
  const rows = [];
  if (e.oneClick) rows.push(`<p><a class="button" href="${esc(e.oneClick.href)}">${esc(e.oneClick.label)}</a></p>`);
  if (e.command) rows.push(terminal(e.command, `Commands for ${e.name}`));
  if (e.kind === "chat") rows.push(copyRow(url, "the address"));
  if (e.agentMessage) rows.push(`<p class="ai-or">Or paste this message to your agent, and it connects todopia itself:</p>`, copyRow(e.agentMessage, "the message"));
  return `          <div class="ai-panel" id="assistant-${e.key}" data-key="${e.key}">
          <h3>${esc(e.name)}</h3>
          <ol>
${steps}
          </ol>
          ${rows.join("\n          ")}
          </div>`;
}

/** The page: `catalog` is `catalog("https://todopia.app")`, `logos` each assistant's SVG logo by key (logos.mjs). */
export function renderAi(/** @type {CatalogEntry[]} */ entries, /** @type {Record<string, string>} */ logos = {}) {
  const p = AI_PAGE;
  const url = /\bhttps:\/\/[^\s]+\/mcp\b/.exec(entries[0]?.steps.join(" ") ?? "")?.[0] ?? "";
  if (!url) throw new Error("the catalogue names no address");
  const tiles = entries
    .map(
      (e) => `          <a class="ai-tile" href="#assistant-${e.key}" data-key="${e.key}"><span class="ai-mark" aria-hidden="true">${logos[e.key] ?? esc(MARKS[e.key].initial)}</span><span>${esc(e.name)}</span></a>`,
    )
    .join("\n");
  const asks = p.asks
    .map((a) => `          <li>\n            <h3>${esc(a.kind)}</h3>\n            <p>“${esc(a.text)}”</p>\n          </li>`)
    .join("\n");
  const list = (/** @type {string[]} */ xs) => xs.map((x) => `            <li>${esc(x)}</li>`).join("\n");
  const commands = entries.filter((e) => e.command).map((e) => `        <h3>${esc(e.name)}</h3>\n        ${terminal(/** @type {string} */ (e.command), `Commands for ${e.name}`)}`);
  return `${head({ title: p.title, description: p.description, path: "/ai", css: "/src/landing/ai.css" })}
    <main class="compare ai">
      <p class="visually-hidden" id="ai-status" role="status"></p>
      <section class="hero">
        <p class="eyebrow">AI assistants</p>
        <h1>${esc(p.h1)}</h1>
        <p class="lead hero-lead">${esc(p.lead)}</p>
        <div class="actions">
          <a class="button" href="/app/signup">Start free trial</a>
          <a class="button outline" href="#connect">Connect your assistant</a>
        </div>
        <p class="promise">Free for 14 days, no card.</p>
      </section>

      <section id="connect">
        <p class="eyebrow">Connect</p>
        <h2>Pick your assistant</h2>
        <div class="ai-tiles" aria-label="Your assistant">
${tiles}
        </div>
        <div class="ai-panels">
${entries.map((e) => panel(e, url)).join("\n")}
        </div>
      </section>

      <section id="ask">
        <p class="eyebrow">Things to ask</p>
        <h2>Just say it</h2>
        <ul class="ai-asks">
${asks}
        </ul>
      </section>

      <section id="limits">
        <p class="eyebrow">Limits</p>
        <h2>What it can and can't do</h2>
        <div class="ai-limits">
          <div>
            <h3>It can</h3>
            <ul>
${list(p.can)}
            </ul>
          </div>
          <div>
            <h3>It can't</h3>
            <ul>
${list(p.cannot)}
            </ul>
          </div>
        </div>
      </section>

      <section class="end">
        <h2 class="statement">${esc(p.privacy)}</h2>
        <div class="actions">
          <a class="button" href="/app/signup">Start free trial</a>
        </div>
        <p class="promise">Free for 14 days, no card. <a href="/">See what todopia does</a></p>
      </section>

      <section class="ai-developers">
        <details class="ai-dev">
          <summary>For developers</summary>
          <p>The address:</p>
          ${copyRow(url, "the address")}
          <p>${esc(p.developers)}</p>
${commands.join("\n")}
        </details>
      </section>
    </main>
${foot("ai")}`;
}
