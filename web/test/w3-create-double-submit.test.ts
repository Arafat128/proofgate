// W3-04: double-clicking "Create campaign" sends two create requests.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bundle, document, json, setInput, tick, walk } from "./harness.ts";

describe("create campaign double submit", () => {
  it("sends one POST /api/campaigns when Create is clicked twice quickly", async () => {
    sessionStorage.setItem("pg-session", "tok");
    const posts: unknown[] = [];
    globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
      const u = String(url); const m = init.method ?? "GET";
      if (u.endsWith("/api/auth/me")) return json({ wallet: "0x" + "a".repeat(40), role: "organizer", via: "session", status: "active" });
      if (u.endsWith("/api/config")) return json({ mode: "mock", chainId: 97, proofGateAddress: null });
      if (u.endsWith("/api/templates")) return json([]);
      if (u.endsWith("/api/projects/campaigns")) return json([]);
      if (u.endsWith("/api/campaigns") && m === "POST") { posts.push(JSON.parse(String(init.body))); await tick(50); return json({ id: "new" }); }
      if (u.includes("/participants")) return json({ participants: [] });
      return json({});
    }) as typeof fetch;
    const React = await import("react");
    const { createRoot } = await import("react-dom/client");
    const Page = (await bundle("app/projects/page.tsx", "projects.mjs")).default;
    const el = document.createElement("div");
    document.body.appendChild(el);
    const act = async (f: () => unknown) => { await React.act(async () => { await f(); await tick(); }); };
    const buttons = () => walk(el).filter((n: any) => n.nodeType === 1 && n.localName === "button");
    await act(() => createRoot(el).render(React.createElement(Page)));
    await act(() => setInput(walk(el).find((n: any) => n.attributes?.id === "campaign-name"), "Test camp"));
    await act(() => buttons().find((b: any) => /Has an X account/.test(b.textContent)).click());
    const create = buttons().find((b: any) => b.textContent === "Create campaign");
    assert.equal(create.disabled, false, "create button should be enabled");
    await act(() => { create.click(); create.click(); });
    await act(() => tick(150));
    assert.equal(posts.length, 1, `expected 1 create request, got ${posts.length}`);
  });
});
