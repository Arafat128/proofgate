"use client";

export const OWNER_KEY_STORAGE = "pg-owner-key";

function writableStorage(kind: "session" | "local"): Storage | null {
  try {
    const s = kind === "session" ? sessionStorage : localStorage;
    const probe = "__pg_probe__";
    s.setItem(probe, "1");
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

/** Persist the owner key for this tab only (not across browser restarts). */
export function storeOwnerKey(value: string): void {
  const session = writableStorage("session");
  if (session) {
    if (value) session.setItem(OWNER_KEY_STORAGE, value);
    else session.removeItem(OWNER_KEY_STORAGE);
  }
  // Drop any older long-lived copy so a public deploy does not keep the token on disk.
  try { localStorage.removeItem(OWNER_KEY_STORAGE); } catch { /* private mode */ }
}

/** Friendly owner-key prompt. Shown only when the server requires a key (not on a localhost-only setup). */
export function OwnerKeyField({
  value,
  onChange,
  reason,
}: {
  value: string;
  onChange: (v: string) => void;
  reason?: string;
}) {
  return (
    <div className="card">
      <label htmlFor="owner-key">Owner key</label>
      <input
        id="owner-key"
        type="password"
        autoComplete="off"
        value={value}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v);
          storeOwnerKey(v);
        }}
        placeholder="Paste once, then you can forget it"
      />
      <p className="mute">
        {reason ? reason + " " : null}
        Find this in the <code>ADMIN_TOKEN</code> line of your ProofGate <code>.env</code> file
        (on this PC that’s <code>C:\Users\User\proofgate\.env</code>). This tab remembers it until you close the tab.
        A localhost-only server shouldn’t ask for it.
      </p>
    </div>
  );
}

export function readStoredOwnerKey(): string {
  try {
    const fromSession = sessionStorage.getItem(OWNER_KEY_STORAGE) ?? sessionStorage.getItem("pg-admin");
    if (fromSession) return fromSession;
    const fromLocal = localStorage.getItem(OWNER_KEY_STORAGE);
    if (fromLocal) {
      storeOwnerKey(fromLocal);
      return fromLocal;
    }
    return "";
  } catch {
    return "";
  }
}
