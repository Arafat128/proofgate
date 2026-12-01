import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import { OWNER_KEY_STORAGE, readStoredOwnerKey, storeOwnerKey } from "../src/components/OwnerKeyField";

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(key: string) { return this.data.has(key) ? this.data.get(key)! : null; }
  setItem(key: string, value: string) { this.data.set(key, String(value)); }
  removeItem(key: string) { this.data.delete(key); }
  clear() { this.data.clear(); }
  get length() { return this.data.size; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
}

function install() {
  const session = new MemoryStorage();
  const local = new MemoryStorage();
  (globalThis as unknown as { sessionStorage: MemoryStorage; localStorage: MemoryStorage }).sessionStorage = session;
  (globalThis as unknown as { localStorage: MemoryStorage }).localStorage = local;
  return { session, local };
}

describe("owner key storage", () => {
  beforeEach(() => { install(); });

  it("stores the token in sessionStorage only", () => {
    const { session, local } = install();
    storeOwnerKey("secret-token");
    assert.equal(session.getItem(OWNER_KEY_STORAGE), "secret-token");
    assert.equal(local.getItem(OWNER_KEY_STORAGE), null);
    assert.equal(readStoredOwnerKey(), "secret-token");
  });

  it("migrates a leftover localStorage token into sessionStorage and deletes it", () => {
    const { session, local } = install();
    local.setItem(OWNER_KEY_STORAGE, "old-token");
    assert.equal(readStoredOwnerKey(), "old-token");
    assert.equal(session.getItem(OWNER_KEY_STORAGE), "old-token");
    assert.equal(local.getItem(OWNER_KEY_STORAGE), null);
  });

  it("clears sessionStorage when the field is emptied", () => {
    const { session } = install();
    storeOwnerKey("secret-token");
    storeOwnerKey("");
    assert.equal(session.getItem(OWNER_KEY_STORAGE), null);
    assert.equal(readStoredOwnerKey(), "");
  });
});
