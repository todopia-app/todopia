// Pure state and copy tables for the landing v2 interactive showcases (Goals road, MCP AI playground,
// Docker self-host command, and Themes 3D mascot showcase). Zero DOM or app imports.

export const GOAL_TARGET = 50_000;
export const GOAL_INITIAL = 31_500;
export const GOAL_STEP = 2_500;
export const GOAL_WRAP = 15_000;
export const GOAL_MILESTONES = [10_000, 25_000, 40_000, 50_000] as const;

export type GoalView = {
  value: number;
  ratio: number;
  readout: string;
  pace: string;
  reached: boolean[];
};

export function goalView(raw: number): GoalView {
  const finite = Number.isFinite(raw) ? raw : 0;
  const value = Math.max(0, Math.min(GOAL_TARGET, Math.round(finite)));
  const ratio = value / GOAL_TARGET;
  const readout = `· ${value.toLocaleString("en-US")} / ${GOAL_TARGET.toLocaleString("en-US")}`;
  const pace =
    value >= GOAL_TARGET ? "Target reached" : value >= 30_000 ? "On pace · Est. Sep 14" : "Need +420 / day · Est. Nov 2";
  const reached = GOAL_MILESTONES.map((m) => value >= m);
  return { value, ratio, readout, pace, reached };
}

export function nextGoalCheckin(current: number): number {
  const clamped = goalView(current).value;
  return clamped >= GOAL_TARGET ? GOAL_WRAP : Math.min(GOAL_TARGET, clamped + GOAL_STEP);
}

export type AiScenarioId = "plan" | "move" | "break";

export type AiSlot = {
  time: string;
  title: string;
  kind: "existing" | "added" | "moved";
  tag: string;
};

type AiScenario = {
  day: string;
  status: string;
  before: readonly AiSlot[];
  after: readonly AiSlot[];
};

export type AiView = {
  id: AiScenarioId;
  day: string;
  slots: readonly AiSlot[];
  status: string;
  actionLabel: "Undo" | "Replay";
  undone: boolean;
};

const AI_SCENARIOS: Record<AiScenarioId, AiScenario> = {
  plan: {
    day: "Tomorrow · Thu",
    status: "Claude scheduled 3 Inbox tasks · reversible for 30 days",
    before: [
      { time: "11:00–12:00", title: "Design review", kind: "existing", tag: "Scheduled" },
      { time: "14:00–15:00", title: "User call · Sarah", kind: "existing", tag: "Scheduled" },
    ],
    after: [
      { time: "09:00–10:45", title: "Deep work: landing copy", kind: "added", tag: "+ Added" },
      { time: "11:00–12:00", title: "Design review", kind: "existing", tag: "Scheduled" },
      { time: "14:00–15:00", title: "User call · Sarah", kind: "existing", tag: "Scheduled" },
      { time: "15:15–16:30", title: "Review PRs & metrics", kind: "added", tag: "+ Added" },
      { time: "18:00–19:00", title: "Workout", kind: "added", tag: "+ Added" },
    ],
  },
  move: {
    day: "Friday · Rescheduled",
    status: "ChatGPT moved 2 afternoon tasks · reversible for 30 days",
    before: [{ time: "10:00–11:00", title: "Weekly review", kind: "existing", tag: "Scheduled" }],
    after: [
      { time: "10:00–11:00", title: "Weekly review", kind: "existing", tag: "Scheduled" },
      { time: "14:00–15:30", title: "Record launch video", kind: "moved", tag: "→ Moved" },
      { time: "15:45–16:45", title: "Reply to beta testers", kind: "moved", tag: "→ Moved" },
    ],
  },
  break: {
    day: "This week · Launch list",
    status: "Cursor created 3 blocks in Launch · reversible for 30 days",
    before: [{ time: "All day", title: "Ship v1 launch", kind: "existing", tag: "Unscheduled" }],
    after: [
      { time: "Thu 09:30", title: "1/3 Finalize landing & compare links", kind: "added", tag: "+ Launch" },
      { time: "Thu 13:00", title: "2/3 Check tests & size budgets", kind: "added", tag: "+ Launch" },
      { time: "Fri 10:00", title: "3/3 Deploy & post Show HN", kind: "added", tag: "+ Launch" },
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
    day: sc.day,
    slots: undone ? sc.before : sc.after,
    status: undone ? "Reverted cleanly — original schedule restored." : sc.status,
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
