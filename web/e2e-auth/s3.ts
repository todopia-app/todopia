import { createHash, createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import type { S3Info } from "../test/server-harness";
import { DATABASE_URL_ENV, S3_INFO_ENV, WORKER_BIN_ENV } from "./stack";

// The S3 stand-in of attachments as the specs see it (M5d spec §11.1): which keys it holds (a signed
// ListObjectsV2 of the dev identity; the test never touches an object) and `worker storage-quota`.

const info = (): S3Info => {
  const raw = process.env[S3_INFO_ENV];
  if (!raw || raw === "undefined") throw new Error("global-setup did not start the S3 stand-in");
  return JSON.parse(raw) as S3Info;
};

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const hmac = (key: Buffer | string, s: string) => createHmac("sha256", key).update(s).digest();

/** The keys of the bucket that start with `prefix` (SigV4, path style, one page of up to 1000). */
export async function keysUnder(prefix: string): Promise<string[]> {
  const s3 = info();
  const url = new URL(`${s3.endpoint}/${s3.bucket}`);
  url.searchParams.set("list-type", "2");
  url.searchParams.set("prefix", prefix);
  const query = [...url.searchParams].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
  const amzDate = new Date().toISOString().replace(/[-:]|\.\d{3}/g, "");
  const day = amzDate.slice(0, 8);
  const payload = sha256("");
  const headers = `host:${url.host}\nx-amz-content-sha256:${payload}\nx-amz-date:${amzDate}\n`;
  const signed = "host;x-amz-content-sha256;x-amz-date";
  const canonical = ["GET", url.pathname, query, headers, signed, payload].join("\n");
  const scope = `${day}/us-east-1/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${s3.secretAccessKey}`, day), "us-east-1"), "s3"), "aws4_request");
  const signature = createHmac("sha256", key).update(toSign).digest("hex");
  const res = await fetch(`${url.origin}${url.pathname}?${query}`, {
    headers: {
      "x-amz-date": amzDate,
      "x-amz-content-sha256": payload,
      authorization: `AWS4-HMAC-SHA256 Credential=${s3.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`,
    },
  });
  if (!res.ok) throw new Error(`list ${prefix}: ${res.status} ${await res.text()}`);
  return [...(await res.text()).matchAll(/<Key>([^<]*)<\/Key>/g)].map((m) => m[1]!);
}

/** `worker storage-quota <email> <size>` ("1MB", "default"): the user's quota, from now on. */
export function setStorageQuota(email: string, size: string): void {
  const bin = process.env[WORKER_BIN_ENV];
  const databaseUrl = process.env[DATABASE_URL_ENV];
  if (!bin || !databaseUrl) throw new Error("global-setup did not run");
  execFileSync(bin, ["storage-quota", email, size], { env: { PATH: process.env.PATH ?? "", TP_ENV: "dev", DATABASE_URL: databaseUrl }, stdio: "pipe" });
}
