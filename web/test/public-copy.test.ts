import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const FORBIDDEN = [
  String.raw`C:\Users`,
  "C:\\\\Users",
  "ADMIN_TOKEN",
  "localhost",
  "127.0.0.1",
  "trycloudflare",
  "8787",
];
const ENV_TOKEN = /(?:^|[^A-Za-z0-9?])\.env(?:[^A-Za-z0-9]|$)/;

export function allowedApiOrigin(): string {
  return (process.env.NEXT_PUBLIC_API_URL ?? process.env.PUBLIC_COPY_API_ORIGIN ?? "").replace(/\/$/, "");
}

export function stripAllowedApi(text: string, origin = allowedApiOrigin()): string {
  if (!origin) return text;
  let out = text.split(origin).join("");
  try {
    const host = new URL(origin).host;
    if (host) out = out.split(host).join("");
  } catch { /* not a URL */ }
  return out;
}

export function visibleText(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function forbiddenHits(text: string, origin = allowedApiOrigin()): string[] {
  const hay = stripAllowedApi(text, origin);
  const hits: string[] = [];
  for (const needle of FORBIDDEN) {
    if (hay.includes(needle)) hits.push(needle);
  }
  if (ENV_TOKEN.test(hay)) hits.push(".env");
  return hits;
}

/** In minified bundles, allow bare host tokens used by Next.js; flag leaked copy or a local API URL. */
export function bundleForbiddenHits(js: string, origin = allowedApiOrigin()): string[] {
  const hay = stripAllowedApi(js, origin);
  const hits = new Set<string>();
  if (hay.includes(String.raw`C:\Users`) || hay.includes("C:\\\\Users")) hits.add(String.raw`C:\Users`);
  if (hay.includes("ADMIN_TOKEN")) hits.add("ADMIN_TOKEN");
  if (ENV_TOKEN.test(hay)) hits.add(".env");
  if (hay.includes("trycloudflare")) hits.add("trycloudflare");
  const literals = [...hay.matchAll(/["'`]([^"'\\]{0,400})["'`]/g)].map((m) => m[1]);
  for (const s of literals) {
    // Ignore well-known library defaults (ethers JSON-RPC / WebSocket).
    if (/^(wss?:\/\/localhost:854[56]|https?:\/\/localhost:8545)\/?$/.test(s.trim())) continue;
    if (/https?:\/\/localhost|https?:\/\/127\.0\.0\.1|localhost:\d+|127\.0\.0\.1:\d+/.test(s)) {
      if (s.includes("localhost")) hits.add("localhost");
      if (s.includes("127.0.0.1")) hits.add("127.0.0.1");
      if (s.includes("8787")) hits.add("8787");
    }
  }
  return [...hits];
}

function walkFiles(dir: string, acc: string[] = []): string[] {
  if (!existsSync(dir)) return acc;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walkFiles(p, acc);
    else if (/\.(js|css|html|json|txt|svg)$/i.test(name)) acc.push(p);
  }
  return acc;
}

const requireBuild = process.env.PUBLIC_COPY_REQUIRE_BUILD === "1";

describe("public copy scan", () => {
  it("keeps leaked copy out of the built client bundle, except the API origin", function () {
    if (!requireBuild) { this.skip(); return; }
    const staticDir = join(root, ".next/static");
    if (!existsSync(staticDir)) {
      assert.fail("web/.next/static is missing; run next build first");
    }
    const files = walkFiles(staticDir);
    assert.ok(files.length > 0, "expected built client assets");
    const problems: string[] = [];
    for (const file of files) {
      const hits = bundleForbiddenHits(readFileSync(file, "utf8"));
      if (hits.length) problems.push(`${relative(root, file)}: ${hits.join(", ")}`);
    }
    assert.equal(problems.length, 0, problems.join("\n"));
  });

  it("keeps forbidden strings out of prerendered route HTML visible text", function () {
    if (!requireBuild) { this.skip(); return; }
    const appDir = join(root, ".next/server/app");
    if (!existsSync(appDir)) {
      assert.fail("web/.next/server/app is missing; run next build first");
    }
    const files = walkFiles(appDir).filter((f) => f.endsWith(".html"));
    const problems: string[] = [];
    for (const file of files) {
      const hits = forbiddenHits(visibleText(readFileSync(file, "utf8")));
      if (hits.length) problems.push(`${relative(root, file)}: ${hits.join(", ")}`);
    }
    assert.equal(problems.length, 0, problems.join("\n") || "no html");
  });
});
