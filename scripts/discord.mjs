#!/usr/bin/env node
// The todopia Discord from the maintainer's machine, through the server's bot and its webhooks:
//
//   node scripts/discord.mjs report <from YYYY-MM-DD> <to YYYY-MM-DD>   # the week's community numbers (funnel report)
//   node scripts/discord.mjs release <sha>                              # posts TP_RELEASE_NOTE to #announcements
//
// `report` needs DISCORD_BOT_TOKEN (the bot: View Channels, Read Message History, Server Members Intent) and, when the
// bot is in more than one server, DISCORD_GUILD_ID. `release` needs DISCORD_RELEASES_WEBHOOK. The wrappers
// (scripts/funnel-report.sh, scripts/deploy.sh) pass only these from the gitignored .env; nothing here prints them.
// The pure parts (summarize, formatReport, releaseMessage) are tested in scripts/discord.test.mjs.

const API = "https://discord.com/api/v10";
const DISCORD_EPOCH = 1420070400000n;

/** The roles the server's onboarding hands out, grouped as the report shows them (by name, so no ids live here). */
export const ROLE_GROUPS = {
  "Why they came": ["cloud", "self-hoster", "contributor", "curious"],
  "Used before": ["from-ticktick", "from-todoist", "from-notion", "from-things-reminders", "from-sunsama-akiflow-motion", "from-paper"],
  "Early access": ["android-tester", "updates"],
};

/** Forum tags that close a post: anything else still waits for an answer or a fix. */
export const CLOSING_TAGS = new Set(["solved", "fixed", "done", "declined"]);

/** Milliseconds since the epoch at which a Discord id (a snowflake) was made. */
export function snowflakeTime(id) {
  return Number((BigInt(id) >> 22n) + DISCORD_EPOCH);
}

/** The window [from 00:00 UTC, to 24:00 UTC) of two inclusive dates. */
export function windowOf(from, to) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(from) || !re.test(to)) throw new Error("dates must be YYYY-MM-DD");
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`) + 86_400_000;
  if (!(start < end)) throw new Error("from must not be after to");
  return { start, end };
}

/**
 * The week's numbers from what the API returned: members (bots left out), role counts by the onboarding's groups,
 * and per forum the posts made in the window and the posts still open (no closing tag), whenever they were made.
 */
export function summarize({ members, roles, forums, threads, from, to }) {
  const { start, end } = windowOf(from, to);
  const people = members.filter((m) => !m.user?.bot);
  const inWindow = (t) => t >= start && t < end;
  const roleId = new Map(roles.map((r) => [r.name, r.id]));
  const groups = {};
  for (const [group, names] of Object.entries(ROLE_GROUPS)) {
    groups[group] = names.map((name) => {
      const id = roleId.get(name);
      return { name, count: id ? people.filter((m) => m.roles.includes(id)).length : null };
    });
  }
  const forumRows = forums.map((f) => {
    const closing = new Set(f.available_tags.filter((t) => CLOSING_TAGS.has(t.name)).map((t) => t.id));
    const posts = threads.filter((t) => t.parent_id === f.id);
    const made = (t) => (t.thread_metadata?.create_timestamp ? Date.parse(t.thread_metadata.create_timestamp) : snowflakeTime(t.id));
    return {
      name: f.name,
      created: posts.filter((t) => inWindow(made(t))).length,
      open: posts.filter((t) => !(t.applied_tags ?? []).some((id) => closing.has(id))).length,
    };
  });
  return {
    from,
    to,
    members: { total: people.length, joined: people.filter((m) => inWindow(Date.parse(m.joined_at))).length },
    groups,
    forums: forumRows,
  };
}

/** The summary as the plain text the funnel report prints after Umami's tables. */
export function formatReport(s) {
  const lines = [`Discord ${s.from} – ${s.to} (UTC)`, "", `members: ${s.members.total} (joined in the window: ${s.members.joined})`];
  for (const [group, rows] of Object.entries(s.groups)) {
    lines.push("", `${group}:`);
    for (const r of rows) lines.push(`  ${r.name.padEnd(30)} ${r.count === null ? "(no such role)" : r.count}`);
  }
  lines.push("", "forums (new in the window / still open):");
  for (const f of s.forums) lines.push(`  ${f.name.padEnd(30)} ${f.created} / ${f.open}`);
  return lines.join("\n");
}

/** The #announcements post for a release with a note; refuses an empty note or one over Discord's 2000 characters. */
export function releaseMessage(note, sha, now = new Date()) {
  const text = (note ?? "").trim();
  if (!text) throw new Error("the release note is empty");
  // docs/growth/links.md: one campaign per month's release posts (release-2027-01, …).
  const campaign = `release-${now.toISOString().slice(0, 7)}`;
  const link = `<https://todopia.app/?utm_source=discord&utm_medium=community&utm_campaign=${campaign}>`;
  const body = `**todopia has a new release** (\`${sha}\`)\n\n${text}\n\nOpen it: ${link}`;
  if (body.length > 2000) throw new Error(`the post is ${body.length} characters, Discord allows 2000`);
  return body;
}

async function api(path, token) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(API + path, {
      headers: { Authorization: `Bot ${token}`, "User-Agent": "DiscordBot (https://todopia.app, 1)" },
    });
    if (res.status === 429) {
      const { retry_after = 1 } = await res.json();
      await new Promise((r) => setTimeout(r, retry_after * 1000 + 200));
      continue;
    }
    if (!res.ok) throw new Error(`GET ${path} -> ${res.status}: ${await res.text()}`);
    return res.json();
  }
  throw new Error(`GET ${path}: rate limited too long`);
}

async function report(from, to) {
  windowOf(from, to);
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) throw new Error("DISCORD_BOT_TOKEN is not set");
  let guild = process.env.DISCORD_GUILD_ID;
  if (!guild) {
    const guilds = await api("/users/@me/guilds", token);
    if (guilds.length !== 1) throw new Error(`the bot is in ${guilds.length} servers: set DISCORD_GUILD_ID`);
    guild = guilds[0].id;
  }
  const members = [];
  for (let after = "0"; ; ) {
    const page = await api(`/guilds/${guild}/members?limit=1000&after=${after}`, token);
    members.push(...page);
    if (page.length < 1000) break;
    after = page.at(-1).user.id;
  }
  const roles = await api(`/guilds/${guild}/roles`, token);
  const forums = (await api(`/guilds/${guild}/channels`, token)).filter((c) => c.type === 15);
  const threads = (await api(`/guilds/${guild}/threads/active`, token)).threads;
  for (const f of forums) {
    for (let before = ""; ; ) {
      const page = await api(`/channels/${f.id}/threads/archived/public?limit=100${before && `&before=${before}`}`, token);
      threads.push(...page.threads);
      if (!page.has_more || page.threads.length === 0) break;
      before = page.threads.at(-1).thread_metadata.archive_timestamp;
    }
  }
  console.log(formatReport(summarize({ members, roles, forums, threads, from, to })));
}

async function release(sha) {
  const hook = process.env.DISCORD_RELEASES_WEBHOOK;
  if (!hook) throw new Error("DISCORD_RELEASES_WEBHOOK is not set");
  const content = releaseMessage(process.env.TP_RELEASE_NOTE, sha);
  const res = await fetch(`${hook}?wait=true`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, username: "todopia", allowed_mentions: { parse: [] }, flags: 4 }),
  });
  if (!res.ok) throw new Error(`the webhook answered ${res.status}: ${await res.text()}`);
  console.log("discord: the release note is posted in #announcements");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, ...args] = process.argv.slice(2);
  const run = cmd === "report" && args.length === 2 ? report(...args) : cmd === "release" && args.length === 1 ? release(args[0]) : null;
  if (!run) {
    console.error("usage: node scripts/discord.mjs report <from> <to> | release <sha>");
    process.exit(2);
  }
  run.catch((e) => {
    console.error(`discord: ${e.message}`);
    process.exit(1);
  });
}
