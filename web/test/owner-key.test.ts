import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import { OWNER_KEY_STORAGE, OWNER_KEY_HELP, OWNER_KEY_LABEL, OWNER_KEY_PLACEHOLDER, readStoredOwnerKey, storeOwnerKey } from "../src/components/OwnerKeyField";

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


describe("owner key public copy", () => {
  it("uses professional copy with no local paths or env names", () => {
    const text = `${OWNER_KEY_LABEL}\n${OWNER_KEY_HELP}\n${OWNER_KEY_PLACEHOLDER}`;
    assert.equal(OWNER_KEY_LABEL, "Organizer access key");
    assert.match(OWNER_KEY_HELP, /organizer access key/i);
    assert.match(OWNER_KEY_HELP, /browser tab only/i);
    for (const banned of ["C:\\Users", "ADMIN_TOKEN", ".env", "localhost", "127.0.0.1", "trycloudflare", "8787", "Paste once"]) {
      assert.equal(text.includes(banned), false, `copy should not contain ${banned}`);
    }
  });
});
