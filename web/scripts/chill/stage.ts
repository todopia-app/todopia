// The app as the pictures of chillplanner.com show it (`media.mjs`): the real shell, with its side menu, over an engine in
// memory. No account, no server: the page opens it on a dev server by answering `/app/<page>` with an empty document that
// loads this module. Aria's planner (`life/domain/sample-state.ts`) in the language of the page, her week in todopia's calendar.
import { create } from "@bufbuild/protobuf";
import { mount } from "svelte";
import "../../src/lib/core/i18n";
import "../../src/app/app.css";
import { createDemoAccount, createDemoAuth } from "../../src/app/demo/account";
import { DEMO_USER_ID, DEMO_WORKSPACE_ID, demoSnapshot } from "../../src/app/demo/seed";
import { createDemoStorage } from "../../src/app/demo/storage";
import Shell from "../../src/app/Shell.svelte";
import { uuidv7 } from "../../src/lib/core/id";
import { evenKeys } from "../../src/lib/core/order";
import { LifePages, ScheduleKind, TaskSchema, TaskStatus, TimeFormat, WeatherMode } from "../../src/lib/core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, deviceZone, isoDate, localDay, nowInstant, timestampOf } from "../../src/lib/core/time";
import { createSyncEngine } from "../../src/lib/sync";
import { loadSample, type Language } from "../../src/lib/life/words/speech";
import { WEEK_WORDS } from "./week.mjs";

const language = localStorage.getItem("tp.lang") ?? "en";
const words = await loadSample(language as Language);
/** What a week has besides the sample's own events. */
const MORE = WEEK_WORDS[language]!;

const zone = deviceZone();
const now = nowInstant();
const today = localDay(now, zone);
const snapshot = demoSnapshot({ today, zone, now, userId: DEMO_USER_ID, workspaceId: DEMO_WORKSPACE_ID });
// Only what the $9.99 has: no calendars of other services.
snapshot.calendarAccounts = [];
snapshot.externalCalendars = [];
snapshot.externalEvents = [];
snapshot.goals = [];
snapshot.goalCheckins = [];
const [inbox, work, home, me, friends] = snapshot.lists.map((list, i) => {
  if (i > 0) list.name = MORE.lists[i - 1]!;
  return list.id;
});
const settings = snapshot.userSettings[0]!;
// As an account made at chillplanner.com begins: with the menu and the life pages.
settings.lifePages = LifePages.ON;
settings.motto = "";
settings.language = language;
settings.hideCompleted = false;
// The calendar writes AM and PM in every language: where they are no words of the language the picture has 24 hours.
settings.timeFormat = ["en", "hi"].includes(language) ? TimeFormat.H12 : TimeFormat.H24;
if (new URLSearchParams(location.search).has("weather")) Object.assign(settings, { weather: WeatherMode.DAY_AND_HOUR, weatherLat: 52.52, weatherLon: 13.4, weatherPlace: "Berlin" });

/** A whole week, or three days on a phone. */
const wide = innerWidth > 767;
/** Something of her own for Saturday: not there yet, waiting over the day (`chip`), or in an hour that was free (`card`). */
const own = new URLSearchParams(location.search).get("own");

/** Day of the week (Monday 0), from, to, list, title. */
const { events: e, tasks: three } = words;
const WEEK: [number, number, number, string, string][] = [
  [0, 9, 9.75, work!, e.kickOff], [0, 10, 12.5, work!, MORE.deep], [0, 13, 14, me!, MORE.lunch], [0, 18, 19, me!, e.swim],
  [1, 9.5, 12, work!, MORE.deep], [1, 14, 15, work!, MORE.email], [1, 18.5, 20.5, me!, e.pottery],
  [2, 9, 11, work!, e.workshop], [2, 12.5, 13.5, friends!, e.coffee], [2, 15, 17, work!, MORE.deep], [2, 18, 18.75, home!, e.groceries],
  [3, 9, 9.75, work!, MORE.email], [3, 11, 13, work!, e.shoot], [3, 19, 21, friends!, e.dinner],
  [4, 9.5, 12, work!, MORE.deep], [4, 13, 14, me!, MORE.lunch], [4, 15, 16, work!, e.review], [4, 20, 22, friends!, e.jazz],
  [5, 10, 11.5, home!, e.fleaMarket], [5, 12.5, 14, me!, e.climbing], [5, 19, 21.5, friends!, e.birthday],
  [6, 11, 13, me!, MORE.walk], [6, 17, 17.5, friends!, MORE.call],
];
const monday = today.subtract({ days: today.dayOfWeek - 1 });
if (own === "card") WEEK.push(wide ? [5, 15, 16.5, me!, MORE.bath] : [5, 8, 9.5, me!, MORE.bath]);
const LOOSE: [string, string][] = [
  [inbox!, MORE.flowers], [inbox!, MORE.photos], [inbox!, MORE.dentist], [work!, MORE.plan], [home!, MORE.passport], [home!, MORE.market], [friends!, MORE.gift],
];
const stamp = timestampOf(now);
const keys = evenKeys(WEEK.length + three.length + LOOSE.length + 1);
let next = 0;
const task = (listId: string, title: string, fields: object, done = false) =>
  create(TaskSchema, { id: uuidv7(), workspaceId: DEMO_WORKSPACE_ID, listId, title, status: done ? TaskStatus.DONE : TaskStatus.TODO, scheduleKind: ScheduleKind.NONE, sortKey: keys[next++]!, createdAt: stamp, updatedAt: stamp, ...(done && { completedAt: stamp }), ...fields });
snapshot.tasks = [
  ...three.map((title, i) => task([work, home, work][i]!, title, { scheduleKind: ScheduleKind.ALL_DAY, startDate: isoDate(today), endDate: isoDate(today) })),
  ...WEEK.map(([day, from, to, list, title]) => {
    const at = (hour: number) => atWallTime(monday.add({ days: day }), Math.round(hour * 60), zone);
    return task(list, title, { scheduleKind: ScheduleKind.TIMED, startAt: timestampOf(at(from)), endAt: timestampOf(at(to)), tz: zone }, at(to).epochMilliseconds <= now.epochMilliseconds);
  }),
  ...(own === "chip" ? [task(me!, MORE.bath, { scheduleKind: ScheduleKind.ALL_DAY, startDate: isoDate(monday.add({ days: 5 })), endDate: isoDate(monday.add({ days: 5 })) })] : []),
  ...LOOSE.map(([list, title]) => task(list, title, {})),
];

const engine = createSyncEngine({ workspaceId: DEMO_WORKSPACE_ID, baseUrl: "", local: { snapshot } });
await engine.start();
mount(Shell, { target: document.getElementById("app")!, props: { account: createDemoAccount(engine), auth: createDemoAuth(), storage: wide ? createDemoStorage(innerWidth, 7) : createDemoStorage(innerWidth), calendarOpenOn: (day: number) => (wide ? day - (today.dayOfWeek - 1) : day) } });
// Without a server the shell says so; a planner at home does not.
document.head.append(Object.assign(document.createElement("style"), { textContent: '[data-sync] { visibility: hidden }' }));
