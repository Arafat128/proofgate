import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { api, readVisitorId } from "../src/lib/api.ts";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("api client", () => {
  it("times out a hung request instead of waiting forever", async () => {
    globalThis.fetch = ((_input, init) => new Promise((_, reject) => {
      const fail = () => {
        const err = new Error("aborted");
        err.name = "AbortError";
        reject(err);
      };
      if (init?.signal?.aborted) fail();
      else init?.signal?.addEventListener("abort", fail, { once: true });
    })) as typeof fetch;
    await assert.rejects(
      () => api("/api/template-requests", { timeoutMs: 40 }),
      (e: unknown) => {
        const err = e as { message?: string; timeout?: boolean; status?: number };
        assert.equal(err.timeout, true);
        assert.equal(err.status, 0);
        assert.match(String(err.message), /taking longer than expected/i);
        return true;
      },
    );
  });

  it("prefers a friendly message from a failed JSON body", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: "organizer key required", message: "An organizer access key is required to manage campaigns." }), {
        status: 401,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    await assert.rejects(
      () => api("/api/admin/template-requests"),
      (e: unknown) => {
        const err = e as { message?: string; status?: number };
        assert.equal(err.status, 401);
        assert.match(String(err.message), /organizer access key/i);
        return true;
      },
    );
  });
});

describe("visitor id", () => {
  it("creates and reuses a per-browser id in localStorage", () => {
    const store = new Map<string, string>();
    const local = {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    };
    (globalThis as unknown as { localStorage: typeof local }).localStorage = local;
    const first = readVisitorId();
    assert.match(first, /^[0-9a-f-]{36}$/i);
    assert.equal(readVisitorId(), first);
  });
});
