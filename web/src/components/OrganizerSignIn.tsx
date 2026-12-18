"use client";
import { useCallback, useEffect, useState } from "react";
import { useAccount, useConnect, useDisconnect, useSignMessage } from "wagmi";
import { api } from "@/lib/api";
import { clearSessionToken, readSessionToken, storeSessionToken } from "@/lib/session";
import { METAMASK_DOWNLOAD, shortenAddress } from "@/lib/copy";
import { hasInjectedWallet } from "@/lib/detect";

export interface OrganizerSession {
  wallet: string | null;
  role: "organizer" | "superadmin";
  via: "session" | "admin-token";
  status: "active" | "suspended" | null;
}

export function OrganizerSignIn({ onChange }: { onChange?: (session: OrganizerSession | null) => void }) {
  const { address, isConnected } = useAccount();
  const { connectors, connect, isPending: connecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { signMessageAsync, isPending: signing } = useSignMessage();
  const [session, setSession] = useState<OrganizerSession | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const loadMe = useCallback(async () => {
    if (!readSessionToken()) {
      setSession(null);
      onChange?.(null);
      return;
    }
    try {
      const me = await api<OrganizerSession>("/api/auth/me");
      setSession(me);
      onChange?.(me);
    } catch (e: unknown) {
      // Only drop the stored token when the server says the session is invalid; keep it on network errors or 5xx.
      const status = (e as { status?: number }).status;
      if (status === 401 || status === 403) clearSessionToken();
      setSession(null);
      onChange?.(null);
    }
  }, [onChange]);

  useEffect(() => { void loadMe(); }, [loadMe]);

  async function signIn() {
    setErr("");
    try {
      if (!hasInjectedWallet()) {
        setErr("Install a browser wallet such as MetaMask to sign in.");
        return;
      }
      if (!isConnected) {
        const injected = connectors.find((c) => c.type === "injected") ?? connectors[0];
        if (!injected) {
          setErr("No wallet was found in this browser.");
          return;
        }
        connect({ connector: injected });
        return;
      }
      if (!address) return;
      setBusy(true);
      const nonce = await api<{ message: string }>("/api/auth/nonce", {
        method: "POST",
        body: JSON.stringify({ address, origin: window.location.origin }),
      });
      const signature = await signMessageAsync({ message: nonce.message });
      const verified = await api<{ token: string; wallet: string; role: OrganizerSession["role"] }>("/api/auth/verify", {
        method: "POST",
        body: JSON.stringify({ message: nonce.message, signature }),
      });
      storeSessionToken(verified.token);
      await loadMe();
    } catch (e: unknown) {
      const ex = e as { name?: string; shortMessage?: string; message?: string; body?: { message?: string } };
      if (ex.name === "UserRejectedRequestError" || /rejected|denied/i.test(ex.shortMessage ?? ex.message ?? "")) {
        setErr("The sign-in message was declined in your wallet.");
      } else {
        setErr(ex.body?.message ?? ex.message ?? "Couldn’t sign in. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setErr("");
    try { await api("/api/auth/logout", { method: "POST" }); } catch { /* still clear locally */ }
    clearSessionToken();
    setSession(null);
    onChange?.(null);
    try { disconnect(); } catch { /* not connected */ }
  }

  const pending = busy || connecting || signing;

  return (
    <div className="card">
      <p className="kicker" style={{ marginTop: 0 }}>Project access</p>
      {session?.wallet ? (
        <>
          <p style={{ marginBottom: 8 }}>
            Signed in as <code>{shortenAddress(session.wallet)}</code>
            {session.role === "superadmin" ? " · program admin" : ""}
          </p>
          <button type="button" className="secondary" onClick={signOut}>Sign out</button>
        </>
      ) : (
        <>
          <p className="mute">Sign in with the wallet you’ll use to publish campaigns. You’ll sign a message — no transaction and no gas.</p>
          <button type="button" onClick={signIn} disabled={pending}>
            {pending ? "Waiting for wallet…" : isConnected ? "Sign in with wallet" : "Connect wallet to sign in"}
          </button>
          {!hasInjectedWallet() && (
            <p className="mute" style={{ marginBottom: 0 }}>Need a wallet? <a href={METAMASK_DOWNLOAD} target="_blank" rel="noreferrer">Get MetaMask</a>.</p>
          )}
        </>
      )}
      {err && <p className="mute" style={{ color: "var(--bad, #8b1e1e)", marginBottom: 0 }}>{err}</p>}
    </div>
  );
}
