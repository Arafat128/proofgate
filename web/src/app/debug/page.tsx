"use client";
import { useEffect, useState } from "react";
import { api, type Campaign } from "@/lib/api";

/**
 * Debug / calibration panel. Paste the JSON of one REAL attestation (browser console: the object logged
 * after startAttestation) to see its fingerprint, conditions hash, data keys, timestamp unit and which
 * checks a rule would fail — then calibrate a rule from it. Nothing is stored by "Inspect".
 */
export default function DebugPage() {
  const [token, setToken] = useState("");
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [text, setText] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const [ruleIdx, setRuleIdx] = useState(0);
  const [out, setOut] = useState<any>(null);
  const [err, setErr] = useState("");
  const [cal, setCal] = useState({ sourceKey: "", passKey: "", passValue: "" });

  useEffect(() => { setToken(sessionStorage.getItem("pg-admin") ?? ""); api<Campaign[]>("/api/campaigns").then(setCampaigns).catch(() => {}); }, []);

  const parse = () => { try { return JSON.parse(text); } catch { setErr("Not valid JSON"); return null; } };

  async function inspect() {
    setErr(""); const attestation = parse(); if (!attestation) return;
    try { setOut(await api("/api/debug/inspect", { method: "POST", admin: token, body: JSON.stringify({ attestation, ...(campaignId ? { campaignId, ruleIdx } : {}) }) })); }
    catch (e: any) { setErr(e.message); }
  }
  async function calibrate() {
    setErr(""); const attestation = parse(); if (!attestation || !campaignId) return setErr("Pick a campaign + rule first");
    try {
      const body: any = { attestation };
      for (const k of ["sourceKey", "passKey", "passValue"] as const) if (cal[k]) body[k] = cal[k];
      setOut(await api(`/api/campaigns/${campaignId}/rules/${ruleIdx}/calibrate`, { method: "POST", admin: token, body: JSON.stringify(body) }));
    } catch (e: any) { setErr(e.message + (e.body?.dataKeys ? ` — data keys: ${e.body.dataKeys.join(", ")}` : "")); }
  }

  const c = campaigns.find((x) => x.id === campaignId);
  return (
    <>
      <h1>Debug &amp; calibration</h1>
      <p className="mute">Each rule must be pinned to the exact request shape the attestor returns. Run one real proof, paste it here, inspect, then calibrate.</p>
      <div className="card">
        <label>Admin token</label>
        <input type="password" value={token} onChange={(e) => { setToken(e.target.value); sessionStorage.setItem("pg-admin", e.target.value); }} />
        <div className="row">
          <div className="grow"><label>Campaign (optional)</label>
            <select value={campaignId} onChange={(e) => { setCampaignId(e.target.value); setRuleIdx(0); }}>
              <option value="">—</option>{campaigns.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select></div>
          <div className="grow"><label>Rule</label>
            <select value={ruleIdx} onChange={(e) => setRuleIdx(Number(e.target.value))}>{c?.rules.map((r) => <option key={r.idx} value={r.idx}>{r.idx + 1}. {r.label}</option>)}</select></div>
        </div>
        <label>Attestation JSON</label>
        <textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder='{"recipient":"0x…","request":{…},"reponseResolve":[…],"data":"{…}","attConditions":"…","timestamp":…,"signatures":[…]}' />
        <div className="row" style={{ marginTop: 8 }}>
          <button onClick={inspect} disabled={!token || !text}>Inspect</button>
        </div>
        <h3>Calibrate selected rule from this attestation</h3>
        <div className="row">
          <div className="grow"><label>sourceKey (account id field in data)</label><input value={cal.sourceKey} onChange={(e) => setCal({ ...cal, sourceKey: e.target.value })} /></div>
          <div className="grow"><label>passKey</label><input value={cal.passKey} onChange={(e) => setCal({ ...cal, passKey: e.target.value })} /></div>
          <div className="grow"><label>expected value</label><input value={cal.passValue} onChange={(e) => setCal({ ...cal, passValue: e.target.value })} /></div>
        </div>
        <button className="secondary" style={{ marginTop: 8 }} onClick={calibrate} disabled={!token || !text || !campaignId}>Calibrate rule</button>
      </div>
      {err && <p className="bad">{err}</p>}
      {out?.checks && <div className="card"><strong className={out.wouldPass ? "ok" : "bad"}>{out.wouldPass ? "Would pass" : "Would fail"}</strong>
        <ul>{out.checks.map((k: any, i: number) => <li key={i} className={k.ok ? "ok" : "bad"}>{k.ok ? "✓" : "✗"} {k.name} {k.detail && <span className="mute">— {k.detail}</span>}</li>)}</ul></div>}
      {out && <pre>{JSON.stringify(out, null, 2)}</pre>}
    </>
  );
}
