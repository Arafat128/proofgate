"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAccount, useConnect, useDisconnect, useSwitchChain, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { bscTestnet } from "wagmi/chains";
import proofGateAbi from "@/abi/ProofGate.json";
import { api, type Campaign, type Check, type PublicConfig } from "@/lib/api";
import { explainFailure, explainRule, explainWalletError, friendlyError, METAMASK_DOWNLOAD, PRIMUS_STORE, PRIVACY_LINE, shortenAddress, statusLabel, TBNB_FAUCET, targetHandleFromRule, type FriendlyError } from "@/lib/copy";
import { hasInjectedWallet, hasPrimusExtension } from "@/lib/detect";
import { runAttestation } from "@/lib/primus";
import { HelpTip } from "@/components/HelpTip";
import { Stepper } from "@/components/Stepper";
import { websiteLabel } from "@/components/CampaignPreview";
import { campaignPhase, formatWhen, startsIn, useNow } from "@/lib/schedule";

type RuleState = {
  phase: "idle" | "signing" | "proving" | "submitting" | "verified" | "rejected" | "error";
  checks?: Check[];
  reason?: string | null;
  error?: FriendlyError;
  attestation?: unknown;
  txHash?: string | null;
};

const BSC_TESTNET_EXPLORER = "https://testnet.bscscan.com";

export default function ClaimPage() {
  const { id } = useParams<{ id: string }>();
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [cfg, setCfg] = useState<PublicConfig | null>(null);
  const [rules, setRules] = useState<Record<number, RuleState>>({});
  const [loadErr, setLoadErr] = useState("");
  const [walletPresent, setWalletPresent] = useState<boolean | null>(null);
  const [extensionPresent, setExtensionPresent] = useState<boolean | null>(null);
  const [copied, setCopied] = useState<number | null>(null);

  const { address, isConnected, chainId: walletChainId } = useAccount();
  const { connectors, connect, error: connectError, isPending: connecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, error: switchError, isPending: switching, reset: resetSwitch } = useSwitchChain();
  const { writeContract, data: txHash, isPending: txPending, error: txError, reset: resetTx } = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash: txHash });
  const wrongChain = isConnected && walletChainId != null && walletChainId !== bscTestnet.id;
  const saveQueue = useRef<number[]>([]);
  const processedTx = useRef<string>("");
  const claimingIdx = useRef<number | null>(null);
  const [saveStarted, setSaveStarted] = useState(false);
  const [savedTx, setSavedTx] = useState<Record<number, string>>({});

  const refreshSetup = useCallback(() => {
    setWalletPresent(hasInjectedWallet());
    setExtensionPresent(hasPrimusExtension());
  }, []);

  useEffect(() => {
    refreshSetup();
    const onFocus = () => refreshSetup();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refreshSetup]);

  useEffect(() => {
    Promise.all([api<Campaign>(`/api/campaigns/${id}`), api<PublicConfig>("/api/config")])
      .then(([c, f]) => { setCampaign(c); setCfg(f); api(`/api/campaigns/${c.id}/visit`, { method: "POST", body: JSON.stringify({}) }).catch(() => {}); })
      .catch((e: unknown) => {
        const ex = e as { status?: number; body?: { code?: string; message?: string }; message?: string };
        if (ex.status === 404 && (ex.body?.code === "removed" || /removed/i.test(ex.body?.message ?? ""))) setLoadErr("removed");
        else setLoadErr(ex.message ?? "error");
      });
  }, [id]);

  useEffect(() => {
    if (!address || !campaign) return;
    api<{ rules: { idx: number; status: string; reason?: string | null; attestation?: unknown; txHash?: string | null }[] }>(`/api/campaigns/${id}/status?address=${address}`).then((s) => {
      setRules((prev) => {
        const next = { ...prev };
        for (const r of s.rules) {
          if (r.status === "verified") {
            next[r.idx] = { phase: "verified", attestation: r.attestation ?? next[r.idx]?.attestation, reason: r.reason, txHash: r.txHash ?? next[r.idx]?.txHash };
          } else if (r.status === "rejected" && next[r.idx]?.phase !== "rejected") {
            next[r.idx] = { phase: "rejected", reason: r.reason, attestation: r.attestation ?? next[r.idx]?.attestation };
          }
        }
        return next;
      });
      setSavedTx((prev) => {
        const next = { ...prev };
        for (const r of s.rules) {
          if (r.txHash && /^0x[0-9a-fA-F]{64}$/.test(r.txHash)) next[r.idx] = r.txHash;
        }
        return next;
      });
    }).catch(() => {});
  }, [address, campaign, id]);

  const set = useCallback((idx: number, s: RuleState) => setRules((p) => ({ ...p, [idx]: s })), []);

  async function prove(idx: number) {
    if (!address || !cfg) return;
    refreshSetup();
    if (!hasPrimusExtension()) {
      set(idx, { phase: "error", error: friendlyError({ code: "00006" }) });
      return;
    }
    try {
      set(idx, { phase: "signing" });
      const req = await api<{ signedRequest: string; appId: string }>(`/api/campaigns/${id}/rules/${idx}/request`, { method: "POST", body: JSON.stringify({ address }) });
      set(idx, { phase: "proving" });
      const { attestation, sdkVerified } = await runAttestation(req.appId, req.signedRequest);
      console.log("ProofGate attestation (copy this JSON for the Debug / calibration page):", attestation);
      if (!sdkVerified) {
        return set(idx, {
          phase: "error",
          error: { title: "We couldn't confirm this result", detail: "Please try again. If it keeps happening, refresh the page." },
          attestation,
        });
      }
      set(idx, { phase: "submitting", attestation });
      const res = await api<{ ok: boolean; checks: Check[] }>(`/api/campaigns/${id}/rules/${idx}/submit`, { method: "POST", body: JSON.stringify({ address, attestation }) });
      set(idx, { phase: res.ok ? "verified" : "rejected", checks: res.checks, attestation, reason: res.ok ? null : res.checks.filter((c) => !c.ok).map((c) => c.name).join("; ") });
    } catch (e: unknown) {
      set(idx, { phase: "error", error: friendlyError(e) });
    }
  }

  function claim(idx: number) {
    const att = rules[idx]?.attestation as Record<string, unknown> | undefined;
    if (wrongChain || !att || !cfg?.proofGateAddress || campaign?.chainCampaignId == null) return;
    claimingIdx.current = idx;
    writeContract({
      abi: proofGateAbi as never,
      address: cfg.proofGateAddress as `0x${string}`,
      functionName: "claim",
      args: [BigInt(campaign.chainCampaignId), idx, { ...att, timestamp: BigInt(att.timestamp as number) }],
      chainId: bscTestnet.id,
    });
  }

  function startSave() {
    if (!campaign || wrongChain) return;
    resetTx();
    resetSwitch();
    const ids = campaign.rules
      .filter((r) => rules[r.idx]?.phase === "verified" && rules[r.idx]?.attestation && !savedTx[r.idx])
      .map((r) => r.idx);
    if (!ids.length) return;
    saveQueue.current = ids.slice(1);
    processedTx.current = "";
    setSaveStarted(true);
    claim(ids[0]);
  }

  useEffect(() => {
    if (!saveStarted || !receipt.isSuccess || !txHash) return;
    if (processedTx.current === txHash) return;
    processedTx.current = txHash;
    const idx = claimingIdx.current;
    if (address && idx != null) {
      setSavedTx((prev) => ({ ...prev, [idx]: txHash }));
      setRules((prev) => {
        const cur = prev[idx];
        if (!cur) return prev;
        return { ...prev, [idx]: { ...cur, txHash } };
      });
      api(`/api/campaigns/${id}/rules/${idx}/claimed`, { method: "POST", body: JSON.stringify({ address, txHash }) }).catch(() => {});
    }
    const next = saveQueue.current.shift();
    if (next != null) claim(next);
  }, [receipt.isSuccess, txHash, saveStarted, address, id]);

  useEffect(() => {
    if (!txError || !address) return;
    const text = `${(txError as { shortMessage?: string }).shortMessage ?? ""} ${txError.message ?? ""}`;
    if (!/SourceAlreadyClaimed|already claimed|already used/i.test(text)) return;
    const idx = claimingIdx.current;
    if (idx == null) return;
    api(`/api/campaigns/${id}/rules/${idx}/sybil-report`, {
      method: "POST",
      body: JSON.stringify({ address, txHash: txHash ?? "" }),
    }).catch(() => {});
  }, [txError, address, id, txHash]);

  async function copyAttestation(idx: number) {

    const att = rules[idx]?.attestation;
    if (!att) return;
    await navigator.clipboard.writeText(JSON.stringify(att, null, 2));
    setCopied(idx);
    setTimeout(() => setCopied((c) => (c === idx ? null : c)), 2000);
  }

  const txIssue = txError ? explainWalletError(txError) : switchError ? explainWalletError(switchError) : null;
  const onChainReady = !!cfg?.proofGateAddress && campaign?.chainCampaignId != null;

  const progress = useMemo(() => {
    if (!campaign) return { done: 0, total: 0, allDone: false, nextIdx: 0 };
    const total = campaign.rules.length;
    const done = campaign.rules.filter((r) => rules[r.idx]?.phase === "verified").length;
    const next = campaign.rules.find((r) => rules[r.idx]?.phase !== "verified");
    return { done, total, allDone: total > 0 && done === total, nextIdx: next?.idx ?? 0 };
  }, [campaign, rules]);

  const finishedTrying = !!campaign && campaign.rules.length > 0 && campaign.rules.every((r) => {
    const ph = rules[r.idx]?.phase;
    return ph === "verified" || ph === "rejected";
  });
  const anyRejected = !!campaign && campaign.rules.some((r) => rules[r.idx]?.phase === "rejected");
  const step = !isConnected ? 1 : progress.allDone || (finishedTrying && anyRejected) ? 3 : 2;
  const verifiedIdxs = campaign ? campaign.rules.filter((r) => rules[r.idx]?.phase === "verified").map((r) => r.idx) : [];
  const unsavedIdxs = verifiedIdxs.filter((idx) => !savedTx[idx] && rules[idx]?.attestation);
  const savedIdxs = verifiedIdxs.filter((idx) => !!savedTx[idx]);
  const toSave = unsavedIdxs.length;
  const allSaved = campaign != null && campaign.rules.length > 0 && campaign.rules.every((r) => !!savedTx[r.idx]);

  const now = useNow(1000);
  const phase = campaign ? campaignPhase(campaign, now) : "live";

  if (loadErr === "removed") {
    return (
      <div className="callout">
        <h3>This campaign was removed</h3>
        <p>The organizer took this campaign down. The join link no longer works.</p>
        <p style={{ marginBottom: 0 }}><Link href="/explore" className="btn secondary">Back to campaigns</Link></p>
      </div>
    );
  }
  if (loadErr) {
    return (
      <div className="callout bad">
        <h3>We couldn’t open this campaign</h3>
        <p>Please refresh the page. If it still doesn’t work, check the link or ask the organizer.</p>
      </div>
    );
  }
  if (!campaign || !cfg) return <p className="mute">Loading…</p>;


  const injected = connectors.filter((c) => c.type === "injected" || /meta|injected|browser/i.test(c.name));
  const connectables = injected.length ? injected : connectors;

  const txLinks = (
    <ul>
      {savedIdxs.map((idx) => (
        <li key={idx}>
          <strong>{explainRule(campaign.rules.find((r) => r.idx === idx)!).title}.</strong>{" "}
          Saved ✓{" "}
          <a href={`${BSC_TESTNET_EXPLORER}/tx/${savedTx[idx]}`} target="_blank" rel="noreferrer">View transaction</a>
        </li>
      ))}
    </ul>
  );

  const saveSpot = verifiedIdxs.length === 0 ? null : !onChainReady ? (
    <div className="callout" style={{ marginTop: 16 }} data-testid="offchain-only">
      <h3>Your proof is saved</h3>
      <p>The organizer hasn’t published this campaign on BNB testnet yet, so there’s no on-chain “Save my spot” step right now. Your verification is already stored here. After they publish, come back to this page to record your wallet on the network.</p>
    </div>
  ) : (
    <div className="save-spot" style={{ marginTop: 16 }} data-testid="save-spot">
      {allSaved ? (
        <div className="callout ok" style={{ marginTop: 0 }}>
          <h3>Saved ✓</h3>
          <p>The network has recorded this wallet. You can close this page.</p>
          {txLinks}
        </div>
      ) : (
        <>
          {savedIdxs.length > 0 && (
            <div className="callout ok">
              <h3>Saved ✓</h3>
              {txLinks}
              {toSave > 0 && <p style={{ marginBottom: 0 }}>You can save the remaining requirement{toSave === 1 ? "" : "s"} when you’re ready.</p>}
            </div>
          )}
          {toSave > 0 && (
            <p>One last step saves your spot on the campaign. Your wallet will ask you to approve it. It uses a tiny amount of test funds on BNB testnet, not real money. A typical claim uses about 0.55 million gas.</p>
          )}
          {wrongChain && toSave > 0 && (
            <div className="callout warn" data-testid="wrong-network">
              <h3>Your wallet is on the wrong network</h3>
              <p>This campaign uses BNB Smart Chain Testnet. Switch to BSC testnet, then save your spot.</p>
              <p><button onClick={() => switchChain({ chainId: bscTestnet.id })} disabled={switching}>{switching ? "Waiting for your wallet…" : "Switch to BSC testnet"}</button></p>
            </div>
          )}
          {toSave > 0 && (
            <button
              className="primary-block"
              disabled={wrongChain || txPending || receipt.isLoading}
              onClick={startSave}
            >
              {txPending || receipt.isLoading
                ? "Waiting for your wallet…"
                : toSave + savedIdxs.length > 1
                  ? `Save my spot (${savedIdxs.length}/${savedIdxs.length + toSave})`
                  : "Save my spot"}
            </button>
          )}
          {txHash && toSave > 0 && <p className="mute">Request sent. Approve each confirmation in your wallet — this campaign may take more than one.</p>}
          {txIssue && !wrongChain && (
            <div className="callout bad" data-testid="tx-error">
              <h3>{txIssue.title}</h3>
              <p>{txIssue.detail}{txIssue.kind === "revert" && txIssue.revertName ? ` (${txIssue.revertName})` : ""}</p>
              {txIssue.kind === "wrong_network" && (
                <p><button onClick={() => switchChain({ chainId: bscTestnet.id })} disabled={switching}>{switching ? "Waiting for your wallet…" : "Switch to BSC testnet"}</button></p>
              )}
              {txIssue.kind === "insufficient_funds" && (
                <p><a href={TBNB_FAUCET} target="_blank" rel="noreferrer">Get tBNB from the official faucet</a></p>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );

  return (
    <>
      <p className="mute" style={{ marginBottom: 8 }}><Link href="/explore">← Explore campaigns</Link></p>
      <div className="campaign-hero">
        {campaign.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="campaign-logo lg" src={campaign.logoUrl} alt="" referrerPolicy="no-referrer" />
        ) : null}
        <div className="grow">
          <h1>{campaign.name}</h1>
          {campaign.description && <p className="lead">{campaign.description}</p>}
          {campaign.websiteUrl ? (
            <p><a href={campaign.websiteUrl} target="_blank" rel="noreferrer">{websiteLabel(campaign.websiteUrl)}</a></p>
          ) : null}
        </div>
      </div>
      {phase === "scheduled" && (
        <div className="callout warn">
          <h3>Opens {formatWhen(campaign.startTime)}</h3>
          <p>This campaign isn’t open yet. Come back in {startsIn(campaign.startTime, now)} to confirm your spot.</p>
        </div>
      )}
      {phase === "ended" && (
        <div className="callout">
          <h3>Closed</h3>
          <p>This campaign is no longer accepting confirmations{campaign.endTime ? ` (ended ${formatWhen(campaign.endTime)})` : ""}.</p>
        </div>
      )}
      {phase !== "live" && <p style={{ marginTop: 16 }}><Link href="/explore" className="btn secondary">Back to campaigns</Link></p>}
      {phase === "live" && <Stepper step={step} />}

      {phase === "live" && (
      <>
      {/* Step 1 — wallet */}
      {step === 1 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Connect your wallet</h2>
          <p>A wallet is a free browser app that proves this result belongs to you. We recommend MetaMask.</p>
          {walletPresent === false && (
            <div className="callout warn banner-setup">
              <h3>No wallet found</h3>
              <p>Install MetaMask (it’s free), then come back to this page.</p>
              <div className="row">
                <a className="btn" href={METAMASK_DOWNLOAD} target="_blank" rel="noreferrer">Install MetaMask</a>
                <button className="secondary" onClick={refreshSetup}>I installed it, check again</button>
              </div>
            </div>
          )}
          {walletPresent !== false && (
            <div className="stack">
              {connectables.map((c) => (
                <button key={c.uid} className="primary-block" disabled={connecting} onClick={() => connect({ connector: c })}>
                  {connecting ? "Waiting for your wallet…" : `Connect ${c.name === "Injected" ? "wallet" : c.name}`}
                </button>
              ))}
              {connectError && <p className="bad">The wallet didn’t connect. Approve the request in your wallet, or try again.</p>}
            </div>
          )}
          <p className="mute" style={{ marginTop: 16 }}>
            You’ll just approve a connection — this step doesn’t spend any money.
            <HelpTip text="A wallet holds a public address, like an account number. We use it so only you can claim this spot." />
          </p>
        </div>
      )}

      {/* Connected bar when past step 1 */}
      {isConnected && address && (
        <p className="mute" style={{ margin: "0 0 16px" }}>
          Connected as <code>{shortenAddress(address)}</code>
          {" · "}
          <button className="linkish" onClick={() => disconnect()}>Disconnect</button>
          {wrongChain && onChainReady && (
            <>
              {" · "}
              <button className="linkish" onClick={() => switchChain({ chainId: bscTestnet.id })}>Switch to BSC testnet</button>
            </>
          )}
        </p>
      )}

      {/* Step 2 — verify requirements */}
      {step === 2 && (
        <>
          <h2 style={{ marginTop: 0 }}>Confirm each requirement</h2>
          <p className="lead">We’ll open a login page for the app in question. Sign in there, then come back. {progress.done} of {progress.total} done.</p>

          {extensionPresent === false && (
            <div className="callout warn banner-setup">
              <h3>Install the Primus extension</h3>
              <p>Each check runs in your browser with a free extension called Primus. Install it, then click below.</p>
              <div className="row">
                <a className="btn" href={PRIMUS_STORE} target="_blank" rel="noreferrer">Install Primus</a>
                <button className="secondary" onClick={refreshSetup}>I installed it, check again</button>
              </div>
            </div>
          )}

          {campaign.rules.map((r) => {
            const st = rules[r.idx] ?? { phase: "idle" as const };
            const copy = explainRule(r);
            const status = statusLabel(st.phase);
            const busy = ["signing", "proving", "submitting"].includes(st.phase);
            const isNext = r.idx === progress.nextIdx && st.phase !== "verified";
            return (
              <div className="card req" key={r.idx}>
                <div className="req-head">
                  <div className="grow">
                    <h3>{copy.title}</h3>
                    <p className="mute" style={{ margin: 0 }}>{copy.blurb}</p>
                    {r.kind === "x_follow" && targetHandleFromRule(r) && (
                      <p style={{ margin: "8px 0 0" }}>
                        <a href={`https://x.com/${targetHandleFromRule(r)}`} target="_blank" rel="noreferrer">Open x.com/{targetHandleFromRule(r)}</a>
                      </p>
                    )}
                  </div>
                  <span className={`pill ${status.tone}`}>{status.text}</span>
                </div>

                {st.phase === "proving" && (
                  <p>A new tab should have opened. Log in there, then wait — we’ll update this page when you’re done.</p>
                )}
                {st.phase === "rejected" && (
                  <div className="callout bad">
                    <h3>Didn't qualify</h3>
                    <p>Your account is real, but it doesn’t meet this requirement yet. You can try again later if that changes.</p>
                  </div>
                )}
                {st.error && (
                  <div className={`callout ${st.error.action === "extension" || st.error.action === "login" ? "warn" : "bad"}`}>
                    <h3>{st.error.title}</h3>
                    <p>{st.error.detail}</p>
                    {st.error.action === "extension" && (
                      <div className="row">
                        <a className="btn" href={PRIMUS_STORE} target="_blank" rel="noreferrer">Install the Primus extension</a>
                        <button className="secondary" onClick={refreshSetup}>I installed it, check again</button>
                      </div>
                    )}
                  </div>
                )}

                {st.phase !== "verified" && (
                  <button
                    className={isNext ? "primary-block" : "secondary"}
                    disabled={!isConnected || busy}
                    onClick={() => prove(r.idx)}
                  >
                    {st.phase === "proving" ? "Waiting for you to log in…" : st.phase === "signing" || st.phase === "submitting" ? "Checking…" : busy ? "Working…" : `Verify: ${copy.title}`}
                  </button>
                )}

                {(st.attestation || st.checks) && (
                  <details className="advanced">
                    <summary>Details for developers</summary>
                    {st.attestation != null && (
                      <p>
                        <button className="secondary" onClick={() => copyAttestation(r.idx)}>
                          {copied === r.idx ? "Copied" : "Copy result JSON"}
                        </button>
                      </p>
                    )}
                    {st.checks && (
                      <ul>
                        {st.checks.map((c, i) => (
                          <li key={i} className={c.ok ? "ok" : "bad"}>{c.ok ? "✓" : "✗"} {c.name}{c.detail ? ` — ${c.detail}` : ""}</li>
                        ))}
                      </ul>
                    )}
                  </details>
                )}
              </div>
            );
          })}
          {saveSpot}
        </>
      )}

      {/* Step 3 — result */}
      {step === 3 && (
        <div className="card">
          {progress.allDone ? (
            <div className="callout ok" style={{ marginTop: 0 }}>
              <h3>You’re in the campaign</h3>
              <p>Every requirement is confirmed for this wallet. Nice work.</p>
            </div>
          ) : (
            <div className="callout bad" style={{ marginTop: 0 }}>
              <h3>Not eligible yet</h3>
              <p>Each requirement has its own result:</p>
              <ul>
                {campaign.rules.map((r) => {
                  const st = rules[r.idx];
                  const title = explainRule(r).title;
                  if (st?.phase === "verified") return <li key={r.idx}><strong>{title}.</strong> Verified ✓</li>;
                  if (st?.phase === "rejected") {
                    return (
                      <li key={r.idx}>
                        <strong>{title}.</strong>{" "}
                        {explainFailure(st.reason, (st.checks ?? []).filter((c) => !c.ok).map((c) => c.name))}
                      </li>
                    );
                  }
                  return <li key={r.idx}><strong>{title}.</strong> Not started yet.</li>;
                })}
              </ul>
              {(() => {
                const missing = campaign.rules.filter((r) => rules[r.idx]?.phase !== "verified");
                const done = campaign.rules.filter((r) => rules[r.idx]?.phase === "verified");
                if (!missing.length) return null;
                const next = explainRule(missing[0]!).title;
                const doneList = done.map((r) => explainRule(r).title).join(", ");
                return (
                  <p>
                    {doneList ? `${doneList} ✓. ` : ""}
                    Still need: {missing.map((r) => explainRule(r).title).join("; ")}.
                    {missing.some((r) => rules[r.idx]?.phase !== "rejected") ? ` Next, verify ${next}.` : " You can try a requirement again if something has changed."}
                  </p>
                );
              })()}
            </div>
          )}
          {saveSpot}
          {!progress.allDone && (
            <p style={{ marginTop: 16 }}><button className="secondary" onClick={() => setRules((prev) => {
              const next = { ...prev };
              for (const r of campaign.rules) {
                if (next[r.idx]?.phase === "rejected") next[r.idx] = { ...next[r.idx], phase: "idle" };
              }
              return next;
            })}>Try again</button></p>
          )}
          <p style={{ marginTop: 16 }}><Link href="/explore" className="btn secondary">Back to campaigns</Link></p>

          {campaign.rules.some((r) => rules[r.idx]?.attestation) && (
            <details className="advanced">
              <summary>Details for developers</summary>
              {campaign.rules.map((r) => rules[r.idx]?.attestation != null && (
                <p key={r.idx}>
                  <button className="secondary" onClick={() => copyAttestation(r.idx)}>
                    {copied === r.idx ? "Copied" : `Copy result JSON (${explainRule(r).title})`}
                  </button>
                </p>
              ))}
            </details>
          )}
        </div>
      )}

      </>
      )}

      <div className="privacy" role="note"><p>{PRIVACY_LINE}</p></div>
    </>
  );
}
