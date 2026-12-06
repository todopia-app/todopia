import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

// The real stack for the end-to-end suites (`test/sync-e2e`, `e2e-auth`): a throwaway Postgres (a
// docker container, or a fresh database on the server named by TESTDB_URL), the Go server and
// worker built into a temp dir, migrations applied, and the server started on a free port. Both
// suites share it; `stop()` tears everything down, and it is also done when startup fails half way.

export interface ServerHarness {
  /** `http://127.0.0.1:<port>` of the Go server. */
  baseUrl: string;
  /** Absolute path of the built worker binary (for `dev-session`). */
  workerBin: string;
  /** Absolute path of the built server binary (a second stack of the same run reuses it: `bins`). */
  serverBin: string;
  databaseUrl: string;
  /** The file the server appends every sent email to, one JSON line `{to, subject, text, html, at}`. */
  mailFile: string;
  /** The file the server appends every reminder push to (`TP_PUSH_CAPTURE_FILE`), one JSON line `{endpoint, payload, ttl, urgency, topic}`. */
  pushFile: string;
  /** The attachment store's stand-in (when `blob` was asked for): its endpoint, bucket and the dev identity. */
  s3?: S3Info;
  /** Stops the server and removes the database and the temp dir. Idempotent; never throws. */
  stop(): Promise<void>;
}

export interface S3Info {
  /** `http://127.0.0.1:<port>` of the stand-in's S3 gateway. */
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface ServerHarnessOptions {
  /** Prefix of temp dirs and databases, and of the teardown log lines. */
  name: string;
  /** The server's `TP_PUBLIC_ORIGIN` (the origin its CSRF check accepts). */
  publicOrigin: string;
  /**
   * More environment for the server and the worker, over the harness's explicit set. The process env is never
   * inherited (the owner's `server/.env.local` and its Unsplash key stay out), so a suite that needs a variable
   * names it here: the auth suite passes `TP_UNSPLASH_ACCESS_KEY` / `TP_UNSPLASH_API_BASE` for its fake Unsplash.
   */
  env?: Record<string, string>;
  /**
   * Attachments (M5d): starts the S3 stand-in (SeaweedFS, the image of docker-compose.yml's `s3`, a container
   * on a free port), points the server's `TP_BLOB_*` at a fresh bucket, allows `corsOrigins` on it and runs
   * `worker blob-setup` once before the server starts.
   */
  blob?: { corsOrigins: string[] };
  /** Binaries an earlier harness of the same run built (its `serverBin` / `workerBin`): no second build. */
  bins?: { server: string; worker: string };
}

const execFileP = promisify(execFile);
const webDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const serverDir = resolve(webDir, "../server");
const repoDir = resolve(webDir, "..");

/** Keep in step with docker-compose.yml's `s3` and `blobtest.Image`. */
const S3_IMAGE = "chrislusf/seaweedfs:4.53";
/** The dev identity of deploy/seaweedfs/s3.json (fixed, non-secret values). */
const S3_KEY = "tpdev";
const S3_SECRET = "tpdev-secret";

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.once("error", rej);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => res(port));
    });
  });
}

function psql(url: string, sql: string): void {
  const container = process.env.TESTDB_CONTAINER;
  if (container) {
    const u = new URL(url);
    const user = decodeURIComponent(u.username || "postgres");
    const db = decodeURIComponent(u.pathname.replace(/^\//, "") || "postgres");
    execFileSync("docker", ["exec", container, "psql", "-U", user, "-d", db, "-v", "ON_ERROR_STOP=1", "-c", sql], {
      stdio: "pipe",
    });
    return;
  }
  try {
    execFileSync("psql", [url, "-v", "ON_ERROR_STOP=1", "-c", sql], { stdio: "pipe" });
    return;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  // No psql on PATH: use the one in the postgres image; the host name is the container's view of this machine.
  const u = new URL(url);
  if (["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)) u.hostname = "host.docker.internal";
  execFileSync("docker", ["run", "--rm", "--add-host=host.docker.internal:host-gateway", "postgres:17", "psql", u.toString(), "-v", "ON_ERROR_STOP=1", "-c", sql], {
    stdio: "pipe",
  });
}

export async function startServerHarness(opts: ServerHarnessOptions): Promise<ServerHarness> {
  const cleanups: Array<() => void | Promise<void>> = [];
  const stop = async () => {
    for (const c of cleanups.reverse()) {
      try {
        await c();
      } catch (e) {
        console.error(`${opts.name} teardown:`, e);
      }
    }
    cleanups.length = 0;
  };

  try {
    const tmp = mkdtempSync(join(tmpdir(), `dp-${opts.name}-`));
    cleanups.push(() => rmSync(tmp, { recursive: true, force: true }));

    // Reuse prebuilt binaries (`make check` builds them once) or build while the database starts.
    const prebuiltServer = opts.bins?.server ?? process.env.TP_SERVER_BIN;
    const prebuiltWorker = opts.bins?.worker ?? process.env.TP_WORKER_BIN;
    const usePrebuilt = Boolean(prebuiltServer || prebuiltWorker);
    if (usePrebuilt) {
      if (!prebuiltServer || !prebuiltWorker) {
        throw new Error("TP_SERVER_BIN and TP_WORKER_BIN must both be set when reusing prebuilt binaries");
      }
      if (!existsSync(prebuiltServer) || !existsSync(prebuiltWorker)) {
        throw new Error(`prebuilt binaries not found: server=${prebuiltServer} worker=${prebuiltWorker}`);
      }
    }
    const build = usePrebuilt
      ? Promise.resolve()
      : Promise.all(
          ["server", "worker"].map((c) =>
            execFileP("go", ["build", "-o", join(tmp, c), `./cmd/${c}`], { cwd: serverDir }),
          ),
        );
    build.catch(() => {}); // surfaced below; no unhandled rejection meanwhile

    let databaseUrl: string;
    const base = process.env.TESTDB_URL;
    if (base) {
      const name = `dp_${opts.name.replaceAll("-", "_")}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      psql(base, `CREATE DATABASE ${name}`);
      cleanups.push(() => {
        try {
          psql(base, `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
        } catch (e) {
          console.error("could not drop database", name, e);
        }
      });
      const u = new URL(base);
      u.pathname = `/${name}`;
      databaseUrl = u.toString();
    } else {
      // The data directory is a tmpfs: the image declares it a VOLUME, and an anonymous volume per run
      // would outlive the container (49 MB each) whenever `--rm` does not get to run.
      const id = execFileSync(
        "docker",
        [
          "run", "--rm", "-d", "--label", "todopia-e2e", "-p", "127.0.0.1::5432",
          "--tmpfs", "/var/lib/postgresql/data",
          "-e", "POSTGRES_PASSWORD=todopia", "-e", "POSTGRES_DB=todopia", "postgres:17",
        ],
        { encoding: "utf8" },
      ).trim();
      cleanups.push(() => {
        execFileSync("docker", ["rm", "-f", "-v", id], { stdio: "ignore" });
      });
      // `docker port` prints e.g. "127.0.0.1:55001" (and maybe an IPv6 line).
      const addr = execFileSync("docker", ["port", id, "5432/tcp"], { encoding: "utf8" })
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l.startsWith("127.0.0.1:"));
      if (!addr) throw new Error("docker port: no 127.0.0.1 mapping");
      databaseUrl = `postgres://postgres:todopia@${addr}/todopia?sslmode=disable`;
      // The image starts a temporary server (unix socket only) before the real one: require TCP, twice.
      let ok = 0;
      for (let i = 0; i < 120 && ok < 2; i++) {
        try {
          execFileSync("docker", ["exec", id, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"], { stdio: "ignore" });
          ok++;
        } catch {
          ok = 0;
        }
        await sleep(500);
      }
      if (ok < 2) throw new Error("postgres container did not become ready");
    }

    // The stand-in starts while the binaries build (or reuses TESTS3_ENDPOINT); its readiness is awaited by `blob-setup` below.
    let s3: S3Info | undefined;
    if (opts.blob) {
      const bucket = `tp-e2e-${Math.random().toString(36).slice(2, 10)}`;
      const sharedEndpoint = process.env.TESTS3_ENDPOINT;
      if (sharedEndpoint) {
        s3 = { endpoint: sharedEndpoint, bucket, accessKeyId: S3_KEY, secretAccessKey: S3_SECRET };
      } else {
        // The volume size limit is small: with the default (30 GB) the stand-in runs out of writable volumes after
        // a few buckets ("No writable volumes", a PUT answers 500). The data directory is a tmpfs, like Postgres's.
        const id = execFileSync(
          "docker",
          [
            "run", "--rm", "-d", "--label", "todopia-e2e", "-p", "127.0.0.1::8333",
            "--tmpfs", "/data",
            "-v", `${join(repoDir, "deploy/seaweedfs/s3.json")}:/etc/s3.json:ro`,
            S3_IMAGE, "server", "-s3", "-s3.config=/etc/s3.json", "-dir=/data", "-master.volumeSizeLimitMB=16",
          ],
          { encoding: "utf8" },
        ).trim();
        cleanups.push(() => {
          execFileSync("docker", ["rm", "-f", "-v", id], { stdio: "ignore" });
        });
        const addr = execFileSync("docker", ["port", id, "8333/tcp"], { encoding: "utf8" })
          .split("\n")
          .map((l) => l.trim())
          .find((l) => l.startsWith("127.0.0.1:"));
        if (!addr) throw new Error("docker port: no 127.0.0.1 mapping for the S3 stand-in");
        s3 = { endpoint: `http://${addr}`, bucket, accessKeyId: S3_KEY, secretAccessKey: S3_SECRET };
      }
    }

    await build;
    const workerBin = usePrebuilt ? prebuiltWorker! : join(tmp, "worker");
    const serverBin = usePrebuilt ? prebuiltServer! : join(tmp, "server");
    const mailFile = join(tmp, "mail.jsonl");
    const pushFile = join(tmp, "push.jsonl");
    // A throwaway VAPID identity (the key endpoint answers with it; the capture transport sends nothing to a push service).
    const vapid = Object.fromEntries(
      (await execFileP(workerBin, ["vapid-keys"])).stdout
        .split("\n")
        .filter((l) => l.includes("="))
        .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
    ) as Record<string, string>;
    const port = await freePort();
    const env = {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? tmp,
      TP_ENV: "dev",
      TP_HTTP_ADDR: `127.0.0.1:${port}`,
      DATABASE_URL: databaseUrl,
      TP_PUBLIC_ORIGIN: opts.publicOrigin,
      TP_MAIL_CAPTURE_FILE: mailFile,
      TP_LOG_LEVEL: "warn",
      TP_VAPID_PUBLIC_KEY: vapid.TP_VAPID_PUBLIC_KEY ?? "",
      TP_VAPID_PRIVATE_KEY: vapid.TP_VAPID_PRIVATE_KEY ?? "",
      TP_VAPID_SUBJECT: "mailto:e2e@example.com",
      TP_PUSH_CAPTURE_FILE: pushFile,
      ...(s3 && {
        TP_BLOB_ENDPOINT: s3.endpoint,
        TP_BLOB_REGION: "us-east-1",
        TP_BLOB_BUCKET: s3.bucket,
        TP_BLOB_ACCESS_KEY_ID: s3.accessKeyId,
        TP_BLOB_SECRET_ACCESS_KEY: s3.secretAccessKey,
        TP_BLOB_CORS_ORIGINS: opts.blob!.corsOrigins.join(","),
      }),
      ...opts.env,
    };
    await execFileP(workerBin, ["migrate"], { env });
    if (s3) {
      // The S3 port answers before the filer behind it is ready: retry for a while.
      let last: unknown;
      for (let i = 0; i < 150; i++) {
        try {
          await execFileP(workerBin, ["blob-setup"], { env });
          last = undefined;
          break;
        } catch (e) {
          last = e;
          await sleep(200);
        }
      }
      if (last) throw new Error(`worker blob-setup: ${String(last)}`);
    }

    const srv: ChildProcess = spawn(serverBin, [], { env, stdio: ["ignore", "inherit", "inherit"] });
    let exited: string | null = null;
    srv.once("exit", (code, sig) => (exited = `exit ${code ?? sig}`));
    cleanups.push(async () => {
      if (exited) return;
      srv.kill("SIGTERM");
      for (let i = 0; i < 50 && !exited; i++) await sleep(100);
      if (!exited) srv.kill("SIGKILL");
    });

    const baseUrl = `http://127.0.0.1:${port}`;
    let healthy = false;
    for (let i = 0; i < 100 && !healthy && !exited; i++) {
      try {
        const r = await fetch(`${baseUrl}/healthz`);
        healthy = r.ok && ((await r.json()) as { status?: string }).status === "ok";
      } catch {
        // not listening yet
      }
      if (!healthy) await sleep(100);
    }
    if (!healthy) throw new Error(`server did not become healthy (${exited ?? "timeout"})`);

    return { baseUrl, workerBin, serverBin, databaseUrl, mailFile, pushFile, s3, stop };
  } catch (e) {
    await stop();
    throw e;
  }
}
