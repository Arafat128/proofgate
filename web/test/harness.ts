// Harness for page-level regression tests: bundles the real page with mocked
// next/navigation, next/link and wagmi, and renders it in a minimal DOM. No network.
import "./harness/dom.mjs";
import { document, walk } from "./harness/dom.mjs";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const WEB = process.env.PG_WEB ?? join(HERE, "..");
const H = join(HERE, "harness");
const OUT = mkdtempSync(join(HERE, "harness", ".out-"));
export { document, walk };
export async function bundle(rel: string, out: string) {
  const file = join(OUT, out);
  execFileSync("node", [join(H, "build.mjs"), join(WEB, "src", rel), file], { env: { ...process.env, PG_WEB: WEB } });
  return import(pathToFileURL(file).href + "?t=" + Date.now() + "-" + Math.random());
}
export const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
export function findButton(root: any, text: RegExp) {
  return walk(root).find((n: any) => n.nodeType === 1 && n.localName === "button" && text.test(n.textContent));
}
export function setInput(inp: any, v: string) {
  inp.value = v;
  const pk = Object.keys(inp).find((k) => k.startsWith("__reactProps"))!;
  inp[pk].onChange({ target: inp, currentTarget: inp });
}
export const A = "0x" + "a".repeat(40);
export const B = "0x" + "b".repeat(40);
