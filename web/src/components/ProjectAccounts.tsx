"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { shortenAddress } from "@/lib/copy";

interface Organizer {
  wallet: string;
  status: "active" | "suspended";
  createdAt: number;
}

export function ProjectAccounts({ enabled }: { enabled: boolean }) {
  const [rows, setRows] = useState<Organizer[] | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!enabled) { setRows(null); return; }
    api<{ organizers: Organizer[] }>("/api/admin/organizers")
      .then((r) => { setRows(r.organizers); setErr(""); })
      .catch((e: { message?: string }) => {
        setRows([]);
        setErr(e.message ?? "Couldn’t load project accounts.");
      });
  }, [enabled]);

  useEffect(() => { load(); }, [load]);

  async function setStatus(wallet: string, status: "active" | "suspended") {
    setBusy(wallet);
    setErr("");
    try {
      await api(`/api/admin/organizers/${wallet}`, { method: "PATCH", body: JSON.stringify({ status }) });
      load();
    } catch (e: unknown) {
      setErr((e as { message?: string; body?: { message?: string } }).body?.message ?? (e as { message?: string }).message ?? "Couldn’t update this account.");
    } finally {
      setBusy(null);
    }
  }

  if (!enabled) return null;

  return (
    <section style={{ marginTop: 32 }}>
      <h2>Project accounts</h2>
      <p className="mute">Wallets that have signed in to create or manage campaigns. New accounts can sign in and publish right away. You can suspend an account if you need to stop it.</p>
      {err && <div className="callout bad"><p style={{ margin: 0 }}>{err}</p></div>}
      {rows === null ? (
        <p className="mute">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="mute">No project accounts yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="plain-table">
            <thead>
              <tr>
                <th>Wallet</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.wallet}>
                  <td><code>{shortenAddress(r.wallet)}</code></td>
                  <td>{r.status === "suspended" ? "Suspended" : "Active"}</td>
                  <td>
                    {r.status === "suspended" ? (
                      <button type="button" className="secondary" disabled={busy === r.wallet} onClick={() => setStatus(r.wallet, "active")}>Reinstate</button>
                    ) : (
                      <button type="button" className="secondary" disabled={busy === r.wallet} onClick={() => setStatus(r.wallet, "suspended")}>Suspend</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
