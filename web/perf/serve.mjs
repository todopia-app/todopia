// The one origin of `make perf`: two builds of the app side by side, the cookie `tp-perf` says which (`base` or `change`),
// and one Go server behind both. The server's origin check allows a single origin, and one origin gives both builds the
// same cookies, storage and network path.
import { createReadStream, statSync } from "node:fs";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { extname, join, normalize } from "node:path";

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json", ".webmanifest": "application/manifest+json" };

/**
 * @param {{ port: number, dists: { base: string, change: string }, api: string }} o
 * @returns {Promise<() => Promise<void>>} stops it
 */
export async function serve({ port, dists, api }) {
  const target = new URL(api);
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
    if (/^\/(api|sync)(\/|$)/.test(path)) {
      const up = request({ host: target.hostname, port: target.port, path: req.url, method: req.method, headers: req.headers }, (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      });
      up.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
      req.pipe(up);
      return;
    }
    const build = /(?:^|;\s*)tp-perf=(base|change)(?:;|$)/.exec(req.headers.cookie ?? "")?.[1];
    if (!build) return void res.writeHead(400).end("no tp-perf cookie");
    const dist = dists[/** @type {"base" | "change"} */ (build)];
    // The app's own routes are all its index.html, as in `vite.config.ts` and Caddy.
    let file = join(dist, normalize(path));
    if (/^\/app(\/|$)/.test(path) && extname(path) === "") file = join(dist, "app/index.html");
    const size = statSync(file, { throwIfNoEntry: false });
    if (!size?.isFile()) return void res.writeHead(404).end();
    res.writeHead(200, {
      "Content-Type": TYPES[/** @type {keyof typeof TYPES} */ (extname(file))] ?? "application/octet-stream",
      "Content-Length": size.size,
      "Cache-Control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
      Vary: "Cookie",
    });
    createReadStream(file).pipe(res);
  });
  server.on("upgrade", (req, socket, head) => {
    const up = connect(Number(target.port), target.hostname, () => {
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${req.rawHeaders.reduce((s, h, i) => s + h + (i % 2 ? "\r\n" : ": "), "")}\r\n`);
      up.write(head);
      up.pipe(socket).pipe(up);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(undefined));
  });
  return () =>
    new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
}
