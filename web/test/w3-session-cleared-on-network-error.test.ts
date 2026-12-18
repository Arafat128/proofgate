// W3-03: organizer sign-in drops the stored session token when /api/auth/me fails for a non-auth reason.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bundle, document, json, tick } from "./harness.ts";

async function run(mode: "down" | "500" | "401") {
  sessionStorage.setItem("pg-session", "tok123");
  globalThis.fetch = (async (url: string) => {
    if (String(url).endsWith("/api/auth/me")) {
      if (mode === "down") throw new TypeError("fetch failed");
      if (mode === "500") return json({ error: "boom" }, 500);
      return json({ error: "unauthorized" }, 401);
    }
    return json({});
  }) as typeof fetch;
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const C = (await bundle("components/OrganizerSignIn.tsx", "signin.mjs")).OrganizerSignIn;
  const el = document.createElement("div");
  document.body.appendChild(el);
  await React.act(async () => { createRoot(el).render(React.createElement(C)); await tick(); });
  return { signedIn: el.textContent.includes("Signed in as"), token: sessionStorage.getItem("pg-session") };
}

describe("organizer session survives transient failures", () => {
  it("keeps the token when the server is unreachable", async () => {
    const r = await run("down");
    assert.equal(r.token, "tok123", "token was cleared after a network failure");
  });
  it("keeps the token on a 500 response", async () => {
    const r = await run("500");
    assert.equal(r.token, "tok123", "token was cleared after a 500");
  });
  it("still clears the token on 401 (control)", async () => {
    const r = await run("401");
    assert.equal(r.token, null);
    assert.equal(r.signedIn, false);
  });
});
