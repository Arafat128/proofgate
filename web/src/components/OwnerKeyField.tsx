"use client";

export const OWNER_KEY_STORAGE = "pg-owner-key";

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
          try { localStorage.setItem(OWNER_KEY_STORAGE, v); } catch { /* private mode */ }
        }}
        placeholder="Paste once, then you can forget it"
      />
      <p className="mute">
        {reason ? reason + " " : null}
        Find this in the <code>ADMIN_TOKEN</code> line of your ProofGate <code>.env</code> file
        (on this PC that’s <code>C:\Users\User\proofgate\.env</code>). This browser will remember it.
        A localhost-only server shouldn’t ask for it.
      </p>
    </div>
  );
}

export function readStoredOwnerKey(): string {
  try {
    return localStorage.getItem(OWNER_KEY_STORAGE) ?? sessionStorage.getItem("pg-admin") ?? "";
  } catch {
    return "";
  }
}
