// Pure state and copy tables for the landing v2 interactive showcases (MCP AI playground,
// Docker self-host command, and Themes 3D mascot showcase). Zero DOM or app imports.

export type AiScenarioId = "plan" | "move" | "break";

export type AiSlot = {
  time: string;
  title: string;
  kind: "existing" | "added" | "moved";
  hue: "blue" | "green" | "amber" | "violet";
  /** Minutes from 09:00 (0..630) for positioning on the 09:00–19:30 time grid. */
  startMin: number;
  endMin: number;
};

type AiScenario = {
  agent: string;
  prompt: string;
  reply: string;
  weekday: string;
  dayNum: string;
  day: string;
  status: string;
  before: readonly AiSlot[];
  after: readonly AiSlot[];
};

export type AiView = {
  id: AiScenarioId;
  agent: string;
  prompt: string;
  reply: string;
  weekday: string;
  dayNum: string;
  day: string;
  slots: readonly AiSlot[];
  status: string;
  actionLabel: "Undo" | "Replay";
  undone: boolean;
};

const AI_SCENARIOS: Record<AiScenarioId, AiScenario> = {
  plan: {
    agent: "Claude",
    prompt: "Plan tomorrow from my Inbox — deep work in the morning, admin after lunch, workout at 6 PM.",
    reply: "Scheduled 3 Inbox tasks around your existing blocks.",
    weekday: "THU",
    dayNum: "17",
    day: "Tomorrow · Thu",
    status: "Reversible for 30 days",
    before: [
      { time: "11:00–12:00", title: "Design review", kind: "existing", hue: "blue", startMin: 120, endMin: 180 },
      { time: "14:00–15:00", title: "User call · Sarah", kind: "existing", hue: "blue", startMin: 300, endMin: 360 },
    ],
    after: [
      { time: "09:00–10:45", title: "Deep work: landing copy", kind: "added", hue: "green", startMin: 0, endMin: 105 },
      { time: "11:00–12:00", title: "Design review", kind: "existing", hue: "blue", startMin: 120, endMin: 180 },
      { time: "14:00–15:00", title: "User call · Sarah", kind: "existing", hue: "blue", startMin: 300, endMin: 360 },
      { time: "15:15–16:30", title: "Review PRs & metrics", kind: "added", hue: "green", startMin: 375, endMin: 450 },
      { time: "18:00–19:00", title: "Workout", kind: "added", hue: "violet", startMin: 540, endMin: 600 },
    ],
  },
  move: {
    agent: "ChatGPT",
    prompt: "Today ran late. Move all unfinished afternoon tasks to Friday after 2 PM.",
    reply: "Moved 2 afternoon tasks cleanly to Friday 14:00–17:00.",
    weekday: "FRI",
    dayNum: "18",
    day: "Friday · Rescheduled",
    status: "Reversible for 30 days",
    before: [{ time: "10:00–11:00", title: "Weekly review", kind: "existing", hue: "blue", startMin: 60, endMin: 120 }],
    after: [
      { time: "10:00–11:00", title: "Weekly review", kind: "existing", hue: "blue", startMin: 60, endMin: 120 },
      { time: "14:00–15:30", title: "Record launch video", kind: "moved", hue: "amber", startMin: 300, endMin: 390 },
      { time: "15:45–17:00", title: "Reply to beta testers", kind: "moved", hue: "amber", startMin: 405, endMin: 480 },
    ],
  },
  break: {
    agent: "Cursor",
    prompt: "Break ‘Ship v1 launch’ into three 45-minute blocks in my Launch list.",
    reply: "Created 3 focused blocks in Launch across the day.",
    weekday: "THU",
    dayNum: "17",
    day: "Thursday · Launch list",
    status: "Reversible for 30 days",
    before: [{ time: "09:30–10:15", title: "Ship v1 launch", kind: "existing", hue: "blue", startMin: 30, endMin: 75 }],
    after: [
      { time: "09:30–10:15", title: "1/3 Finalize landing & compare links", kind: "added", hue: "green", startMin: 30, endMin: 75 },
      { time: "13:00–13:45", title: "2/3 Check tests & size budgets", kind: "added", hue: "green", startMin: 240, endMin: 285 },
      { time: "16:00–16:45", title: "3/3 Deploy & post Show HN", kind: "added", hue: "green", startMin: 420, endMin: 465 },
    ],
  },
};

export function isAiScenarioId(v: string | undefined): v is AiScenarioId {
  return v === "plan" || v === "move" || v === "break";
}

export function aiView(id: AiScenarioId, undone: boolean): AiView {
  const sc = AI_SCENARIOS[id];
  return {
    id,
    agent: sc.agent,
    prompt: sc.prompt,
    reply: undone ? "Reverted cleanly — original schedule restored." : sc.reply,
    weekday: sc.weekday,
    dayNum: sc.dayNum,
    day: sc.day,
    slots: undone ? sc.before : sc.after,
    status: undone ? "Undone" : sc.status,
    actionLabel: undone ? "Replay" : "Undo",
    undone,
  };
}

export const DOCKER_SELFHOST_CMD = [
  "git clone https://github.com/todopia-app/todopia.git",
  "cd todopia/selfhost",
  "docker compose pull",
  "docker compose up -d",
].join("\n");

export type ThemeShowcaseId = "blossom" | "paper" | "midnight" | "forest" | "halloween" | "christmas";

export type ThemeShowcaseItem = {
  id: ThemeShowcaseId;
  name: string;
  mood: string;
  demoHref: string;
};

export const THEME_SHOWCASE: readonly ThemeShowcaseItem[] = [
  { id: "blossom", name: "Sakura", mood: "Soft cherry blossom · gentle chime", demoHref: "/app/demo#theme=blossom" },
  { id: "paper", name: "Paper", mood: "Warm editorial · crisp pencil tick", demoHref: "/app/demo#theme=paper" },
  { id: "midnight", name: "Midnight", mood: "Deep indigo · calm synth hum", demoHref: "/app/demo#theme=midnight" },
  { id: "forest", name: "Forest", mood: "Pine green · quiet wood tap", demoHref: "/app/demo#theme=forest" },
  { id: "halloween", name: "Halloween", mood: "Pumpkin glow · playful pop", demoHref: "/app/demo#theme=halloween" },
  { id: "christmas", name: "Christmas", mood: "Festive crimson · sleigh bell", demoHref: "/app/demo#theme=christmas" },
] as const;

export function themeShowcaseOf(id: string | undefined): ThemeShowcaseItem {
  return THEME_SHOWCASE.find((t) => t.id === id) ?? THEME_SHOWCASE[0]!;
}
