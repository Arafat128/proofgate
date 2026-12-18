"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAccount, useConnect, useDisconnect } from "wagmi";
import { CampaignPreview } from "@/components/CampaignPreview";
import { api, type WalletCampaign } from "@/lib/api";
import { shortenAddress } from "@/lib/copy";
import { hasInjectedWallet } from "@/lib/detect";

function statusLine(c: WalletCampaign): string {
  if (c.savedOnChain) return "Spot saved on the network";
  if (c.status === "qualified") return "You qualified";
  if (c.status === "not_eligible") return "Not eligible yet";
  return `${c.rulesProven} of ${c.totalRules} confirmed`;
}

export default function MyCampaigns() {
  const { address, isConnected } = useAccount();
  const { connectors, connect, isPending, error } = useConnect();
  const { disconnect } = useDisconnect();
  const [campaigns, setCampaigns] = useState<WalletCampaign[] | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!address) { setCampaigns(null); return; }
    let cancelled = false;
    setErr("");
    setCampaigns(null);
    api<{ campaigns: WalletCampaign[] }>(`/api/wallets/${address}/campaigns`)
      .then((r) => { if (!cancelled) setCampaigns(r.campaigns); })
      .catch((e) => { if (!cancelled) setErr(e.message); });
    return () => { cancelled = true; };
  }, [address]);

  const injected = connectors.filter((c) => c.type === "injected" || /meta|injected|browser/i.test(c.name));
  const connectables = injected.length ? injected : connectors;
  const walletPresent = typeof window === "undefined" ? true : hasInjectedWallet();

  return (
    <>
      <p className="kicker">Your wallet</p>
      <h1>My <em>campaigns</em></h1>
      <p className="lead">Campaigns you’ve joined, qualified for, or saved on the network — tied to the wallet you connect.</p>

      {!isConnected && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Connect your wallet</h2>
          <p>We’ll use your address to find campaigns you’ve already taken part in. This doesn’t spend any money.</p>
          {walletPresent === false && <p className="mute">No wallet found in this browser. Install MetaMask, then come back.</p>}
          <div className="stack">
            {connectables.map((c) => (
              <button key={c.uid} className="primary-block" disabled={isPending} onClick={() => connect({ connector: c })}>
                {isPending ? "Waiting for your wallet…" : `Connect ${c.name === "Injected" ? "wallet" : c.name}`}
              </button>
            ))}
          </div>
          {error && <p className="bad">The wallet didn’t connect. Approve the request, or try again.</p>}
        </div>
      )}

      {isConnected && address && (
        <p className="mute">
          Connected as <code>{shortenAddress(address)}</code>
          {" · "}
          <button className="linkish" onClick={() => disconnect()}>Disconnect</button>
        </p>
      )}

      {err && (
        <div className="callout bad">
          <h3>We couldn’t load your campaigns</h3>
          <p className="mute">{err}</p>
        </div>
      )}

      {isConnected && campaigns?.length === 0 && (
        <div className="card">
          <p>You haven’t joined a campaign with this wallet yet.</p>
          <p style={{ marginBottom: 0 }}><Link href="/explore" className="btn">Explore campaigns</Link></p>
        </div>
      )}

      {campaigns?.map((c) => (
        <CampaignPreview
          key={c.id}
          c={c}
          href={`/c/${c.id}`}
          cta={c.status === "qualified" || c.savedOnChain ? "View" : "Continue"}
          extra={<p className="mute" style={{ margin: "8px 0 0" }}>{statusLine(c)}</p>}
        />
      ))}
    </>
  );
}
