"use client";
import { useEffect, useState } from "react";
import { decodeEventLog } from "viem";
import { useAccount, useConnect, useDisconnect, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { bscTestnet } from "wagmi/chains";
import proofGateAbi from "@/abi/ProofGate.json";
import { API, api, type Campaign, type PublicConfig, type TemplateInfo } from "@/lib/api";

interface DraftRule { templateIdx: number; label: string; conditions: string; sourceKey: string; passKey: string; passValue: string; templateId: string }

const blankRule = (): DraftRule => ({ templateIdx: 0, label: "", conditions: "", sourceKey: "", passKey: "", passValue: "", templateId: "" });

export default function Dashboard() {
  const [token, setToken] = useState("");
  const [cfg, setCfg] = useState<PublicConfig | null>(null);
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [msg, setMsg] = useState("");

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [maxAge, setMaxAge] = useState(3600);
  const [draft, setDraft] = useState<DraftRule[]>([blankRule()]);

  useEffect(() => { setToken(sessionStorage.getItem("pg-admin") ?? ""); }, []);
  useEffect(() => {
    api<PublicConfig>("/api/config").then(setCfg).catch(() => {});
    api<TemplateInfo[]>("/api/templates").then(setTemplates).catch(() => {});
  }, []);
  const refresh = () => api<Campaign[]>("/api/campaigns").then(setCampaigns).catch((e) => setMsg(e.message));
  useEffect(() => { refresh(); }, []);

  const usable = templates.filter((t) => t.templateId);
  const upd = (i: number, p: Partial<DraftRule>) => setDraft((d) => d.map((r, j) => (j === i ? { ...r, ...p } : r)));

  async function create() {
    try {
      const rules = draft.map((r) => {
        const t = usable[r.templateIdx];
        return {
          kind: t?.kind ?? "custom",
          label: r.label || t?.title || "Rule",
          templateId: r.templateId || t?.templateId || "",
          attConditions: r.conditions.trim() ? JSON.parse(r.conditions) : null,
          sourceKey: r.sourceKey || t?.sourceKey || null,
          passKey: r.passKey || null,
          passValue: r.passValue || null,
        };
      });
      await api("/api/campaigns", { method: "POST", admin: token, body: JSON.stringify({ name, description, maxAgeSeconds: maxAge, rules }) });
      setMsg("Campaign created. Calibrate each rule from one real attestation (Debug page), then publish on-chain.");
      setName(""); setDescription(""); setDraft([blankRule()]);
      refresh();
    } catch (e: any) { setMsg(e.message + (e.body?.issues ? ": " + JSON.stringify(e.body.issues) : "")); }
  }

  return (
    <>
      <h1>Project dashboard</h1>
      <div className="card">
        <label>Admin token (kept in this tab's sessionStorage only)</label>
        <input type="password" value={token} onChange={(e) => { setToken(e.target.value); sessionStorage.setItem("pg-admin", e.target.value); }} />
        {cfg && <p className="mute">Server mode: <b>{cfg.mode}</b> · contract: {cfg.proofGateAddress ?? "not deployed"} · verifier: <code>{cfg.primusVerifier}</code></p>}
      </div>
      {msg && <p className="mute">{msg}</p>}

      <h2>New campaign</h2>
      <div className="card">
        <label>Name</label><input value={name} onChange={(e) => setName(e.target.value)} />
        <label>Description</label><textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        <label>Max proof age (seconds)</label><input type="number" value={maxAge} onChange={(e) => setMaxAge(Number(e.target.value))} />
        {draft.map((r, i) => (
          <div className="card" key={i}>
            <div className="row">
              <div className="grow"><label>Template</label>
                <select value={r.templateIdx} onChange={(e) => upd(i, { templateIdx: Number(e.target.value) })}>
                  {usable.map((t, j) => <option key={j} value={j}>{t.title} ({t.templateId?.slice(0, 8)})</option>)}
                </select></div>
              <div className="grow"><label>Or custom template id</label><input value={r.templateId} onChange={(e) => upd(i, { templateId: e.target.value })} placeholder="uuid" /></div>
            </div>
            <p className="mute">{usable[r.templateIdx]?.notes}</p>
            <label>Label shown to users</label><input value={r.label} onChange={(e) => upd(i, { label: e.target.value })} placeholder={usable[r.templateIdx]?.title} />
            <label>attConditions (JSON, array of arrays; leave empty to use the template default)</label>
            <textarea rows={2} value={r.conditions} onChange={(e) => upd(i, { conditions: e.target.value })} placeholder='[[{"field":"spotPnlRate","op":">","value":"0.1"}]]' />
            <div className="row">
              <div className="grow"><label>sourceKey (anti-Sybil id field)</label><input value={r.sourceKey} onChange={(e) => upd(i, { sourceKey: e.target.value })} placeholder={usable[r.templateIdx]?.sourceKey ?? "set after first attestation"} /></div>
              <div className="grow"><label>passKey</label><input value={r.passKey} onChange={(e) => upd(i, { passKey: e.target.value })} /></div>
              <div className="grow"><label>expected value</label><input value={r.passValue} onChange={(e) => upd(i, { passValue: e.target.value })} placeholder="true" /></div>
            </div>
            {draft.length > 1 && <button className="secondary" onClick={() => setDraft((d) => d.filter((_, j) => j !== i))}>Remove rule</button>}
          </div>
        ))}
        <div className="row">
          <button className="secondary" disabled={draft.length >= 16} onClick={() => setDraft((d) => [...d, blankRule()])}>+ Add rule</button>
          <button disabled={!name || !token} onClick={create}>Create campaign</button>
        </div>
      </div>

      <h2>Campaigns</h2>
      {campaigns.map((c) => <CampaignCard key={c.id} c={c} token={token} cfg={cfg} onChange={refresh} setMsg={setMsg} />)}

      <h2>Rule template status</h2>
      {templates.map((t, i) => (
        <div className="card" key={i}>
          <div className="row"><strong className="grow">{t.title}</strong><span className={`pill ${t.status === "needed" ? "bad" : "ok"}`}>{t.status}</span></div>
          {t.templateId && <code>{t.templateId}</code>}
          <p className="mute">{t.notes}</p>
        </div>
      ))}
    </>
  );
}

function CampaignCard({ c, token, cfg, onChange, setMsg }: { c: Campaign; token: string; cfg: PublicConfig | null; onChange: () => void; setMsg: (s: string) => void }) {
  const { isConnected } = useAccount();
  const { connectors, connect } = useConnect();
  const { disconnect } = useDisconnect();
  const { writeContract, data: txHash, isPending, error } = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash: txHash });
  const [linked, setLinked] = useState(false);

  const allCalibrated = c.rules.every((r) => r.fingerprint);

  useEffect(() => {
    if (!receipt.isSuccess || !receipt.data || linked) return;
    for (const log of receipt.data.logs) {
      try {
        const ev = decodeEventLog({ abi: proofGateAbi as never, data: log.data, topics: log.topics });
        if (ev.eventName === "CampaignCreated") {
          const chainCampaignId = Number((ev.args as unknown as { campaignId: bigint }).campaignId);
          api(`/api/campaigns/${c.id}/link`, { method: "POST", admin: token, body: JSON.stringify({ chainCampaignId }) }).then(() => { setLinked(true); onChange(); });
        }
      } catch { /* other contract logs */ }
    }
  }, [receipt.isSuccess, receipt.data, linked, c.id, token, onChange]);

  async function publish() {
    try {
      const r = await api<{ args: any }>(`/api/campaigns/${c.id}/onchain-args`, { admin: token });
      const a = r.args;
      writeContract({
        abi: proofGateAbi as never, address: cfg!.proofGateAddress as `0x${string}`, functionName: "createCampaign", chainId: bscTestnet.id,
        args: [a.metadataURI, BigInt(a.startTime), BigInt(a.endTime), a.maxAge, a.rules],
      });
    } catch (e: any) { setMsg(e.message + (e.body?.uncalibrated ? ` (rules ${e.body.uncalibrated.join(", ")} need calibration)` : "")); }
  }

  async function download(kind: "csv" | "json") {
    const res = await fetch(`${API}/api/campaigns/${c.id}/export.${kind}`, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) return setMsg(`export failed: ${res.status}`);
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `proofgate-${c.id}.${kind}`;
    a.click();
  }

  return (
    <div className="card">
      <div className="row">
        <strong className="grow">{c.name}</strong>
        <a href={`/c/${c.id}`}>claim page</a>
        <span className={`pill ${c.chainCampaignId ? "ok" : ""}`}>{c.chainCampaignId ? `on-chain #${c.chainCampaignId}` : "off-chain only"}</span>
      </div>
      {c.rules.map((r) => (
        <div key={r.idx} className="row mute">
          <span className="grow">{r.idx + 1}. {r.label}</span>
          <span className={`pill ${r.fingerprint ? "ok" : "bad"}`}>{r.fingerprint ? "calibrated" : "needs calibration"}</span>
          <span className="pill">{r.sourceKey ? `sybil: ${r.sourceKey}` : "no source id"}</span>
        </div>
      ))}
      <div className="row" style={{ marginTop: 10 }}>
        <button className="secondary" onClick={() => download("csv")}>Export CSV</button>
        <button className="secondary" onClick={() => download("json")}>Export Merkle JSON</button>
        {!isConnected
          ? connectors.map((k) => <button key={k.uid} className="secondary" onClick={() => connect({ connector: k })}>Connect {k.name} to publish</button>)
          : <button className="secondary" onClick={() => disconnect()}>Disconnect wallet</button>}
        <button disabled={!isConnected || !allCalibrated || !cfg?.proofGateAddress || !!c.chainCampaignId || isPending} onClick={publish}>Publish on-chain</button>
      </div>
      {!cfg?.proofGateAddress && <p className="mute">Publishing needs PROOFGATE_CONTRACT_ADDRESS (contract not deployed yet).</p>}
      {txHash && <p className="mute">tx {txHash.slice(0, 12)}… {receipt.isSuccess ? "confirmed" : "pending"}</p>}
      {error && <p className="bad">{error.message.split("\n")[0]}</p>}
    </div>
  );
}
