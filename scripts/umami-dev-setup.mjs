#!/usr/bin/env node
// The dev stand's Umami website (funnel analytics spec §5.8): signs in to the Umami of `make stats-up` as its default
// admin, creates the website `todopia-dev` once and prints its id, the server's TP_UMAMI_WEBSITE_ID.
//
//   node scripts/umami-dev-setup.mjs [--url http://127.0.0.1:3300] [--domain localhost]
//
// Dev only: the default password `umami` is Umami's own; production changes it at first sign-in (deploy/AGENTS.md).
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: `http://127.0.0.1:${process.env.TP_UMAMI_PORT ?? 3300}` },
    domain: { type: "string", default: "localhost" },
    name: { type: "string", default: "todopia-dev" },
  },
});

async function call(path, init = {}, token) {
  const res = await fetch(`${values.url}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

const { token } = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ username: "admin", password: "umami" }) });
const list = await call("/api/websites?pageSize=200", {}, token);
let site = (list.data ?? list).find((w) => w.name === values.name);
site ??= await call("/api/websites", { method: "POST", body: JSON.stringify({ name: values.name, domain: values.domain }) }, token);
console.log(site.id);
