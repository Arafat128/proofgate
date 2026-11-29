"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPublicClient, http, type Chain } from "viem";
import { bsc, bscTestnet } from "viem/chains";
import proofGateAbi from "@/abi/ProofGate.json";
import { OwnerKeyField, readStoredOwnerKey } from "@/components/OwnerKeyField";
import { ProjectsTabs } from "@/components/ProjectsTabs";
import { API, api, type Check, type PublicConfig } from "@/lib/api";
import { FAIL_REASON, RESULT_STATUS, explorerAddress, explorerTx, publicRpc, shortenHash, sourcifyUrl, type FailReason, type ResultStatus } from "@/lib/results";

interface RuleResult {
  idx: number; label: string; status: "verified" | "rejected" | "none";
  at: number | null; reason: string | null; failReason: FailReason | null;
  templateId: string; fingerprint: string | null; attestor: string | null; accountHash: string | null;
}
interface ParticipantRow {
  wallet: string; status: ResultStatus; rulesProven: number; totalRules: number;
  proofTime: number; txHash: string | null; accountHash: string | null; publicHandle: string | null; rules: RuleResult[];
}
interface SybilRow {
  id: string; at: number; ruleIdx: number; attemptedWallet: string; existingWallet: string;
  accountHash: string; accountHashShort: string; blockedAt: "server" | "contract"; txHash: string | null;
}
interface ResultsPayload {
  campaign: {
    id: string; name: string; description: string; chainCampaignId: number | null;
    showPublicHandle: boolean; provesHandle: boolean; hasSybilRule: boolean;
    startTime: number; endTime: number; maxAgeSeconds: number;
    rules: { idx: number; kind: string; label: string; templateId: string; fingerprint: string | null; hasSourceKey: boolean }[];
  };
  summary: {
    visitors: number; uniqueVisitors: number; proofsStarted: number; passed: number; failed: number;
    failedByReason: Record<FailReason, number>; savedOnChain: number; sybilBlocked: number;
    signupsOverTime: { day: string; signups: number }[]; hasSybilRule: boolean;
  };
  participants: ParticipantRow[];
  total: number; page: number; limit: number;
  sybil: SybilRow[];
}

function chainOf(chainId?: number): Chain {
  return chainId === 56 ? bsc : bscTestnet;
}

function fmtTime(ms: number) {
  return new Date(ms).toLocaleString();
}

function Copyable({ value, label }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  return (
    <button type="button" className="copy-inline" onClick={copy} title={value}>
      <code>{label ?? shortenHash(value)}</code>
      <span className="mute">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

function SignupChart({ points }: { points: { day: string; signups: number }[] }) {
  if (!points.length) return <p className="mute">No sign-ups recorded yet.</p>;
  const w = 560, h = 140, pad = 24;
  const max = Math.max(...points.map((p) => p.signups), 1);
  const inner = w - pad * 2;
  const step = points.length === 1 ? inner : inner / (points.length - 1);
  const ys = points.map((p) => pad + (h - pad * 2) * (1 - p.signups / max));
  const d = points.map((p, i) => `${i === 0 ? "M" : "L"} ${pad + i * step} ${ys[i]}`).join(" ");
  return (
    <svg className="signup-chart" viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Sign-ups over time">
      <polyline fill="none" stroke="currentColor" strokeWidth="2" points="" />
      <path d={d} fill="none" stroke="var(--acc)" strokeWidth="2.5" strokeLinejoin="round" />
      {points.map((p, i) => (
        <g key={p.day}>
          <circle cx={pad + i * step} cy={ys[i]} r="3.5" fill="var(--acc)" />
          {i === 0 || i === points.length - 1 ? (
            <text x={pad + i * step} y={h - 4} fontSize="10" textAnchor={i === 0 ? "start" : "end"} fill="currentColor">{p.day}</text>
          ) : null}
        </g>
      ))}
      <text x={4} y={pad} fontSize="10" fill="currentColor">{max}</text>
    </svg>
  );
}

export default function CampaignResultsPage() {
  const { id } = useParams<{ id: string }>();
  const [token, setToken] = useState("");
  const [needKey, setNeedKey] = useState(false);
  const [cfg, setCfg] = useState<PublicConfig | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [data, setData] = useState<ResultsPayload | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [drawerWallet, setDrawerWallet] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<{ wallet: string; status: ResultStatus; publicHandle: string | null; proofs: { idx: number; label: string; templateId: string; fingerprint: string | null; status: string; at: number | null; reason: string | null; checks: Check[]; attestor: string | null; accountHash: string | null; txHash: string | null; publicFields: unknown; attestation: unknown }[] } | null>(null);
  const [checkAddr, setCheckAddr] = useState("");
  const [checkOut, setCheckOut] = useState<{ eligible: boolean; block: number } | null>(null);
  const [checkErr, setCheckErr] = useState("");
  const [onchainCfg, setOnchainCfg] = useState<string>("");

  useEffect(() => { setToken(readStoredOwnerKey()); }, []);
  useEffect(() => {
    api<PublicConfig>("/api/config").then((c) => { setCfg(c); if (c.ownerKeyRequired) setNeedKey(true); }).catch(() => {});
  }, []);

  const load = useCallback(() => {
    const params = new URLSearchParams({ status, page: String(page), limit: "25" });
    if (q.trim()) params.set("q", q.trim());
    api<ResultsPayload>(`/api/campaigns/${id}/results?${params}`, { admin: token || undefined })
      .then((r) => { setData(r); setErr(""); setNeedKey(false); })
      .catch((e: { status?: number; body?: { message?: string }; message?: string }) => {
        if (e.status === 401) { setNeedKey(true); setErr("This setup needs an owner key to view campaign results."); return; }
        setErr(e.body?.message ?? e.message ?? "Couldn’t load results.");
      });
  }, [id, token, q, status, page]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!drawerWallet) { setDrawer(null); return; }
    api<NonNullable<typeof drawer>>(`/api/campaigns/${id}/results/wallets/${drawerWallet}`, { admin: token || undefined })
      .then(setDrawer)
      .catch((e: { body?: { message?: string }; message?: string }) => setMsg(e.body?.message ?? e.message ?? "Couldn’t load proof details."));
  }, [drawerWallet, id, token]);

  async function toggleHandle(on: boolean) {
    try {
      await api(`/api/campaigns/${id}/settings`, { method: "POST", admin: token || undefined, body: JSON.stringify({ showPublicHandle: on }) });
      load();
    } catch (e: unknown) {
      setErr((e as { message?: string }).message ?? "Couldn’t update that setting.");
    }
  }

  async function download(kind: "csv" | "json" | "merkle") {
    const path = kind === "merkle" ? `/api/campaigns/${id}/results/merkle.json` : `/api/campaigns/${id}/results.${kind}`;
    const res = await fetch(`${API}${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    if (!res.ok) return setErr(`Couldn’t download the ${kind} file.`);
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = kind === "merkle" ? `proofgate-${id}-merkle.json` : `proofgate-${id}-results.${kind}`;
    a.click();
  }

  async function downloadAttestation(att: unknown, wallet: string, idx: number) {
    const blob = new Blob([JSON.stringify(att, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `proof-${wallet.slice(0, 10)}-rule-${idx}-redacted.json`;
    a.click();
  }

  const client = useMemo(() => {
    if (!cfg) return null;
    return createPublicClient({ chain: chainOf(cfg.chainId), transport: http(publicRpc(cfg)) });
  }, [cfg]);

  async function checkWallet() {
    setCheckErr(""); setCheckOut(null);
    if (!client || !cfg?.proofGateAddress || data?.campaign.chainCampaignId == null) {
      setCheckErr("This campaign isn’t published on the network yet, so there is nothing to read on-chain.");
      return;
    }
    try {
      const eligible = await client.readContract({
        address: cfg.proofGateAddress as `0x${string}`,
        abi: proofGateAbi as never,
        functionName: "isEligible",
        args: [BigInt(data.campaign.chainCampaignId), checkAddr as `0x${string}`],
      }) as boolean;
      const block = await client.getBlockNumber();
      setCheckOut({ eligible, block: Number(block) });
    } catch (e: unknown) {
      setCheckErr((e as { shortMessage?: string; message?: string }).shortMessage ?? (e as { message?: string }).message ?? "Couldn’t read the contract.");
    }
  }

  async function loadOnchainConfig() {
    setOnchainCfg("");
    if (!client || !cfg?.proofGateAddress || data?.campaign.chainCampaignId == null) {
      setOnchainCfg("This campaign isn’t published on the network yet.");
      return;
    }
    try {
      const cid = BigInt(data.campaign.chainCampaignId);
      const camp = await client.readContract({
        address: cfg.proofGateAddress as `0x${string}`,
        abi: proofGateAbi as never,
        functionName: "getCampaign",
        args: [cid],
      }) as { startTime: bigint; endTime: bigint; maxAge: number; closed: boolean; ruleCount: number; eligibleCount: number };
      const rules = await client.readContract({
        address: cfg.proofGateAddress as `0x${string}`,
        abi: proofGateAbi as never,
        functionName: "getRules",
        args: [cid],
      }) as { fingerprint: string; conditionsHash: string; passKey: string; sourceKey: string }[];
      setOnchainCfg(JSON.stringify({
        campaignId: data.campaign.chainCampaignId,
        startTime: Number(camp.startTime),
        endTime: Number(camp.endTime),
        maxAge: camp.maxAge,
        closed: camp.closed,
        ruleCount: camp.ruleCount,
        eligibleCount: camp.eligibleCount,
        fingerprints: rules.map((r, i) => ({ idx: i, fingerprint: r.fingerprint, sourceKey: r.sourceKey || null })),
      }, null, 2));
    } catch (e: unknown) {
      setOnchainCfg((e as { message?: string }).message ?? "Couldn’t read on-chain config.");
    }
  }

  const c = data?.campaign;
  const s = data?.summary;
  const contract = cfg?.proofGateAddress;
  const chainId = cfg?.chainId;

  return (
    <div className="wide">
      <p className="mute" style={{ marginBottom: 8 }}><Link href="/projects">← For projects</Link></p>
      <ProjectsTabs />
      <p className="kicker">Campaign results</p>
      <h1>{c ? <>Results · <em>{c.name}</em></> : "Campaign results"}</h1>
      <p className="lead">A detailed record of who proved what, plus tools to check the same facts on the network yourself. ProofGate stores pass/fail, the wallet, the time, and a scrambled account hash — never raw account IDs, balances, or KYC values.</p>

      {needKey && (
        <OwnerKeyField value={token} onChange={setToken} reason="This copy of ProofGate needs an owner key to view campaign results." />
      )}
      {err && <div className="callout bad"><p style={{ margin: 0 }}>{err}</p></div>}
      {msg && <div className="callout"><p style={{ margin: 0 }}>{msg}</p></div>}
      {!data && !err && <p className="mute">Loading…</p>}

      {data && c && s && (
        <>
          {c.rules.length > 0 && (
            <div className="card">
              <h2 style={{ marginTop: 0 }}>Rules</h2>
              <ul className="rule-list">
                {c.rules.map((r) => (
                  <li key={r.idx}><strong>{r.label}</strong></li>
                ))}
              </ul>
              {c.rules.some((r) => r.kind === "x_follow") && (
                <p className="mute">A “Follow @handle on X” proof is a snapshot from the moment it was made. Someone can unfollow later; run another short campaign or ask people to prove again if you need a later check.</p>
              )}
            </div>
          )}

          <div className="stat-grid">

            <div className="stat-card"><span className="mute">Visitors</span><strong>{s.visitors}</strong><span className="mute">{s.uniqueVisitors} unique</span></div>
            <div className="stat-card"><span className="mute">Proofs started</span><strong>{s.proofsStarted}</strong></div>
            <div className="stat-card"><span className="mute">Passed</span><strong>{s.passed}</strong></div>
            <div className="stat-card"><span className="mute">Failed</span><strong>{s.failed}</strong>
              <span className="mute">{(Object.keys(s.failedByReason) as FailReason[]).filter((k) => s.failedByReason[k] > 0).map((k) => `${FAIL_REASON[k]} ${s.failedByReason[k]}`).join(" · ") || "No failures"}</span>
            </div>
            <div className="stat-card"><span className="mute">Saved on-chain</span><strong>{s.savedOnChain}</strong></div>
            <div className="stat-card"><span className="mute">Sybil attempts blocked</span><strong>{s.sybilBlocked}</strong></div>
          </div>

          <div className="card">
            <h2 style={{ marginTop: 0 }}>Sign-ups over time</h2>
            <SignupChart points={s.signupsOverTime} />
          </div>

          <div className="card">
            <div className="row">
              <h2 className="grow" style={{ margin: 0 }}>Participants</h2>
              <button className="secondary" onClick={() => download("csv")}>Download CSV</button>
              <button className="secondary" onClick={() => download("json")}>Download JSON</button>
              <button className="secondary" onClick={() => download("merkle")}>Merkle root + proofs</button>
            </div>
            {c.provesHandle && (
              <label className="check-label">
                <input type="checkbox" checked={c.showPublicHandle} onChange={(e) => toggleHandle(e.target.checked)} />
                Show public X handles. Only applies because this campaign proves screen_name, and only if you turn it on.
              </label>
            )}
            <div className="row">
              <div className="grow">
                <label htmlFor="res-q">Search wallet{c.showPublicHandle ? " or handle" : ""}</label>
                <input id="res-q" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder={c.showPublicHandle ? "0x… or handle" : "0x…"} />
              </div>
              <div>
                <label htmlFor="res-st">Status</label>
                <select id="res-st" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
                  <option value="all">All</option>
                  <option value="qualified">Qualified</option>
                  <option value="onchain">Saved on-chain</option>
                  <option value="failed">Failed</option>
                  <option value="in_progress">In progress</option>
                </select>
              </div>
            </div>
            <div className="table-wrap">
              <table className="plain-table">
                <thead>
                  <tr>
                    <th>Wallet</th>
                    <th>Status</th>
                    <th>Rules</th>
                    <th>Proof time</th>
                    <th>Account hash</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {data.participants.map((p) => {
                    const st = RESULT_STATUS[p.status];
                    return (
                      <tr key={p.wallet}>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <a href={explorerAddress(p.wallet, chainId)} target="_blank" rel="noreferrer"><code>{shortenHash(p.wallet, 6, 4)}</code></a>
                          {p.publicHandle ? <div className="mute">@{p.publicHandle}</div> : null}
                        </td>
                        <td><span className={`pill ${st.tone}`}>{st.label}</span></td>
                        <td>
                          {p.rules.map((r) => (
                            <div key={r.idx} className="mute">
                              {r.status === "verified" ? "Pass" : r.status === "rejected" ? "Fail" : "—"} · {r.label}{r.at ? ` · ${fmtTime(r.at)}` : ""}
                            </div>
                          ))}
                        </td>
                        <td>{fmtTime(p.proofTime)}</td>
                        <td>
                          {p.accountHash ? <Copyable value={p.accountHash} /> : <span className="mute">—</span>}
                        </td>
                        <td>
                          {p.txHash && <div><a href={explorerTx(p.txHash, chainId)} target="_blank" rel="noreferrer">tx</a></div>}
                          <button type="button" className="secondary" onClick={() => setDrawerWallet(p.wallet)}>View proof details</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {data.participants.length === 0 && <p className="mute">No participants in this view.</p>}
            <p className="mute" style={{ marginBottom: 0 }}>
              The account hash is a scrambled ID. The same source account always produces the same hash on this campaign; it cannot be reversed to a user ID.{" "}
              {data.total > data.limit && (
                <>
                  {" "}Page {data.page} of {Math.ceil(data.total / data.limit)}.{" "}
                  <button type="button" className="secondary" disabled={page <= 1} onClick={() => setPage((n) => n - 1)}>Previous</button>{" "}
                  <button type="button" className="secondary" disabled={page * data.limit >= data.total} onClick={() => setPage((n) => n + 1)}>Next</button>
                </>
              )}
            </p>
          </div>

          <div className="card">
            <h2 style={{ marginTop: 0 }}>Sybil log</h2>
            {!c.hasSybilRule ? (
              <p className="mute">This campaign has no account-ownership rule, so the same person could prove with more than one wallet. Anti-Sybil blocking only applies when a rule binds a source account (for example a Binance user ID or an X handle) to one wallet.</p>
            ) : data.sybil.length === 0 ? (
              <p className="mute">No blocked duplicate-account attempts yet. When someone reuses an account already tied to another wallet, it is recorded here — including server checks and contract reverts (a revert cannot emit an event, so we log it from the pre-check and from a failed transaction).</p>
            ) : (
              <div className="table-wrap">
                <table className="plain-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Attempted wallet</th>
                      <th>Already owns this hash</th>
                      <th>Rule</th>
                      <th>Blocked at</th>
                      <th>Account hash</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sybil.map((row) => (
                      <tr key={row.id}>
                        <td>{fmtTime(row.at)}</td>
                        <td><a href={explorerAddress(row.attemptedWallet, chainId)} target="_blank" rel="noreferrer"><code>{shortenHash(row.attemptedWallet, 6, 4)}</code></a></td>
                        <td><a href={explorerAddress(row.existingWallet, chainId)} target="_blank" rel="noreferrer"><code>{shortenHash(row.existingWallet, 6, 4)}</code></a></td>
                        <td>{c.rules.find((r) => r.idx === row.ruleIdx)?.label ?? row.ruleIdx}</td>
                        <td>{row.blockedAt === "contract" ? "Contract (reverted tx)" : "Server"}{row.txHash ? <> · <a href={explorerTx(row.txHash, chainId)} target="_blank" rel="noreferrer">tx</a></> : null}</td>
                        <td><Copyable value={row.accountHash} label={row.accountHashShort} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card" id="verify-yourself">
            <h2 style={{ marginTop: 0 }}>Verify it yourself</h2>
            <p>You do not have to take this page’s word for it. The campaign’s allowlist lives on the contract. Here’s how to check it independently:</p>
            <ol>
              <li>Open the verified contract source on BscScan or Sourcify and confirm you are looking at this deployment.</li>
              <li>Read the campaign’s on-chain config — template fingerprints, the start/end window, and whether it is closed.</li>
              <li>Paste a wallet below. The check calls <code>isEligible</code> on the contract from your browser, through a public RPC, not through this server. The block number is included so you can point to a specific state.</li>
              <li>Or download <code>scripts/verify-campaign.mjs</code> and rebuild the list from <code>Eligible</code> and <code>RuleProven</code> events yourself.</li>
            </ol>
            {contract ? (
              <p>
                Contract{" "}
                <a href={explorerAddress(contract, chainId)} target="_blank" rel="noreferrer">BscScan source</a>
                {" · "}
                <a href={sourcifyUrl(contract, chainId)} target="_blank" rel="noreferrer">Sourcify</a>
                {" · "}
                <code>{contract}</code>
              </p>
            ) : (
              <p className="mute">This copy of ProofGate does not have a contract address configured yet.</p>
            )}
            <div className="row">
              <button type="button" className="secondary" onClick={loadOnchainConfig}>Load on-chain config</button>
              <a className="btn secondary" href="/verify-campaign.mjs" download="verify-campaign.mjs">Download verifier script</a>
            </div>
            {onchainCfg && <pre className="sample-pre">{onchainCfg}</pre>}
            <label htmlFor="check-wallet">Check a wallet</label>
            <div className="row">
              <input id="check-wallet" className="grow" value={checkAddr} onChange={(e) => setCheckAddr(e.target.value)} placeholder="0x…" />
              <button type="button" onClick={checkWallet} disabled={!checkAddr.trim()}>Check on-chain</button>
            </div>
            {checkErr && <p className="mute">{checkErr}</p>}
            {checkOut && (
              <div className={`callout ${checkOut.eligible ? "ok" : ""}`}>
                <p style={{ margin: 0 }}>
                  {checkOut.eligible ? "This wallet is eligible on-chain." : "This wallet is not eligible on-chain."}
                  {" "}Block <code>{checkOut.block}</code>.
                </p>
              </div>
            )}
            <p className="mute" style={{ marginBottom: 0 }}>
              Run: <code>node scripts/verify-campaign.mjs --rpc {publicRpc(cfg)} --contract {contract ?? "0x…"} --campaign {c.chainCampaignId ?? "ID"} --out eligible.csv</code>
            </p>
          </div>
        </>
      )}

      {drawer && (
        <div className="drawer-backdrop" onClick={() => setDrawerWallet(null)} role="presentation">
          <aside className="drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Proof details">
            <div className="row">
              <h2 className="grow" style={{ margin: 0 }}>Proof details</h2>
              <button type="button" className="secondary" onClick={() => setDrawerWallet(null)}>Close</button>
            </div>
            <p>
              <a href={explorerAddress(drawer.wallet, chainId)} target="_blank" rel="noreferrer"><code>{drawer.wallet}</code></a>
              {" · "}
              <span className={`pill ${RESULT_STATUS[drawer.status].tone}`}>{RESULT_STATUS[drawer.status].label}</span>
              {drawer.publicHandle ? ` · @${drawer.publicHandle}` : ""}
            </p>
            {drawer.proofs.map((pr) => (
              <div className="field-block" key={pr.idx}>
                <strong>{pr.label}</strong>
                <p className="mute">
                  Template <code>{pr.templateId}</code>
                  {pr.fingerprint ? <> · fingerprint <Copyable value={pr.fingerprint} /></> : null}
                  {pr.attestor ? <> · attestor <a href={explorerAddress(pr.attestor, chainId)} target="_blank" rel="noreferrer"><code>{shortenHash(pr.attestor)}</code></a></> : null}
                  {pr.accountHash ? <> · account hash <Copyable value={pr.accountHash} /></> : null}
                  {pr.txHash ? <> · <a href={explorerTx(pr.txHash, chainId)} target="_blank" rel="noreferrer">on-chain tx</a></> : null}
                </p>
                <p><strong>Verification checklist</strong> (from the check at submit time)</p>
                <ul className="check-list">
                  {pr.checks.map((ch, i) => (
                    <li key={i} className={ch.ok ? "ok" : "bad"}>
                      {ch.name} {ch.ok ? "✓" : "✗"}{ch.detail ? ` — ${ch.detail}` : ""}
                    </li>
                  ))}
                  {pr.checks.length === 0 && <li className="warn">No stored checklist for this proof.</li>}
                </ul>
                {cfg?.primusVerifier && <p className="mute">Primus signature is verified via the on-chain verifier <code>{shortenHash(cfg.primusVerifier, 4, 3)}</code> ({cfg.primusVerifier}).</p>}
                <p><strong>Public fields</strong> (personal values removed)</p>
                <pre className="sample-pre">{JSON.stringify(pr.publicFields, null, 2)}</pre>
                {pr.attestation != null && (
                  <div className="row">
                    <button type="button" className="secondary" onClick={() => navigator.clipboard.writeText(JSON.stringify(pr.attestation, null, 2))}>Copy redacted JSON</button>
                    <button type="button" className="secondary" onClick={() => downloadAttestation(pr.attestation, drawer.wallet, pr.idx)}>Download redacted JSON</button>
                  </div>
                )}
              </div>
            ))}
            <p className="mute">The downloaded JSON has personal values removed, so it may not replay a Primus signature check. Use the checklist above, or confirm eligibility on the contract with “Check a wallet” or the verifier script.</p>
          </aside>
        </div>
      )}
    </div>
  );
}
