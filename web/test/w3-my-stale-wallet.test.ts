// W3-02: My campaigns shows a previous wallet's list when its reply arrives late.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { A, B, bundle, document, json, tick } from "./harness.ts";

describe("my campaigns follows the connected wallet", () => {
  it("ignores a late reply for wallet A after switching to wallet B", async () => {
    (globalThis as any).__setAccount?.({ address: undefined, isConnected: false, chainId: undefined });
    let lateA: (() => void) | undefined;
    globalThis.fetch = ((url: string) => new Promise<Response>((resolve) => {
      const u = String(url);
      if (u.includes(A)) { lateA = () => resolve(json({ campaigns: [{ id: "ca", name: "Campaign of A", description: "", rules: [], startTime: 0, endTime: 0, status: "qualified", rulesProven: 1, totalRules: 1, savedOnChain: true }] })); return; }
      if (u.includes(B)) return resolve(json({ campaigns: [] }));
      resolve(json({}));
    })) as typeof fetch;
    const React = await import("react");
    const { createRoot } = await import("react-dom/client");
    const Page = (await bundle("app/my/page.tsx", "my.mjs")).default;
    const el = document.createElement("div");
    document.body.appendChild(el);
    const act = async (f: () => unknown) => { await React.act(async () => { await f(); await tick(); }); };
    await act(() => createRoot(el).render(React.createElement(Page)));
    await act(() => (globalThis as any).__setAccount({ address: A, isConnected: true, chainId: 97 }));
    await act(() => (globalThis as any).__setAccount({ address: B }));
    assert.match(el.textContent, /Connected as 0xbbbb/);
    await act(() => lateA?.());
    assert.doesNotMatch(el.textContent, /Campaign of A/, "A's campaigns are listed under B");
  });
});
