import { execFileSync, type ExecFileSyncOptions } from "node:child_process";
import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * `execFileSync` with a payload on the child's stdin, given as a temp file rather than `input`. `input` streams through
 * a socket inside the synchronous call; on macOS that call now and then never gets the socket's writable wake-up
 * after the child drained it (16 of 3 000 four-megabyte runs into `worker dev-seed` on a loaded Mac, 0 of 6 000 from a
 * file), and a blocked synchronous call freezes the caller's event loop for good: a Playwright worker's own test
 * timeout can then never fire (the daily check of 2026-12-06 hung 97 minutes in `calendar-budget.spec.ts`).
 * The timeout, two minutes unless the caller's options say otherwise, turns any other hang into an error.
 */
export function execWithPayload(bin: string, args: string[], payload: Uint8Array, options: ExecFileSyncOptions = {}): string | Buffer {
  const dir = mkdtempSync(join(tmpdir(), "tp-payload-"));
  try {
    const file = join(dir, "stdin");
    writeFileSync(file, payload);
    const fd = openSync(file, "r");
    try {
      return execFileSync(bin, args, { timeout: 120_000, ...options, stdio: [fd, "pipe", "pipe"] });
    } finally {
      closeSync(fd);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
