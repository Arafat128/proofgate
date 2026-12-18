// W3-01: claim page keeps the previous wallet's requirement state after the connected account changes.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { A, B, bundle, document, findButton, json, tick, walk } from "./harness.ts";

const rules = [0, 1].map((i) => ({ idx: i, kind: "x_follow", label: `Follow @acct${i} on X`, templateId: "t", additionParams: JSON.stringify({ targetHandle: `acct${i}` }) }));
const campaign = { id: "camp1", name: "Camp", description: "", maxAgeSeconds: 100, startTime: 0, endTime: 0, chainCampaignId: 1, rules };

const roots: { unmount: () => void }[] = [];
afterEach(async () => { for (const r of roots.splice(0)) r.unmount(); await tick(50); });

async function mount(statusFor: (addr: string, resolve: (r: Response) => void) => void) {
  (globalThis as any).__pgParams = { current: { id: "camp1" } };
  (globalThis as any).state?.writes.splice(0);
  (globalThis as any).__setAccount?.({ address: undefined, isConnected: false, chainId: undefined });
  globalThis.fetch = ((url: string) => new Promise<Response>((resolve) => {
    const u = new URL(String(url), "http://x");
    if (u.pathname === "/api/campaigns/camp1") return resolve(json(campaign));
    if (u.pathname === "/api/config") return resolve(json({ mode: "mock", appId: "a", chainId: 97, proofGateAddress: "0x" + "1".repeat(40) }));
    if (u.pathname.endsWith("/status")) return statusFor(u.searchParams.get("address")!.toLowerCase(), resolve);
    resolve(json({}));
  })) as typeof fetch;
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const Page = (await bundle("app/c/[id]/page.tsx", "claim.mjs")).default;
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  const act = async (f: () => unknown) => { await React.act(async () => { await f(); await tick(); }); };
  await act(() => root.render(React.createElement(Page)));
  roots.push(root);
  return { el, act, React };
}

const aStatus = () => json({ rules: [
  { idx: 0, status: "verified", attestation: { timestamp: 1, recipient: A } },
  { idx: 1, status: "verified", attestation: { timestamp: 1, recipient: A }, txHash: "0x" + "c".repeat(64) },
] });
const noneStatus = () => json({ rules: rules.map((r) => ({ idx: r.idx, status: "none" })) });

describe("claim page follows the connected wallet", () => {
  it("does not show wallet A's verified requirements or saved tx after switching to wallet B", async () => {
    const { el, act } = await mount((addr, resolve) => resolve(addr === A ? aStatus() : noneStatus()));
    await act(() => (globalThis as any).__setAccount({ address: A, isConnected: true, chainId: 97 }));
    assert.match(el.textContent, /You’re in the campaign/);
    await act(() => (globalThis as any).__setAccount({ address: B }));
    assert.doesNotMatch(el.textContent, /You’re in the campaign/, "B is shown as qualified from A's proofs");
    assert.doesNotMatch(el.textContent, /Saved ✓/, "B sees A's on-chain save");
    assert.match(el.textContent, /0 of 2 done/);
    const btn = findButton(el, /Save my spot/);
    if (btn) await act(() => btn.click());
    const writes = (globalThis as any).state.writes;
    assert.equal(writes.length, 0, "B submitted a claim built from A's attestation");
  });

  it("ignores a late status reply for wallet A after the user switched to wallet B", async () => {
    let lateA: (() => void) | undefined;
    const { el, act } = await mount((addr, resolve) => {
      if (addr === A) { lateA = () => resolve(aStatus()); return; }
      resolve(noneStatus());
    });
    await act(() => (globalThis as any).__setAccount({ address: A, isConnected: true, chainId: 97 }));
    await act(() => (globalThis as any).__setAccount({ address: B }));
    await act(() => lateA?.());
    assert.doesNotMatch(el.textContent, /You’re in the campaign/, "late reply for A overwrote B's state");
  });

  it("clears progress when the wallet disconnects", async () => {
    const { el, act } = await mount((addr, resolve) => resolve(addr === A ? aStatus() : noneStatus()));
    await act(() => (globalThis as any).__setAccount({ address: A, isConnected: true, chainId: 97 }));
    const dc = findButton(el, /^Disconnect$/);
    await act(() => dc.click());
    await act(() => (globalThis as any).__setAccount({ address: B, isConnected: true }));
    assert.doesNotMatch(el.textContent, /You’re in the campaign/);
    void walk;
  });
});
