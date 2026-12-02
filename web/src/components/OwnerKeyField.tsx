"use client";

export const OWNER_KEY_STORAGE = "pg-owner-key";

export const OWNER_KEY_LABEL = "Organizer access key";
export const OWNER_KEY_HELP = "Enter your organizer access key to manage campaigns. It stays in this browser tab only.";
export const OWNER_KEY_PLACEHOLDER = "Enter your access key";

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

/** Persist the organizer access key for this tab only (not across browser restarts). */
export function storeOwnerKey(value: string): void {
  const session = writableStorage("session");
  if (session) {
    if (value) session.setItem(OWNER_KEY_STORAGE, value);
    else session.removeItem(OWNER_KEY_STORAGE);
  }
  // Drop any older long-lived copy so the key is not kept after the tab closes.
  try { localStorage.removeItem(OWNER_KEY_STORAGE); } catch { /* private mode */ }
}

/** Organizer access prompt. Shown only when the server requires a key. */
export function OwnerKeyField({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
  /** @deprecated Help text is fixed for a consistent public prompt. */
  reason?: string;
}) {
  return (
    <div className="card">
      <label htmlFor="owner-key">{OWNER_KEY_LABEL}</label>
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
        placeholder={OWNER_KEY_PLACEHOLDER}
      />
      <p className="mute">{OWNER_KEY_HELP}</p>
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
