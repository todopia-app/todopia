import { create, equals, fromBinary } from "@bufbuild/protobuf";
import { execFileSync } from "node:child_process";
import { IDBFactory } from "fake-indexeddb";
import { inject, describe, expect, it } from "vitest";
import { uuidv7 } from "../../src/lib/core/id";
import {
  EntityKind,
  ListKind,
  ListSchema,
  Op,
  RejectCode,
  ScheduleKind,
  TaskSchema,
  TaskStatus,
  TimeFormat,
  UserSettingsSchema,
  type List,
  type Task,
  type UserSettings,
} from "../../src/lib/core/pb/todopia/sync/v1/entities_pb";
import {
  MutationSchema,
  PullResponseSchema,
  SnapshotSchema,
  type Mutation,
} from "../../src/lib/core/pb/todopia/sync/v1/sync_pb";
import { createSyncEngine, type RejectInfo, type SyncEngine } from "../../src/lib/sync";
import { PROTOCOL_VERSION } from "../../src/lib/sync/transport";

/** The headers of a direct HTTP sync request (the engine's transport sends its own). */
const syncHeaders = { "X-TP-Protocol": String(PROTOCOL_VERSION) };

// End-to-end convergence: real SyncEngines (Node + fake-indexeddb) against the real Go server and
// Postgres (see global-setup.ts). SYNC_E2E_SEED=<seed> replays the generator's random stream, but
// NOT the exact operation sequence: which operation is chosen depends on what each engine has
// received by then, which depends on network timing. On failure the issued mutations are dumped
// per client.

const env = () => inject("syncE2E");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface Session {
  userId: string;
  workspaceId: string;
  cookie: string;
}

let emailN = 0;
function makeSession(): Session {
  const { workerBin, databaseUrl } = env();
  // --onboarding: the account keeps the welcome tour pending, so dev-session writes no settings change of its own.
  const out = execFileSync(workerBin, ["dev-session", "--email", `e2e-${Date.now()}-${emailN++}@example.test`, "--onboarding"], {
    env: { PATH: process.env.PATH ?? "", TP_ENV: "dev", DATABASE_URL: databaseUrl },
    encoding: "utf8",
  });
  const j = JSON.parse(out.trim()) as { user_id: string; workspace_id: string; session: string };
  return { userId: j.user_id, workspaceId: j.workspace_id, cookie: `tp_session=${j.session}` };
}

function authedFetch(cookie: string): typeof fetch {
  return (input, init) => {
    const h = new Headers(init?.headers);
    h.set("cookie", cookie);
    return fetch(input, { ...init, headers: h });
  };
}

/** Per-client fault injection: while set, every new WebSocket fails and (if `fetchDown`) so does fetch. */
interface Gate {
  failConnects: number; // number of upcoming connects to fail; Infinity = until reset
  fetchDown: boolean;
}

interface Client {
  engine: SyncEngine;
  sockets: WebSocket[];
  factory: IDBFactory;
  gate: Gate;
  /** Requests this client's fetch made, "METHOD /path". */
  reqs: string[];
  /** Every mutation issued through this client, for the failure dump. */
  log: string[];
  mutate(ms: Mutation[]): void;
}

interface World {
  rejects: RejectInfo[];
  issued: Set<string>;
}

async function startClient(s: Session, world: World, factory: IDBFactory, prev?: Client): Promise<Client> {
  const sockets: WebSocket[] = prev?.sockets ?? [];
  const gate: Gate = prev?.gate ?? { failConnects: 0, fetchDown: false };
  const reqs: string[] = prev?.reqs ?? [];
  const log: string[] = prev?.log ?? [];
  const af = authedFetch(s.cookie);
  const engine = createSyncEngine({
    workspaceId: s.workspaceId,
    baseUrl: env().baseUrl,
    storage: factory,
    fetch: (input, init) => {
      if (gate.fetchDown) return Promise.reject(new TypeError("fetch gated"));
      reqs.push(`${init?.method ?? "GET"} ${new URL(String(input)).pathname}`);
      return af(input, init);
    },
    connect: (url) => {
      const WS = WebSocket as unknown as new (u: string, o?: object) => WebSocket;
      let ws: WebSocket;
      if (gate.failConnects > 0) {
        gate.failConnects--;
        ws = new WS("ws://127.0.0.1:1"); // nothing listens: the attempt fails
      } else {
        ws = new WS(url, { headers: { cookie: s.cookie } });
      }
      sockets.push(ws);
      return ws;
    },
  });
  engine.onReject((r) => world.rejects.push(r));
  await engine.start();
  return {
    engine,
    sockets,
    factory,
    gate,
    reqs,
    log,
    mutate(ms) {
      for (const m of ms) {
        world.issued.add(m.clientMutId);
        log.push(`${Op[m.op]} ${EntityKind[m.entity]} ${m.id} mut=${m.clientMutId} paths=${m.mask?.paths.join(",") ?? ""}`);
      }
      engine.mutate(ms);
    },
  };
}

/** Keys of the persisted outbox, read straight from IndexedDB (no engine involved). */
function rawOutboxIds(f: IDBFactory): Promise<string[]> {
  return new Promise((res, rej) => {
    const r = f.open("todopia");
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const db = r.result;
      const q = db.transaction("outbox").objectStore("outbox").getAllKeys();
      q.onerror = () => rej(q.error);
      q.onsuccess = () => {
        db.close();
        res(q.result as string[]);
      };
    };
  });
}

// ---- server state -------------------------------------------------------------------------

interface ServerState {
  lists: Map<string, List>;
  tasks: Map<string, Task>;
  /** The member's settings row (one per workspace), once its change is in the log. */
  settings?: UserSettings;
  lastSyncId: bigint;
  ops: Map<Op, number>;
  /** Every non-empty client_mut_id in the change log (cascade and restore changes carry it too). */
  mutIds: Set<string>;
}

async function serverState(s: Session): Promise<ServerState> {
  const f = authedFetch(s.cookie);
  const st: ServerState = { lists: new Map(), tasks: new Map(), lastSyncId: 0n, ops: new Map(), mutIds: new Set() };
  let since = 0n;
  for (;;) {
    const res = await f(`${env().baseUrl}/sync/pull?ws=${s.workspaceId}&since=${since}`, { headers: syncHeaders });
    if (res.status !== 200) throw new Error(`pull ${res.status}`);
    const p = fromBinary(PullResponseSchema, new Uint8Array(await res.arrayBuffer()));
    for (const c of p.changes) {
      if (c.clientMutId) st.mutIds.add(c.clientMutId);
      st.ops.set(c.op, (st.ops.get(c.op) ?? 0) + 1);
      if (c.row.case === "list") st.lists.set(c.entityId, c.row.value);
      else if (c.row.case === "task") st.tasks.set(c.entityId, c.row.value);
      else if (c.row.case === "userSettings") st.settings = c.row.value;
      else if (c.entity === EntityKind.LIST) st.lists.delete(c.entityId); // PURGE
      else if (c.entity === EntityKind.TASK) st.tasks.delete(c.entityId);
    }
    since = p.toSyncId;
    st.lastSyncId = p.toSyncId;
    if (!p.hasMore) return st;
  }
}

async function snapshot(s: Session) {
  const res = await authedFetch(s.cookie)(`${env().baseUrl}/sync/bootstrap?ws=${s.workspaceId}`, { headers: syncHeaders });
  return fromBinary(SnapshotSchema, new Uint8Array(await res.arrayBuffer()));
}

/** Differences between an engine's view and the server; empty when equal. */
function diff(name: string, e: SyncEngine, st: ServerState): string[] {
  const out: string[] = [];
  const cmp = (kind: string, mine: ReadonlyMap<string, List | Task>, srv: Map<string, List | Task>) => {
    for (const [id, row] of mine) {
      const o = srv.get(id);
      if (!o) out.push(`${name}: ${kind} ${id} not on server`);
      else if (!equals(kind === "list" ? ListSchema : TaskSchema, row as never, o as never)) {
        out.push(`${name}: ${kind} ${id} differs: ${JSON.stringify(row, (_, v) => (typeof v === "bigint" ? String(v) : v))} vs server ${JSON.stringify(o, (_, v) => (typeof v === "bigint" ? String(v) : v))}`);
      }
    }
    for (const id of srv.keys()) if (!mine.has(id)) out.push(`${name}: ${kind} ${id} missing`);
  };
  cmp("list", e.lists, st.lists);
  cmp("task", e.tasks, st.tasks);
  const mine = [...e.settings.values()];
  if (mine.length !== 1) out.push(`${name}: ${mine.length} settings rows`);
  else if (st.settings === undefined || !equals(UserSettingsSchema, mine[0]!, st.settings)) {
    out.push(`${name}: settings differ: ${JSON.stringify(mine[0], (_, v) => (typeof v === "bigint" ? String(v) : v))} vs server ${JSON.stringify(st.settings, (_, v) => (typeof v === "bigint" ? String(v) : v))}`);
  }
  return out;
}

async function converge(s: Session, clients: Client[], timeoutMs = 90_000): Promise<{ st: ServerState; problems: string[] }> {
  const deadline = Date.now() + timeoutMs;
  let problems: string[] = [];
  let st = await serverState(s);
  while (Date.now() < deadline) {
    st = await serverState(s);
    problems = clients.flatMap((c, i) => {
      const d = diff(`engine${i}`, c.engine, st);
      if (c.engine.status !== "synced") d.push(`engine${i}: status ${c.engine.status}`);
      return d;
    });
    if (problems.length === 0) {
      await sleep(400); // stable? nothing may still be in flight
      const again = await serverState(s);
      if (again.lastSyncId === st.lastSyncId && clients.every((c) => c.engine.status === "synced")) {
        st = again;
        return { st, problems: [] };
      }
      continue;
    }
    await sleep(250);
  }
  return { st, problems };
}

// ---- random operations --------------------------------------------------------------------

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KEY_DIGITS = "123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

type Init<T> = Omit<Partial<T>, "$typeName" | "$unknown">;

class Gen {
  trashRoots: { entity: EntityKind; id: string; batch: string }[] = [];
  /** Entities the scripted block asserts exact effects on: random ops leave them alone. */
  protect = new Set<string>();
  constructor(readonly r: () => number) {}
  int(n: number) {
    return Math.floor(this.r() * n);
  }
  pick<T>(a: readonly T[]): T | undefined {
    return a.length ? a[this.int(a.length)] : undefined;
  }
  key() {
    let k = "";
    for (let i = 1 + this.int(3); i > 0; i--) k += KEY_DIGITS[this.int(KEY_DIGITS.length)];
    return k;
  }
  word() {
    return `w${this.int(1000)}`;
  }

  listMut(op: Op, id: string, over: Init<List> = {}, paths?: string[], trashBatchId = ""): Mutation {
    return create(MutationSchema, {
      clientMutId: uuidv7(),
      entity: EntityKind.LIST,
      id,
      op,
      trashBatchId,
      mask: paths ? { paths } : undefined,
      patch: op === Op.CREATE || op === Op.UPDATE ? { case: "list", value: create(ListSchema, { id, ...over }) } : { case: undefined },
    });
  }
  taskMut(op: Op, id: string, over: Init<Task> = {}, paths?: string[], trashBatchId = ""): Mutation {
    return create(MutationSchema, {
      clientMutId: uuidv7(),
      entity: EntityKind.TASK,
      id,
      op,
      trashBatchId,
      mask: paths ? { paths } : undefined,
      patch: op === Op.CREATE || op === Op.UPDATE ? { case: "task", value: create(TaskSchema, { id, ...over }) } : { case: undefined },
    });
  }

  /** An UPDATE of the member's settings row (clients never create or delete it). */
  settingsMut(id: string, over: Init<UserSettings>, paths: string[]): Mutation {
    return create(MutationSchema, {
      clientMutId: uuidv7(),
      entity: EntityKind.USER_SETTINGS,
      id,
      op: Op.UPDATE,
      mask: { paths },
      patch: { case: "userSettings", value: create(UserSettingsSchema, { id, ...over }) },
    });
  }

  /** One random settings UPDATE: one to three of the fields. */
  randomSettings(row: UserSettings): Mutation {
    const fields: [string, Init<UserSettings>][] = [
      ["week_start", { weekStart: this.int(8) }],
      ["time_format", { timeFormat: this.pick([TimeFormat.UNSPECIFIED, TimeFormat.H24, TimeFormat.H12])! }],
      ["default_duration_min", { defaultDurationMin: 5 * (1 + this.int(288)) }],
    ];
    const chosen = fields.filter(() => this.r() < 0.5);
    if (chosen.length === 0) chosen.push(fields[this.int(fields.length)]!);
    return this.settingsMut(row.id, Object.assign({}, ...chosen.map((c) => c[1])), chosen.map((c) => c[0]));
  }

  /** One random mutation based on the engine's visible state. */
  next(e: SyncEngine, force?: "create"): Mutation {
    const settings = [...e.settings.values()][0];
    if (settings && !force && this.r() < 0.04) return this.randomSettings(settings);
    const lists = [...e.lists.values()].filter((l) => !this.protect.has(l.id));
    const tasks = [...e.tasks.values()].filter((t) => !this.protect.has(t.id));
    const liveL = lists.filter((l) => !l.deletedAt);
    const liveT = tasks.filter((t) => !t.deletedAt);
    const custom = liveL.filter((l) => l.kind === ListKind.CUSTOM);
    const roll = force ? 0 : this.int(100);
    const createList = () =>
      this.listMut(
        Op.CREATE,
        uuidv7(),
        {
          parentId: this.r() < 0.3 ? "" : (this.pick(liveL)?.id ?? ""),
          name: this.word(),
          color: this.r() < 0.5 ? "" : "blue",
          emoji: "",
          sortKey: this.key(),
          kind: ListKind.CUSTOM,
        },
        ["parent_id", "name", "color", "emoji", "sort_key", "kind"],
      );
    const createTask = () => {
      // A client whose bootstrap has not landed yet holds no list (the loop does not yield between steps).
      const list = this.pick(liveL);
      if (!list) return createList();
      const par = this.r() < 0.3 ? this.pick(liveT.filter((t) => t.listId === list.id)) : undefined;
      return this.taskMut(
        Op.CREATE,
        uuidv7(),
        {
          listId: list.id,
          parentTaskId: par?.id ?? "",
          title: this.word(),
          status: TaskStatus.TODO,
          priority: this.int(4),
          sortKey: this.key(),
          scheduleKind: ScheduleKind.NONE,
        },
        ["list_id", "parent_task_id", "title", "description_md", "status", "priority", "sort_key", "schedule_kind"],
      );
    };
    if (roll < 10) return createList();
    if (roll < 38 || (liveT.length === 0 && roll < 80)) return createTask();
    if (roll < 45) {
      const l = this.pick(custom);
      if (!l) return createList();
      const fields: [string, Init<List>][] = [
        ["name", { name: this.word() }],
        ["color", { color: this.r() < 0.5 ? "" : "amber" }],
        ["emoji", { emoji: this.r() < 0.5 ? "" : "x" }],
        ["sort_key", { sortKey: this.key() }],
      ];
      const chosen = fields.filter(() => this.r() < 0.5);
      if (chosen.length === 0) chosen.push(fields[0]!);
      return this.listMut(Op.UPDATE, l.id, Object.assign({}, ...chosen.map((c) => c[1])), chosen.map((c) => c[0]));
    }
    if (roll < 65) {
      const t = this.pick(liveT)!;
      const fields: [string[], Init<Task>][] = [
        [["title"], { title: this.word() }],
        [["description_md"], { descriptionMd: this.r() < 0.4 ? "" : this.word() }],
        [["status"], { status: this.pick([TaskStatus.BACKLOG, TaskStatus.TODO, TaskStatus.DONE])! }],
        [["priority"], { priority: this.int(4) }],
        [["sort_key"], { sortKey: this.key() }],
        [
          ["schedule_kind", "start_date", "end_date"],
          this.r() < 0.5
            ? { scheduleKind: ScheduleKind.NONE }
            : { scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-03-05", endDate: "2026-03-07" },
        ],
      ];
      const chosen = fields.filter(() => this.r() < 0.4);
      if (chosen.length === 0) chosen.push(fields[0]!);
      return this.taskMut(
        Op.UPDATE,
        t.id,
        Object.assign({}, ...chosen.map((c) => c[1])),
        chosen.flatMap((c) => c[0]),
      );
    }
    if (roll < 71) {
      const l = this.pick(custom);
      if (!l) return createList();
      const parent = this.r() < 0.15 ? undefined : this.pick(liveL.filter((x) => x.id !== l.id));
      return this.listMut(Op.UPDATE, l.id, { parentId: parent?.id ?? "" }, ["parent_id"]);
    }
    if (roll < 79) {
      const t = this.pick(liveT)!;
      const list = this.pick(liveL)!;
      const par = this.r() < 0.4 ? this.pick(liveT.filter((x) => x.id !== t.id && x.listId === list.id)) : undefined;
      return this.taskMut(Op.UPDATE, t.id, { listId: list.id, parentTaskId: par?.id ?? "" }, ["list_id", "parent_task_id"]);
    }
    if (roll < 88) {
      const batch = uuidv7();
      const t = this.r() < 0.7 ? this.pick(liveT) : undefined;
      const l = t ? undefined : this.pick(custom);
      const target = t ?? l;
      if (!target) return createTask();
      const entity = t ? EntityKind.TASK : EntityKind.LIST;
      this.trashRoots.push({ entity, id: target.id, batch });
      return t ? this.taskMut(Op.DELETE, t.id, {}, undefined, batch) : this.listMut(Op.DELETE, l!.id, {}, undefined, batch);
    }
    if (roll < 94) {
      // A RESTORE names its batch: the engine restores every row of it (ADR 0016).
      const r = this.pick(this.trashRoots);
      if (!r) return createTask();
      return r.entity === EntityKind.TASK ? this.taskMut(Op.RESTORE, r.id, {}, undefined, r.batch) : this.listMut(Op.RESTORE, r.id, {}, undefined, r.batch);
    }
    if (roll < 97) {
      // Delete forever: a PURGE with the batch id purges the batch and what is nested in it.
      const r = this.pick(this.trashRoots);
      if (!r) return createTask();
      return r.entity === EntityKind.TASK ? this.taskMut(Op.PURGE, r.id, {}, undefined, r.batch) : this.listMut(Op.PURGE, r.id, {}, undefined, r.batch);
    }
    // purge a trashed entity without children (as far as this engine knows)
    const hasKids = (id: string) =>
      lists.some((l) => l.parentId === id) || tasks.some((t) => t.listId === id || t.parentTaskId === id);
    const tt = this.pick(tasks.filter((t) => t.deletedAt && !hasKids(t.id)));
    if (tt) return this.taskMut(Op.PURGE, tt.id);
    const tl = this.pick(lists.filter((l) => l.deletedAt && l.kind === ListKind.CUSTOM && !hasKids(l.id)));
    if (tl) return this.listMut(Op.PURGE, tl.id);
    return createTask();
  }
}

const TASK_CREATE_PATHS = ["list_id", "parent_task_id", "title", "description_md", "status", "priority", "sort_key", "schedule_kind"];

async function waitFor(cond: () => boolean, what: string, ms = 30_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(20);
  }
}

const rejectName = (c: number) => RejectCode[c] ?? String(c);

describe("sync end to end", () => {
  it("three clients converge under random operations, socket drops, a restart and the HTTP fallback", async () => {
    const seed = process.env.SYNC_E2E_SEED ? Number(process.env.SYNC_E2E_SEED) : Math.floor(Math.random() * 2 ** 31);
    console.log(`sync-e2e seed: ${seed} (replay: SYNC_E2E_SEED=${seed})`);
    const gen = new Gen(prng(seed));
    const s = makeSession();
    const world: World = { rejects: [], issued: new Set() };
    const clients: Client[] = [];
    const scripted: { t: string; u: string; k: string; kb: string }[] = [];
    const batchScripted: { kept: string[]; purged: string[] }[] = [];
    let unsyncedDrops = 0;
    try {
      for (let i = 0; i < 3; i++) clients.push(await startClient(s, world, new IDBFactory()));
      const N = 150;
      let restarted = false;
      for (let i = 0; i < N; i++) {
        const c = clients[gen.int(clients.length)]!;
        // a few creates first so there is something to work on
        c.mutate([gen.next(c.engine, i < 8 ? "create" : undefined)]);
        if (gen.r() < 0.06) clients[gen.int(clients.length)]!.sockets.at(-1)?.close();

        if (i === 25) {
          // Deterministic drop of an OPEN socket while the client still has unsent work.
          const v = clients[0]!;
          await waitFor(() => v.sockets.at(-1)?.readyState === 1 && v.engine.status === "synced", "client 0 synced");
          v.mutate([gen.next(v.engine)]);
          expect(v.engine.status, "a fresh mutation leaves the client unsynced").not.toBe("synced");
          v.sockets.at(-1)!.close();
          unsyncedDrops++;
        }
        if (i === 35) {
          // HTTP fallback: every WebSocket attempt of client 2 fails (3 failures switch it to
          // polling + POST) until op 110. Work issued meanwhile must go through POST /sync/push.
          const v = clients[2]!;
          v.gate.failConnects = Infinity;
          v.sockets.at(-1)?.close();
          v.mutate([gen.next(v.engine)]);
          await waitFor(() => v.reqs.includes("POST /sync/push"), "a POST /sync/push in the HTTP fallback", 60_000);
        }
        if (i === 110) clients[2]!.gate.failConnects = 0;

        if (i === 45 || i === 115) {
          // A scripted block, pushed as one batch so it cannot be interleaved with other clients:
          // guarantees the run contains an accepted DELETE, RESTORE and PURGE with exact results, and
          // a row that stays in the trash (`k`): the random operations may restore or purge every row
          // they deleted (seed 1432955411: six deletes, then 24 restores and purges of them), and the
          // snapshot and the fresh profile must still be checked with a trash.
          const inbox = [...c.engine.lists.values()].find((l) => l.kind === ListKind.INBOX)!;
          const mk = (id: string) =>
            gen.taskMut(Op.CREATE, id, { listId: inbox.id, title: "scripted", status: TaskStatus.TODO, sortKey: gen.key(), scheduleKind: ScheduleKind.NONE }, TASK_CREATE_PATHS);
          const t = uuidv7();
          const u = uuidv7();
          const k = uuidv7();
          const bt = uuidv7();
          const kb = uuidv7();
          gen.protect.add(t).add(u).add(k);
          scripted.push({ t, u, k, kb });
          c.mutate([
            mk(t),
            mk(u),
            gen.taskMut(Op.DELETE, t, {}, undefined, bt),
            gen.taskMut(Op.RESTORE, t, {}, undefined, bt),
            gen.taskMut(Op.DELETE, u, {}, undefined, uuidv7()),
            gen.taskMut(Op.PURGE, u),
            mk(k),
            gen.taskMut(Op.DELETE, k, {}, undefined, kb),
          ]);
          // Batch ops (ADR 0016) with exact results: list A with two tasks, one deleted before the
          // list (an older batch nested in it); A deleted and restored by batch, then deleted again
          // and purged by batch, which takes the nested older batch too. List B with two tasks:
          // deleted and restored by batch.
          const mkIn = (id: string, listId: string) =>
            gen.taskMut(Op.CREATE, id, { listId, title: "batched", status: TaskStatus.TODO, sortKey: gen.key(), scheduleKind: ScheduleKind.NONE }, TASK_CREATE_PATHS);
          const mkList = (id: string) =>
            gen.listMut(Op.CREATE, id, { parentId: "", name: "batched", color: "", emoji: "", sortKey: gen.key(), kind: ListKind.CUSTOM }, ["parent_id", "name", "color", "emoji", "sort_key", "kind"]);
          const [la, a1, a2, lb, b1, b2] = [uuidv7(), uuidv7(), uuidv7(), uuidv7(), uuidv7(), uuidv7()];
          const [older, first, again, bb] = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];
          for (const id of [la, a1, a2, lb, b1, b2]) gen.protect.add(id);
          batchScripted.push({ kept: [lb, b1, b2], purged: [la, a1, a2] });
          c.mutate([
            mkList(la),
            mkIn(a1, la),
            mkIn(a2, la),
            gen.taskMut(Op.DELETE, a1, {}, undefined, older),
            gen.listMut(Op.DELETE, la, {}, undefined, first),
            gen.listMut(Op.RESTORE, la, {}, undefined, first),
            gen.listMut(Op.DELETE, la, {}, undefined, again),
            gen.listMut(Op.PURGE, la, {}, undefined, again),
            mkList(lb),
            mkIn(b1, lb),
            mkIn(b2, lb),
            gen.listMut(Op.DELETE, lb, {}, undefined, bb),
            gen.listMut(Op.RESTORE, lb, {}, undefined, bb),
          ]);
        }
        if (!restarted && i >= 70) {
          // Restart mid-outbox: hold the link down, queue 4 mutations, stop, check they are in the
          // persisted outbox, then start a new engine over the same IndexedDB.
          restarted = true;
          const old = clients[1]!;
          old.gate.failConnects = Infinity;
          old.gate.fetchDown = true;
          old.sockets.at(-1)?.close();
          await sleep(100);
          const before = old.log.length;
          for (let k = 0; k < 4; k++) old.mutate([gen.next(old.engine)]);
          const queued = old.log.slice(before).map((l) => /mut=(\S+)/.exec(l)![1]!);
          await old.engine.stop();
          const stored = await rawOutboxIds(old.factory);
          for (const id of queued) expect(stored, `seed ${seed}: mutation ${id} missing from the persisted outbox`).toContain(id);
          old.gate.failConnects = 0;
          old.gate.fetchDown = false;
          clients[1] = await startClient(s, world, old.factory, old);
        }
        if (gen.r() < 0.4) await sleep(gen.int(30));
      }
      expect(unsyncedDrops).toBeGreaterThan(0);
      expect(clients[2]!.reqs, "HTTP fallback was used").toContain("POST /sync/push");

      const { st, problems } = await converge(s, clients);
      const rejectSummary = world.rejects.map((r) => rejectName(r.code)).reduce<Record<string, number>>((m, k) => ((m[k] = (m[k] ?? 0) + 1), m), {});
      console.log(`sync-e2e: server sync_id ${st.lastSyncId}, ${st.lists.size} lists, ${st.tasks.size} tasks, ops ${JSON.stringify([...st.ops].map(([o, n]) => [Op[o], n]))}, rejects ${JSON.stringify(rejectSummary)}, issued ${world.issued.size}`);
      expect(problems, `seed ${seed}`).toEqual([]);

      // Per-mutation verdict: every issued mutation is either in the change log or rejected, never
      // both and never neither; nothing in the log was invented.
      const rejected = new Set(world.rejects.map((r) => r.mutation.clientMutId));
      const lost = [...world.issued].filter((id) => !st.mutIds.has(id) && !rejected.has(id));
      const both = [...world.issued].filter((id) => st.mutIds.has(id) && rejected.has(id));
      const foreign = [...st.mutIds].filter((id) => !world.issued.has(id));
      expect({ lost, both, foreign }, `seed ${seed}: mutation verdicts`).toEqual({ lost: [], both: [], foreign: [] });

      // Floors: the run must have exercised the interesting operations.
      for (const op of [Op.CREATE, Op.UPDATE, Op.DELETE, Op.RESTORE, Op.PURGE]) {
        expect(st.ops.get(op) ?? 0, `seed ${seed}: no accepted ${Op[op]}`).toBeGreaterThan(0);
      }
      expect(world.rejects.length, `seed ${seed}: too many rejects`).toBeLessThan(N * 0.6);

      // The scripted blocks have exact results.
      for (const { t, u, k, kb } of scripted) {
        const row = st.tasks.get(t);
        expect(row?.title, `seed ${seed}: scripted task`).toBe("scripted");
        expect(row?.deletedAt, "scripted task restored").toBeUndefined();
        expect(row?.trashBatchId).toBe("");
        expect(st.tasks.has(u), "scripted purged task is gone").toBe(false);
        expect(st.tasks.get(k)?.deletedAt, `seed ${seed}: scripted trashed task stays in the trash`).toBeDefined();
        expect(st.tasks.get(k)?.trashBatchId).toBe(kb);
      }
      for (const { kept, purged } of batchScripted) {
        for (const id of kept) {
          const row = st.lists.get(id) ?? st.tasks.get(id);
          expect(row, `seed ${seed}: batch-restored ${id}`).toBeDefined();
          expect(row?.deletedAt, `seed ${seed}: batch-restored ${id} is live`).toBeUndefined();
        }
        for (const id of purged) expect(st.lists.has(id) || st.tasks.has(id), `seed ${seed}: batch-purged ${id} is gone`).toBe(false);
      }

      // The bootstrap snapshot is exactly the log's rows, live and trashed (ADR 0016: the trash is
      // part of the snapshot; every task is recent, so none is outside the done window), row for row.
      const snap = await snapshot(s);
      expect(snap.lists.map((l) => l.id).sort(), `seed ${seed}`).toEqual([...st.lists.keys()].sort());
      expect(snap.tasks.map((t) => t.id).sort(), `seed ${seed}`).toEqual([...st.tasks.keys()].sort());
      expect([...st.lists.values(), ...st.tasks.values()].some((r) => r.deletedAt), `seed ${seed}: the trash is not empty`).toBe(true);
      for (const l of snap.lists) expect(equals(ListSchema, l, st.lists.get(l.id)!), `snapshot list ${l.id}`).toBe(true);
      for (const t of snap.tasks) expect(equals(TaskSchema, t, st.tasks.get(t.id)!), `snapshot task ${t.id}`).toBe(true);
      expect(snap.userSettings, `seed ${seed}: bootstrap settings`).toHaveLength(1);
      expect(equals(UserSettingsSchema, snap.userSettings[0]!, st.settings!), "snapshot settings").toBe(true);

      // A fresh profile bootstraps the same store, trash included.
      const fresh = await startClient(s, world, new IDBFactory());
      try {
        const seen = await converge(s, [fresh]);
        expect(seen.problems, `seed ${seed}: a fresh profile`).toEqual([]);
        expect(fresh.engine.trashBatches().length, `seed ${seed}: the fresh profile holds the trash`).toBeGreaterThan(0);
      } finally {
        await fresh.engine.stop();
      }

      // Concurrent settings edits: different fields both win, the same field is won by the later
      // arrival (the server orders them; every client must end on the server's row).
      const [a, b] = [clients[0]!, clients[1]!];
      const row = st.settings!;
      const before = st.lastSyncId;
      a.mutate([gen.settingsMut(row.id, { weekStart: row.weekStart === 3 ? 4 : 3 }, ["week_start"])]);
      b.mutate([gen.settingsMut(row.id, { defaultDurationMin: row.defaultDurationMin === 45 ? 50 : 45 }, ["default_duration_min"])]);
      a.mutate([gen.settingsMut(row.id, { timeFormat: TimeFormat.H12 }, ["time_format"])]);
      b.mutate([gen.settingsMut(row.id, { timeFormat: TimeFormat.H24 }, ["time_format"])]);
      const again = await converge(s, clients);
      expect(again.problems, `seed ${seed}: after the settings edits`).toEqual([]);
      const fin = again.st.settings!;
      expect(again.st.lastSyncId, "four accepted settings updates").toBe(before + 4n);
      expect(fin.weekStart, "the other fields' edits both win").toBe(row.weekStart === 3 ? 4 : 3);
      expect(fin.defaultDurationMin).toBe(row.defaultDurationMin === 45 ? 50 : 45);
      expect([TimeFormat.H12, TimeFormat.H24], "the same field: one of the two writers").toContain(fin.timeFormat);
      for (const c of clients) expect(c.engine.durable).toBe(true);
    } catch (e) {
      clients.forEach((c, i) => console.error(`--- client ${i} issued ${c.log.length} mutations (seed ${seed}):\n${c.log.join("\n")}`));
      throw e;
    } finally {
      await Promise.all(clients.map((c) => c.engine.stop().catch(() => {})));
    }
  });

  it("two engines share one profile: overlapping outboxes, no duplicates", async () => {
    const s = makeSession();
    const shared = new IDBFactory();
    const world: World = { rejects: [], issued: new Set() };
    const gen = new Gen(prng(7));

    // An offline engine fills the shared outbox, then goes away.
    const offline = createSyncEngine({
      workspaceId: s.workspaceId,
      baseUrl: env().baseUrl,
      storage: shared,
      fetch: () => Promise.reject(new TypeError("offline")),
      connect: () => new WebSocket("ws://127.0.0.1:1"),
    });
    await offline.start();
    const inbox = (await snapshot(s)).lists.find((l) => l.kind === ListKind.INBOX)!;
    const muts: Mutation[] = [];
    const ids: string[] = [];
    for (let i = 0; i < 15; i++) {
      const id = uuidv7();
      ids.push(id);
      muts.push(gen.taskMut(Op.CREATE, id, { listId: inbox.id, title: `t${i}`, status: TaskStatus.TODO, sortKey: gen.key(), scheduleKind: ScheduleKind.NONE }, TASK_CREATE_PATHS));
    }
    for (let i = 0; i < 5; i++) muts.push(gen.taskMut(Op.UPDATE, ids[i]!, { title: `renamed${i}` }, ["title"]));
    muts.push(gen.taskMut(Op.DELETE, ids[14]!, {}, undefined, uuidv7()));
    offline.mutate(muts);
    await offline.stop();
    expect(await rawOutboxIds(shared), "the shared outbox holds every mutation").toHaveLength(muts.length);
    for (const m of muts) world.issued.add(m.clientMutId);

    // Two engines of the same profile restore that outbox and both send it.
    const a = await startClient(s, world, shared);
    const b = await startClient(s, world, shared);
    try {
      const { st, problems } = await converge(s, [a, b]);
      expect(problems).toEqual([]);
      expect(world.rejects).toEqual([]);
      expect(st.tasks.size).toBe(15);
      // 1 (Inbox) + 1 (settings) + 15 creates + 5 updates + 1 delete: every mutation applied exactly once.
      expect(st.lastSyncId).toBe(23n);
      expect([...world.issued].every((id) => st.mutIds.has(id))).toBe(true);
      expect(st.tasks.get(ids[14]!)?.deletedAt).toBeDefined();
      expect(st.tasks.get(ids[2]!)?.title).toBe("renamed2");
    } finally {
      await a.engine.stop();
      await b.engine.stop();
    }
  });
});
