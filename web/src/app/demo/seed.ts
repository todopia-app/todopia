import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { uuidv7 } from "../../lib/core/id";
import { evenKeys } from "../../lib/core/order";
import {
  CalendarAccountSchema,
  CalendarAccountState,
  CalendarAccess,
  CalendarLoadState,
  CalendarProvider,
  CheckinSource,
  CoverSource,
  EntitlementSchema,
  EventKind,
  EventResponse,
  ExternalCalendarSchema,
  ExternalEventSchema,
  GoalCheckinSchema,
  GoalSchema,
  ListKind,
  ListSchema,
  Plan,
  ScheduleKind,
  TaskCoverSchema,
  TaskSchema,
  TaskStatus,
  MascotLighting,
  UserSettingsSchema,
  type ExternalEvent,
  type Goal,
  type GoalCheckin,
  type List,
  type Task,
  type TaskCover,
} from "../../lib/core/pb/todopia/sync/v1/entities_pb";
import { SnapshotSchema, type Snapshot } from "../../lib/core/pb/todopia/sync/v1/sync_pb";
import { atWallTime, isoDate, timestampOf, type Instant, type PlainDate } from "../../lib/core/time";

// The live demo's days (ADR 0042): the confirmed state of the local engine, built fresh on every visit around the
// visitor's today, in their zone. The story sits on today and the days after it; yesterday holds what is already done.
// The demo opens on the week from Monday (owner 2026-11-26), so the week's other days get a plain day of their own
// (`FILL`): every day of the week holds tasks.

export const DEMO_WORKSPACE_ID = "019ab7a0-0000-7000-8000-00000000d3e0";
export const DEMO_USER_ID = "019ab7a0-0000-7000-8000-00000000d3e1";

type ListName = "Inbox" | "Work" | "Home" | "Health" | "Family & friends";

/** An Unsplash photo (found through the cover picker's proxy; hotlinked as the picker does). */
interface Photo {
  id: string;
  raw: string;
  color: string;
  name: string;
  user: string;
  /** The part a low card shows, top to bottom, 0–100 (50): its subject stands clear of the title. */
  focusY?: number;
}

const photo = (id: string, path: string, ixid: string, color: string, name: string, user: string): Photo => ({
  id,
  raw: `https://images.unsplash.com/${path}?ixid=${ixid}&ixlib=rb-4.1.0`,
  color,
  name,
  user,
});

const SURFER = photo("ruMw8Kz00PA", "photo-1609869805520-ce4f2c2eff5b", "M3wxMTM3NDMwfDB8MXxzZWFyY2h8MzB8fGxlYXJuJTIwdG8lMjBzdXJmfGVufDF8MHx8fDE3OTc5Njc2ODZ8MA", "#59a6d9", "Knut Robinson", "knut____robinson");
const FOREST = photo("EWzWAuS1WYs", "photo-1609625743823-f4960243e496", "M3wxMTM3NDMwfDB8MXxzZWFyY2h8Mnx8Zm9yZXN0JTIwd2Fsa3xlbnwxfDB8fHwxNzk1NTE1MzgzfDA", "#40400c", "Jan Huber", "jan_huber");
const ROOFTOP = photo("EdULZpOKsUE", "photo-1513279922550-250c2129b13a", "M3wxMTM3NDMwfDB8MXxzZWFyY2h8MXx8Y2FuZGxlbGlnaHQlMjBkaW5uZXIlMjBjb3VwbGV8ZW58MXwwfHx8MTc5Nzc3MDcwMnww", "#0c5973", "Nathan Dumlao", "nate_dumlao");
const SANDWICH = { ...photo("gGqsIiNBl0c", "photo-1664225063664-6aefcf11a585", "M3wxMTM3NDMwfDB8MXxzZWFyY2h8NXx8cGljbmljJTIwbHVuY2glMjBwYXJrfGVufDF8MHx8fDE3OTc3NzA1MjN8MA", "#f3f3f3", "Yosuke Ota", "yosuke_ota"), focusY: 0 };
const LISBON = photo("ljhCEaHYWJ8", "photo-1585208798174-6cedd86e019a", "M3wxMTM3NDMwfDB8MXxzZWFyY2h8MXx8bGlzYm9ufGVufDF8MHx8fDE3OTU1MTUzODd8MA", "#d9d9d9", "Aayush Gupta", "aayush_gupta");
const SHOES = photo("XiZ7pRvCzro", "photo-1571008887538-b36bb32f4571", "M3wxMTM3NDMwfDB8MXxzZWFyY2h8Mnx8cnVubmluZyUyMHNob2VzfGVufDF8MHx8fDE3OTU1MTUzODd8MA", "#8ca6a6", "sporlab", "sporlab");
const DOLLARS = photo("50c1e2b50a6e", "photo-1554768804-50c1e2b50a6e", "M3wxMTM3NDMwfDB8MXxzZWFyY2h8MXx8ZG9sbGFyJTIwYmlsbHN8ZW58MXwwfHx8MTc5NTUxNTM4N3ww", "#263329", "Unsplash", "unsplash");

type GoalKey = "savings" | "reading" | "spanish";

/** A subtask: its title, and whether it is done. */
type Sub = readonly [string, boolean?];

interface Seed {
  list: ListName;
  title: string;
  notes: string;
  priority?: number;
  subtasks?: readonly Sub[];
  cover?: Photo;
  goal?: GoalKey;
  /** For completed unscheduled goal steps: days before today it was completed (places its stone on the road). */
  doneDaysAgo?: number;
}

/** A timed task: the day as an offset from today, start and end "HH:MM". */
interface Timed extends Seed {
  day: number;
  from: string;
  to: string;
}

/** An all-day bar over days `from`..`to` (offsets from today). */
interface AllDay extends Seed {
  from: number;
  to: number;
}

// A week a visitor sees their own life in (owner 2026-12-20): the work, and what it keeps pushing aside: an idea of one's own, the
// people, the body, the fun. Titles as people write them to themselves, short enough for a card.
const TIMED: readonly Timed[] = [
  { day: -1, from: "09:00", to: "09:45", list: "Work", title: "Weekly planning", notes: "Three outcomes, not thirty tasks." },
  { day: -1, from: "10:30", to: "13:00", list: "Work", title: "Client meeting", priority: 2, notes: "Bring the **signed proposal**.", cover: DOLLARS, goal: "savings" },
  { day: -1, from: "18:00", to: "19:00", list: "Health", title: "Yoga", notes: "Slow flow. Mat is in the car." },
  { day: 0, from: "09:00", to: "10:00", list: "Work", title: "Team meeting", notes: "*Keep it to an hour.*" },
  {
    day: 0,
    from: "10:30",
    to: "12:00",
    list: "Work",
    title: "Deep work, phone off",
    priority: 3,
    notes: "Start with the **one number** that matters.",
    subtasks: [["Outline", true], ["First draft"], ["Read it out loud"]],
  },
  { day: 0, from: "12:30", to: "13:45", list: "Health", title: "Lunch outside", notes: "Not at the desk. **No laptop.**", cover: SANDWICH },
  { day: 0, from: "14:00", to: "15:00", list: "Work", title: "Ask for a raise", priority: 2, notes: "Three wins, then the number. Then *stop talking*." },
  { day: 0, from: "17:30", to: "18:15", list: "Family & friends", title: "Pick up the kids", notes: "Ask about the **best part** of the day." },
  { day: 0, from: "19:00", to: "20:00", list: "Health", title: "Gym, no excuses", notes: "Legs day. 4 × 8 squats." },
  { day: 1, from: "10:00", to: "12:30", list: "Work", title: "Finish one thing", priority: 2, notes: "Not five. **One.**" },
  { day: 1, from: "12:45", to: "14:30", list: "Health", title: "Walk without my phone", notes: "Nothing to check, nobody to answer.", cover: FOREST },
  { day: 1, from: "15:00", to: "15:45", list: "Health", title: "Dentist (finally)", notes: "Bring the insurance card." },
  {
    day: 1,
    from: "19:00",
    to: "21:00",
    list: "Family & friends",
    title: "Pizza with old friends",
    notes: "Same place as ten years ago.",
    subtasks: [["Book a table", true], ["Dig out the old photos"]],
  },
  { day: 2, from: "09:30", to: "11:00", list: "Work", title: "Work on my idea", priority: 2, notes: "One small step is enough.", goal: "savings" },
  {
    day: 2,
    from: "13:15",
    to: "14:45",
    list: "Health",
    title: "Learn to surf",
    notes: "Fall in, laugh, paddle back out.",
    subtasks: [["Book a lesson"], ["Rent a board"], ["Stand up once"]],
    cover: SURFER,
  },
  { day: 2, from: "17:00", to: "17:30", list: "Family & friends", title: "Call grandma", notes: "Ask how the garden is doing." },
  { day: 2, from: "19:30", to: "21:30", list: "Family & friends", title: "Date night", notes: "Just the two of us.", cover: ROOFTOP },
  { day: 3, from: "10:00", to: "11:00", list: "Home", title: "Fix the kitchen tap", notes: "Turn the water off first." },
  { day: 3, from: "18:00", to: "19:00", list: "Health", title: "Evening swim", notes: "Forty lengths, slow ones too." },
  { day: 4, from: "11:00", to: "12:30", list: "Home", title: "Clean the house", notes: "Kitchen first." },
  { day: 4, from: "16:00", to: "16:45", list: "Work", title: "Plan next week", notes: "Look back first." },
];

/** The story's days, as offsets from today: `TIMED` lives on these. */
const STORY_FROM = -1;
const STORY_TO = 4;

/** A plain day for a day of the week outside the story: three for weekdays, two for the weekend, by weekday. */
type Fill = Omit<Timed, "day">;
const WEEKDAY_FILL: readonly (readonly Fill[])[] = [
  [
    { from: "09:00", to: "09:30", list: "Work", title: "Inbox zero", notes: "Answer, archive, or **turn it into a task**." },
    { from: "11:00", to: "12:00", list: "Work", title: "Design review", notes: "Three screens, one decision each." },
    { from: "18:30", to: "19:30", list: "Health", title: "Swim", notes: "20 lengths, *easy pace*." },
  ],
  [
    { from: "10:00", to: "10:30", list: "Work", title: "1:1 with Sam", notes: "Ask what's **blocking** them." },
    { from: "14:00", to: "15:30", list: "Work", title: "Write the newsletter", notes: "One story, one link, one ask." },
    { from: "17:30", to: "18:00", list: "Home", title: "Pick up the dry cleaning", notes: "The ticket is in the wallet." },
  ],
  [
    { from: "09:30", to: "10:30", list: "Work", title: "Budget review", priority: 2, notes: "Compare with **last month** first." },
    { from: "13:00", to: "14:00", list: "Family & friends", title: "Coffee with Leo", notes: "He's back from Japan. *Ask for photos.*" },
    { from: "20:00", to: "20:30", list: "Health", title: "Stretching", notes: "Back and hips, ten minutes each." },
  ],
];
const WEEKEND_FILL: readonly (readonly Fill[])[] = [
  [
    { from: "09:00", to: "10:00", list: "Health", title: "Pilates", notes: "Bring **water** and a towel." },
    { from: "11:00", to: "12:30", list: "Family & friends", title: "Brunch with the family", notes: "Pancakes. Dad's turn to cook." },
    { from: "16:00", to: "17:30", list: "Home", title: "Read in the park", notes: "The bench by the pond." },
  ],
  [
    { from: "09:00", to: "09:15", list: "Home", title: "Water the plants", notes: "The ficus needs **less** water." },
    { from: "10:00", to: "12:00", list: "Health", title: "Bike ride", notes: "The river loop, *30 km*." },
    { from: "19:00", to: "21:00", list: "Family & friends", title: "Board games night", notes: "Our place. Snacks are on us." },
  ],
];

const fillOf = (date: PlainDate): readonly Fill[] =>
  date.dayOfWeek <= 5 ? WEEKDAY_FILL[(date.dayOfWeek - 1) % WEEKDAY_FILL.length]! : WEEKEND_FILL[date.dayOfWeek - 6]!;

const ALL_DAY: readonly AllDay[] = [
  { from: 1, to: 1, list: "Family & friends", title: "Mom's birthday", notes: "Call in the morning, she wakes up early." },
  { from: 2, to: 2, list: "Home", title: "Pay the rent", priority: 3, notes: "Due today. **Set up autopay** while you're there." },
];

// What waits in the lists: a goal's steps stand last in theirs, so the first rows are the ones anyone knows.
const LOOSE: readonly Seed[] = [
  { list: "Inbox", title: "Call Dad back", notes: "He called on Sunday. *Don't just text.*" },
  { list: "Inbox", title: "Book flights to Lisbon", notes: "Early May, **window seat**.", cover: LISBON },
  { list: "Inbox", title: "Cancel that free trial", notes: "Before it renews. Again." },
  { list: "Inbox", title: "Renew the passport", notes: "Expires in March. Photos first." },
  { list: "Work", title: "Start my side project", notes: "An hour is enough. **Name it later.**" },
  { list: "Work", title: "Reply to that email", priority: 2, notes: "Short and kind: yes to Thursday." },
  { list: "Work", title: "Send the invoice", notes: "The work is done.", goal: "savings" },
  { list: "Work", title: "Update my CV", notes: "Add the last project." },
  { list: "Work", title: "Book a 30-min Spanish tutor call", notes: "No textbook.", goal: "spanish" },
  {
    list: "Home",
    title: "Groceries",
    notes: "On the way home. **Don't forget** the coffee.",
    subtasks: [["Milk"], ["Eggs", true], ["Bread"], ["Coffee"]],
  },
  { list: "Home", title: "Laundry", notes: "Whites on 40°." },
  { list: "Home", title: "Sort the summer photos", notes: "Keep fifty, print ten." },
  { list: "Home", title: "Set up automatic monthly transfer", notes: "$500 on the 1st of every month.", goal: "savings", doneDaysAgo: 5 },
  { list: "Home", title: "Cancel unused subscriptions", notes: "Saved $68 a month.", goal: "savings", doneDaysAgo: 2 },
  { list: "Home", title: "Call the bank", notes: "Ask about the card limit.", goal: "savings" },
  { list: "Home", title: "Finish \"Atomic Habits\"", notes: "Make the cue obvious.", goal: "reading", doneDaysAgo: 6 },
  { list: "Home", title: "Finish \"Project Hail Mary\"", notes: "Couldn't put it down.", goal: "reading", doneDaysAgo: 3 },
  { list: "Home", title: "Pick 3 books for December", notes: "One novel at least.", goal: "reading", doneDaysAgo: 1 },
  { list: "Home", title: "Read 20 pages", notes: "Chapter 3 next.", goal: "reading" },
  { list: "Home", title: "Finish \"Deep Work\" ch. 4", notes: "On quitting social media.", goal: "reading" },
  { list: "Home", title: "Order \"The Creative Act\"", notes: "From the local bookshop.", goal: "reading" },
  { list: "Home", title: "Finish A1 verb drills", notes: "Present tense irregulars first.", goal: "spanish" },
  { list: "Home", title: "20 min flashcards before bed", notes: "Anki deck: 500 most common words.", goal: "spanish" },
  { list: "Health", title: "Buy running shoes", notes: "Half a size up.", cover: SHOES },
  { list: "Health", title: "Book a check-up", notes: "A morning slot." },
  { list: "Health", title: "In bed by 11", notes: "The show will be there tomorrow." },
  {
    list: "Family & friends",
    title: "Gift for Mom",
    priority: 2,
    notes: "Something for the garden.",
    subtasks: [["Ask Dad for ideas", true], ["Order by Friday"]],
  },
  { list: "Family & friends", title: "Teach Emma to ride a bike", notes: "Bring plasters." },
  { list: "Family & friends", title: "Plan the weekend trip", notes: "Somewhere by the sea, two nights." },
  { list: "Family & friends", title: "Watch one episode in Spanish", notes: "Spanish subtitles only, no English.", goal: "spanish" },
  { list: "Family & friends", title: "Practice travel phrases for Lisbon", notes: "Ordering food, small talk.", goal: "spanish" },
];

const LISTS: readonly [ListName, string][] = [
  ["Work", "blue"],
  ["Home", "orange"],
  ["Health", "green"],
  ["Family & friends", "pink"],
];

const minuteOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

function coverOf(p: Photo): TaskCover {
  return create(TaskCoverSchema, { source: CoverSource.UNSPLASH, ref: p.raw, color: p.color, focusX: 50, focusY: p.focusY ?? 50, photoId: p.id, authorName: p.name, authorUsername: p.user });
}

/**
 * The demo's Google calendars (external calendars, ADR 0045): two connected accounts, a job's and a home's, each with calendars
 * a visitor can show, hide and recolour, and a few events beside the story's tasks — read-only cards and bars.
 */
const CALENDARS = [
  { name: "Meetings", account: "work@example.com", color: "blue", own: true },
  { name: "Team OOO", account: "work@example.com", color: "amber", own: false },
  { name: "Family", account: "home@example.com", color: "pink", own: true },
  { name: "Birthdays", account: "home@example.com", color: "purple", own: false },
  { name: "Football", account: "home@example.com", color: "green", own: false },
] as const;

const EVENTS: readonly ({ title: string; calendar: (typeof CALENDARS)[number]["name"]; day: number } & (
  | { from: string; to: string; recurring?: true; meet?: true; response?: EventResponse }
  | { allDay: true }
))[] = [
  { title: "Weekly sync", calendar: "Meetings", day: 1, from: "09:00", to: "09:30", recurring: true, meet: true },
  { title: "Design review", calendar: "Meetings", day: 0, from: "15:30", to: "16:30", response: EventResponse.TENTATIVE },
  { title: "1:1 with Maya", calendar: "Meetings", day: 2, from: "14:00", to: "14:30", meet: true, response: EventResponse.ACCEPTED },
  { title: "Hiring call", calendar: "Meetings", day: -1, from: "14:00", to: "15:00", meet: true, response: EventResponse.ACCEPTED },
  { title: "Team offsite", calendar: "Meetings", day: 3, allDay: true },
  { title: "Sam out", calendar: "Team OOO", day: 4, allDay: true },
  { title: "Swimming lesson", calendar: "Family", day: -1, from: "16:00", to: "17:00", recurring: true },
  { title: "School concert", calendar: "Family", day: 1, from: "16:30", to: "18:00" },
  { title: "Leo's birthday", calendar: "Birthdays", day: 0, allDay: true },
  { title: "Reds – Blues", calendar: "Football", day: -1, from: "20:00", to: "21:45" },
];

export interface DemoSeedOptions {
  /** The visitor's today, in `zone`. */
  today: PlainDate;
  /** The visitor's IANA zone: timed tasks are wall times there. */
  zone: string;
  /** Tasks that end before it are done. */
  now: Instant;
  userId: string;
  workspaceId: string;
}

export function demoSnapshot(o: DemoSeedOptions): Snapshot {
  const { zone, workspaceId } = o;
  const day = (offset: number) => o.today.add({ days: offset });
  const stamp = timestampOf(o.now);

  const listKeys = evenKeys(LISTS.length);
  const ids = new Map<ListName, string>([["Inbox", uuidv7()]]);
  const lists: List[] = [create(ListSchema, { id: ids.get("Inbox")!, workspaceId, name: "Inbox", kind: ListKind.INBOX, sortKey: "a", createdAt: stamp, updatedAt: stamp })];
  LISTS.forEach(([name, color], i) => {
    const id = uuidv7();
    ids.set(name, id);
    lists.push(create(ListSchema, { id, workspaceId, name, color, kind: ListKind.CUSTOM, sortKey: listKeys[i]!, createdAt: stamp, updatedAt: stamp }));
  });

  const goalKeys = evenKeys(3);
  const goalIds = new Map<GoalKey, string>([
    ["savings", uuidv7()],
    ["reading", uuidv7()],
    ["spanish", uuidv7()],
  ]);
  const goals: Goal[] = [
    create(GoalSchema, {
      id: goalIds.get("savings")!,
      workspaceId,
      title: "Save $10,000",
      color: "green",
      prefix: "$",
      unit: "",
      startValue: 0,
      startDate: isoDate(day(-60)),
      targetValue: 10000,
      deadline: isoDate(day(60)),
      milestones: [2500, 5000, 7500],
      sortKey: goalKeys[0]!,
      createdAt: stamp,
      updatedAt: stamp,
    }),
    create(GoalSchema, {
      id: goalIds.get("reading")!,
      workspaceId,
      title: "Read 24 books",
      color: "blue",
      prefix: "",
      unit: "books",
      startValue: 0,
      startDate: isoDate(day(-90)),
      targetValue: 24,
      deadline: isoDate(day(90)),
      milestones: [6, 12, 18],
      sortKey: goalKeys[1]!,
      createdAt: stamp,
      updatedAt: stamp,
    }),
    create(GoalSchema, {
      id: goalIds.get("spanish")!,
      workspaceId,
      title: "Learn Spanish",
      color: "orange",
      prefix: "",
      unit: "hours",
      startValue: 0,
      startDate: isoDate(day(0)),
      targetValue: 100,
      deadline: isoDate(day(90)),
      milestones: [25, 50, 75],
      sortKey: goalKeys[2]!,
      createdAt: stamp,
      updatedAt: stamp,
    }),
  ];
  const goalCheckins: GoalCheckin[] = [
    ...[
      [-50, 1200],
      [-36, 2800],
      [-22, 4400],
      [-10, 5600],
      [-1, 6800],
    ].map(([offset, value]) =>
      create(GoalCheckinSchema, {
        id: uuidv7(),
        workspaceId,
        goalId: goalIds.get("savings")!,
        date: isoDate(day(offset!)),
        value: value!,
        source: CheckinSource.MANUAL,
        createdAt: stamp,
        updatedAt: stamp,
      }),
    ),
    ...[
      [-72, 4],
      [-48, 8],
      [-24, 11],
      [-3, 15],
    ].map(([offset, value]) =>
      create(GoalCheckinSchema, {
        id: uuidv7(),
        workspaceId,
        goalId: goalIds.get("reading")!,
        date: isoDate(day(offset!)),
        value: value!,
        source: CheckinSource.MANUAL,
        createdAt: stamp,
        updatedAt: stamp,
      }),
    ),
  ];

  // The week from Monday: its days outside the story get a plain day, so the opening week is full.
  const monday = -(o.today.dayOfWeek - 1);
  const filled: Timed[] = [];
  for (let d = monday; d < monday + 7; d++) {
    if (d < STORY_FROM || d > STORY_TO) for (const f of fillOf(day(d))) filled.push({ ...f, day: d });
  }
  const timed = [...TIMED, ...filled];

  const seeds = [...timed, ...ALL_DAY, ...LOOSE];
  const keys = evenKeys(seeds.length + seeds.reduce((n, s) => n + (s.subtasks?.length ?? 0), 0));
  let next = 0;
  const tasks: Task[] = [];

  function add(s: Seed, schedule: MessageInitShape<typeof TaskSchema>, done: boolean, completedAt: Instant = o.now): void {
    const id = uuidv7();
    const listId = ids.get(s.list)!;
    const closed = (at: Instant) => ({ status: TaskStatus.DONE, completedAt: timestampOf(at) });
    tasks.push(
      create(TaskSchema, {
        id,
        workspaceId,
        listId,
        title: s.title,
        descriptionMd: s.notes,
        priority: s.priority ?? 0,
        status: TaskStatus.TODO,
        sortKey: keys[next++]!,
        createdAt: stamp,
        updatedAt: stamp,
        ...(s.cover ? { cover: coverOf(s.cover) } : {}),
        ...(s.goal ? { goalId: goalIds.get(s.goal)! } : {}),
        ...schedule,
        ...(done ? closed(completedAt) : {}),
      }),
    );
    for (const [title, subDone] of s.subtasks ?? []) {
      tasks.push(
        create(TaskSchema, {
          id: uuidv7(),
          workspaceId,
          listId,
          parentTaskId: id,
          title,
          status: TaskStatus.TODO,
          scheduleKind: ScheduleKind.NONE,
          sortKey: keys[next++]!,
          createdAt: stamp,
          updatedAt: stamp,
          ...(subDone || done ? closed(completedAt) : {}),
        }),
      );
    }
  }

  for (const s of timed) {
    const start = atWallTime(day(s.day), minuteOf(s.from), zone);
    const end = atWallTime(day(s.day), minuteOf(s.to), zone);
    add(s, { scheduleKind: ScheduleKind.TIMED, startAt: timestampOf(start), endAt: timestampOf(end), tz: zone }, end.epochMilliseconds <= o.now.epochMilliseconds);
  }
  for (const s of ALL_DAY) add(s, { scheduleKind: ScheduleKind.ALL_DAY, startDate: isoDate(day(s.from)), endDate: isoDate(day(s.to)) }, false);
  for (const s of LOOSE) {
    const doneAt = s.doneDaysAgo !== undefined ? atWallTime(day(-s.doneDaysAgo), 18 * 60, zone) : o.now;
    add(s, { scheduleKind: ScheduleKind.NONE }, s.doneDaysAgo !== undefined, doneAt);
  }

  const settings = create(UserSettingsSchema, { id: uuidv7(), workspaceId, userId: o.userId, weekStart: 1, timezone: zone, hideCompleted: true, nightHidden: true, mascotLighting: MascotLighting.CLASSIC, motto: "Small steps, every day.", createdAt: stamp, updatedAt: stamp });
  const accounts = [...new Set(CALENDARS.map((c) => c.account))].map((email) =>
    create(CalendarAccountSchema, {
      id: uuidv7(),
      workspaceId,
      userId: o.userId,
      provider: CalendarProvider.GOOGLE,
      email,
      displayName: email === "work@example.com" ? "Work" : "Home",
      state: CalendarAccountState.OK,
      lastSyncedAt: stamp,
      createdAt: stamp,
      updatedAt: stamp,
    }),
  );
  const calendarKeys = evenKeys(CALENDARS.length);
  const calendars = CALENDARS.map(({ name, account, color, own }, i) =>
    create(ExternalCalendarSchema, {
      id: uuidv7(),
      workspaceId,
      accountId: accounts.find((a) => a.email === account)!.id,
      name,
      color,
      primary: own,
      hidden: true,
      access: own ? CalendarAccess.OWNER : CalendarAccess.READER,
      loadState: CalendarLoadState.LOADED,
      sortKey: calendarKeys[i]!,
      createdAt: stamp,
      updatedAt: stamp,
    }),
  );
  const calendarOf = new Map(calendars.map((c) => [c.name, c.id]));
  const events: ExternalEvent[] = EVENTS.map((ev) => {
    const common = {
      id: uuidv7(),
      workspaceId,
      calendarId: calendarOf.get(ev.calendar)!,
      title: ev.title,
      response: EventResponse.NONE,
      kind: ev.calendar === "Team OOO" ? EventKind.OUT_OF_OFFICE : EventKind.DEFAULT,
      htmlLink: "https://calendar.google.com/",
      createdAt: stamp,
      updatedAt: stamp,
    };
    if ("allDay" in ev) return create(ExternalEventSchema, { ...common, scheduleKind: ScheduleKind.ALL_DAY, startDate: isoDate(day(ev.day)), endDate: isoDate(day(ev.day)) });
    return create(ExternalEventSchema, {
      ...common,
      scheduleKind: ScheduleKind.TIMED,
      startAt: timestampOf(atWallTime(day(ev.day), minuteOf(ev.from), zone)),
      endAt: timestampOf(atWallTime(day(ev.day), minuteOf(ev.to), zone)),
      tz: zone,
      recurring: ev.recurring ?? false,
      conferenceUrl: ev.meet ? "https://meet.google.com/abc-defg-hij" : "",
      response: ev.response ?? EventResponse.NONE,
    });
  });
  return create(SnapshotSchema, {
    syncId: 1n,
    workspace: { id: workspaceId, name: "Demo", kind: "personal" },
    lists,
    tasks,
    userSettings: [settings],
    calendarAccounts: accounts,
    externalCalendars: calendars,
    externalEvents: events,
    goals,
    goalCheckins,
    // Editing is never paused in the demo (ADR 0064): no billing, as a self-hosted server sends.
    entitlements: [create(EntitlementSchema, { id: o.userId, workspaceId, userId: o.userId, plan: Plan.UNLIMITED })],
  });
}
