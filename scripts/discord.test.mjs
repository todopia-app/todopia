// node --test scripts/discord.test.mjs (make test-scripts runs it)
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatReport, releaseMessage, snowflakeTime, summarize, windowOf } from "./discord.mjs";

const snowflakeAt = (iso) => String((BigInt(Date.parse(iso)) - 1420070400000n) << 22n);

test("snowflakeTime reads the time a Discord id was made", () => {
  assert.equal(snowflakeTime(snowflakeAt("2026-12-08T10:00:00Z")), Date.parse("2026-12-08T10:00:00Z"));
});

test("windowOf takes both dates whole and refuses a reversed or malformed window", () => {
  const { start, end } = windowOf("2026-12-07", "2026-12-13");
  assert.equal(start, Date.parse("2026-12-07T00:00:00Z"));
  assert.equal(end, Date.parse("2026-12-14T00:00:00Z"));
  assert.throws(() => windowOf("2026-12-13", "2026-12-07"));
  assert.throws(() => windowOf("12/07/2026", "2026-12-13"));
});

const roles = [
  { id: "r1", name: "cloud" },
  { id: "r2", name: "from-ticktick" },
  { id: "r3", name: "android-tester" },
];
const forums = [
  { id: "f1", name: "help", available_tags: [{ id: "t-ok", name: "solved" }, { id: "t-web", name: "web" }] },
  { id: "f2", name: "bugs", available_tags: [{ id: "t-fix", name: "fixed" }] },
];

test("summarize counts people, not bots; joins only inside the window; roles by name", () => {
  const s = summarize({
    members: [
      { user: { id: "1" }, joined_at: "2026-12-08T09:00:00Z", roles: ["r1", "r2"] },
      { user: { id: "2" }, joined_at: "2026-12-14T00:00:00Z", roles: ["r1"] }, // the day after the window
      { user: { id: "3", bot: true }, joined_at: "2026-12-08T09:00:00Z", roles: ["r1"] },
    ],
    roles,
    forums: [],
    threads: [],
    from: "2026-12-07",
    to: "2026-12-13",
  });
  assert.deepEqual(s.members, { total: 2, joined: 1 });
  const why = Object.fromEntries(s.groups["Why they came"].map((r) => [r.name, r.count]));
  assert.equal(why.cloud, 2);
  assert.equal(why["self-hoster"], null); // a role the server does not have shows as missing, not as zero
  assert.equal(s.groups["Used before"].find((r) => r.name === "from-ticktick").count, 1);
});

test("summarize: forum posts made in the window, and open posts whenever made (no closing tag)", () => {
  const s = summarize({
    members: [],
    roles,
    forums,
    threads: [
      { id: snowflakeAt("2026-12-08T12:00:00Z"), parent_id: "f1", applied_tags: ["t-web"] }, // new, open
      { id: snowflakeAt("2026-12-09T12:00:00Z"), parent_id: "f1", applied_tags: ["t-ok"] }, // new, solved
      { id: snowflakeAt("2026-12-01T12:00:00Z"), parent_id: "f1", applied_tags: [] }, // old, still open
      {
        id: snowflakeAt("2026-12-01T12:00:00Z"),
        parent_id: "f2",
        applied_tags: ["t-fix"],
        thread_metadata: { create_timestamp: "2026-12-10T08:00:00Z" }, // the metadata's time wins over the id's
      },
    ],
    from: "2026-12-07",
    to: "2026-12-13",
  });
  assert.deepEqual(s.forums, [
    { name: "help", created: 2, open: 2 },
    { name: "bugs", created: 1, open: 0 },
  ]);
});

test("formatReport prints every group and forum", () => {
  const text = formatReport(
    summarize({ members: [], roles, forums, threads: [], from: "2026-12-07", to: "2026-12-13" }),
  );
  assert.match(text, /^Discord 2026-12-07 – 2026-12-13/);
  assert.match(text, /members: 0 \(joined in the window: 0\)/);
  assert.match(text, /self-hoster\s+\(no such role\)/);
  assert.match(text, /help\s+0 \/ 0/);
});

test("releaseMessage carries the note and the commit, refuses an empty or oversized note", () => {
  const m = releaseMessage("  Weather on Android.\nFaster sync.  ", "0d2cf92d1234", new Date("2027-01-05T10:00:00Z"));
  assert.match(m, /`0d2cf92d1234`/);
  assert.match(m, /Weather on Android\.\nFaster sync\./);
  assert.match(m, /utm_source=discord&utm_medium=community&utm_campaign=release-2027-01>/);
  assert.throws(() => releaseMessage("   ", "x"), /empty/);
  assert.throws(() => releaseMessage("a".repeat(2000), "x"), /2000/);
});
