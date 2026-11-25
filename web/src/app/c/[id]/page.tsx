"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useAccount, useChainId, useConnect, useDisconnect, useSwitchChain, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { bscTestnet } from "wagmi/chains";
import proofGateAbi from "@/abi/ProofGate.json";
import { api, type Campaign, type Check, type PublicConfig } from "@/lib/api";
import { runAttestation } from "@/lib/primus";

type RuleState = { phase: "idle" | "signing" | "proving" | "submitting" | "verified" | "rejected" | "error"; checks?: Check[]; error?: string; attestation?: any };

export default function ClaimPage() {
  const { id } = useParams<{ id: string }>();
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [cfg, setCfg] = useState<PublicConfig | null>(null);
  const [rules, setRules] = useState<Record<number, RuleState>>({});
  const [loadErr, setLoadErr] = useState("");

  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { connectors, connect } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const { writeContract, data: txHash, isPending: txPending, error: txError } = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash: txHash });

  useEffect(() => {
    Promise.all([api<Campaign>(`/api/campaigns/${id}`), api<PublicConfig>("/api/config")])
      .then(([c, f]) => { setCampaign(c); setCfg(f); })
      .catch((e) => setLoadErr(e.message));
  }, [id]);

  // restore off-chain progress for this wallet
  useEffect(() => {
    if (!address || !campaign) return;
    api<{ rules: { idx: number; status: string }[] }>(`/api/campaigns/${id}/status?address=${address}`).then((s) =>
      setRules((prev) => {
        const next = { ...prev };
        for (const r of s.rules) if (r.status === "verified" && !next[r.idx]?.attestation) next[r.idx] = { phase: "verified" };
        return next;
      }),
    ).catch(() => {});
  }, [address, campaign, id]);

  const set = useCallback((idx: number, s: RuleState) => setRules((p) => ({ ...p, [idx]: s })), []);

  async function prove(idx: number) {
    if (!address || !cfg) return;
    try {
      set(idx, { phase: "signing" });
      const req = await api<{ signedRequest: string; appId: string }>(`/api/campaigns/${id}/rules/${idx}/request`, { method: "POST", body: JSON.stringify({ address }) });
      set(idx, { phase: "proving" }); // extension opens the exchange login here — user action required
      const { attestation, sdkVerified } = await runAttestation(req.appId, req.signedRequest);
      console.log("ProofGate attestation (copy this JSON for the Debug / calibration page):", attestation);
      if (!sdkVerified) return set(idx, { phase: "rejected", error: "Primus SDK could not verify the attestor signature", attestation });
      set(idx, { phase: "submitting", attestation });
      const res = await api<{ ok: boolean; checks: Check[] }>(`/api/campaigns/${id}/rules/${idx}/submit`, { method: "POST", body: JSON.stringify({ address, attestation }) });
      set(idx, { phase: res.ok ? "verified" : "rejected", checks: res.checks, attestation });
    } catch (e: any) {
      set(idx, { phase: "error", error: e?.message ?? String(e) });
    }
  }

  function claim(idx: number) {
    const att = rules[idx]?.attestation;
    if (!att || !cfg?.proofGateAddress || campaign?.chainCampaignId == null) return;
    writeContract({
      abi: proofGateAbi as never,
      address: cfg.proofGateAddress as `0x${string}`,
      functionName: "claim",
      args: [BigInt(campaign.chainCampaignId), idx, { ...att, timestamp: BigInt(att.timestamp) }],
      chainId: bscTestnet.id,
    });
  }

  if (loadErr) return <p className="bad">Could not load campaign: {loadErr}</p>;
  if (!campaign || !cfg) return <p className="mute">Loading…</p>;
  const onChainReady = !!cfg.proofGateAddress && campaign.chainCampaignId !== null;
  const wrongChain = isConnected && chainId !== bscTestnet.id;

  return (
    <>
      <h1>{campaign.name}</h1>
      <p className="mute">{campaign.description}</p>
      {cfg.mode === "mock" && <p className="bad">Server is in MOCK mode — proofs are not real.</p>}
      {!onChainReady && <p className="mute">Contract not deployed / campaign not published on-chain yet — you can prove rules off-chain now and claim later.</p>}

      <div className="card row">
        {isConnected ? (
          <>
            <span className="grow">Wallet <code>{address}</code></span>
            {wrongChain && <button onClick={() => switchChain({ chainId: bscTestnet.id })}>Switch to BSC testnet</button>}
            <button className="secondary" onClick={() => disconnect()}>Disconnect</button>
          </>
        ) : (
          connectors.map((c) => <button key={c.uid} onClick={() => connect({ connector: c })}>Connect {c.name}</button>)
        )}
      </div>

      {campaign.rules.map((r) => {
        const st = rules[r.idx] ?? { phase: "idle" as const };
        const busy = ["signing", "proving", "submitting"].includes(st.phase);
        return (
          <div className="card" key={r.idx}>
            <div className="row">
              <strong className="grow">{r.idx + 1}. {r.label}</strong>
              <span className={`pill ${st.phase === "verified" ? "ok" : st.phase === "rejected" || st.phase === "error" ? "bad" : ""}`}>{st.phase}</span>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <button disabled={!isConnected || busy || st.phase === "verified"} onClick={() => prove(r.idx)}>
                {st.phase === "proving" ? "Waiting for Primus extension…" : "Prove with Primus"}
              </button>
              <button className="secondary" disabled={!onChainReady || st.phase !== "verified" || !st.attestation || wrongChain || txPending} onClick={() => claim(r.idx)}>Claim on-chain</button>
              {st.attestation && (
                <button className="secondary" onClick={() => navigator.clipboard.writeText(JSON.stringify(st.attestation, null, 2))}>Copy attestation JSON</button>
              )}
            </div>
            {st.phase === "proving" && <p className="mute">Log in to the data source in the tab the Primus extension opens (Binance, for this campaign). Nothing but the proven result leaves your browser.</p>}
            {st.phase === "verified" && !onChainReady && <p className="ok">Off-chain pre-flight passed. On-chain claim is disabled until the contract is deployed — copy the attestation JSON for calibration.</p>}
            {st.error && <p className="bad">{st.error}</p>}
            {st.checks && (
              <details open>
                <summary>Verification details</summary>
                <ul>{st.checks.map((c, i) => <li key={i} className={c.ok ? "ok" : "bad"}>{c.ok ? "✓" : "✗"} {c.name} {c.detail && <span className="mute">— {c.detail}</span>}</li>)}</ul>
              </details>
            )}
          </div>
        );
      })}

      {txHash && <p>Tx: <a href={`https://testnet.bscscan.com/tx/${txHash}`} target="_blank">{txHash.slice(0, 12)}…</a> {receipt.isLoading ? "pending" : receipt.isSuccess ? <span className="ok">confirmed</span> : null}</p>}
      {txError && <p className="bad">{txError.message.split("\n")[0]}</p>}
    </>
  );
}
