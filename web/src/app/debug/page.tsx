"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type Campaign } from "@/lib/api";
import { explainRule } from "@/lib/copy";

/**
 * Developer / calibration page. Paste the JSON of one real result to inspect keys and pin a rule.
 */
export default function DebugPage() {
  const [token, setToken] = useState("");
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [text, setText] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const [ruleIdx, setRuleIdx] = useState(0);
  const [out, setOut] = useState<Record<string, unknown> | null>(null);
  const [err, setErr] = useState("");
  const [cal, setCal] = useState({ sourceKey: "", passKey: "", passValue: "" });

  useEffect(() => { setToken(sessionStorage.getItem("pg-admin") ?? ""); api<Campaign[]>("/api/campaigns").then(setCampaigns).catch(() => {}); }, []);

  const parse = () => { try { return JSON.parse(text); } catch { setErr("That doesn’t look like valid JSON."); return null; } };

  async function inspect() {
    setErr(""); const attestation = parse(); if (!attestation) return;
    try { setOut(await api("/api/debug/inspect", { method: "POST", admin: token, body: JSON.stringify({ attestation, ...(campaignId ? { campaignId, ruleIdx } : {}) }) })); }
    catch (e: unknown) { setErr(e instanceof Error ? e.message : "Inspect failed"); }
  }
  async function calibrate() {
    setErr(""); const attestation = parse(); if (!attestation || !campaignId) return setErr("Pick a list and a requirement first.");
    try {
      const body: Record<string, unknown> = { attestation };
      for (const k of ["sourceKey", "passKey", "passValue"] as const) if (cal[k]) body[k] = cal[k];
      setOut(await api(`/api/campaigns/${campaignId}/rules/${ruleIdx}/calibrate`, { method: "POST", admin: token, body: JSON.stringify(body) }));
    } catch (e: unknown) {
      const errObj = e as { message?: string; body?: { dataKeys?: string[] } };
      setErr((errObj.message ?? "Couldn’t save") + (errObj.body?.dataKeys ? ` — data keys: ${errObj.body.dataKeys.join(", ")}` : ""));
    }
  }

  const c = campaigns.find((x) => x.id === campaignId);
  const checks = out && Array.isArray((out as { checks?: { ok: boolean; name: string; detail?: string }[] }).checks)
    ? (out as { checks: { ok: boolean; name: string; detail?: string }[]; wouldPass?: boolean })
    : null;

  return (
    <>
      <p className="mute"><Link href="/dashboard">← Create a list</Link></p>
      <h1>Developer tools</h1>
      <p className="lead">Paste one real result to see its fields, then pin a requirement so it can be published. Everyday users don’t need this page.</p>
      <div className="card">
        <label>Organizer access code</label>
        <input type="password" value={token} onChange={(e) => { setToken(e.target.value); sessionStorage.setItem("pg-admin", e.target.value); }} />
        <div className="row">
          <div className="grow"><label>List (optional)</label>
            <select value={campaignId} onChange={(e) => { setCampaignId(e.target.value); setRuleIdx(0); }}>
              <option value="">—</option>{campaigns.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select></div>
          <div className="grow"><label>Requirement</label>
            <select value={ruleIdx} onChange={(e) => setRuleIdx(Number(e.target.value))}>
              {c?.rules.map((r) => <option key={r.idx} value={r.idx}>{r.idx + 1}. {explainRule(r).title}</option>)}
            </select></div>
        </div>
        <label>Result JSON</label>
        <textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder='{"recipient":"0x…","request":{…},"data":"{…}","signatures":[…]}' />
        <div className="row" style={{ marginTop: 8 }}>
          <button onClick={inspect} disabled={!token || !text}>Inspect</button>
        </div>
        <h3>Pin the selected requirement from this result</h3>
        <div className="row">
          <div className="grow"><label>sourceKey</label><input value={cal.sourceKey} onChange={(e) => setCal({ ...cal, sourceKey: e.target.value })} /></div>
          <div className="grow"><label>passKey</label><input value={cal.passKey} onChange={(e) => setCal({ ...cal, passKey: e.target.value })} /></div>
          <div className="grow"><label>expected value</label><input value={cal.passValue} onChange={(e) => setCal({ ...cal, passValue: e.target.value })} /></div>
        </div>
        <button className="secondary" style={{ marginTop: 8 }} onClick={calibrate} disabled={!token || !text || !campaignId}>Save setup</button>
      </div>
      {err && <p className="bad">{err}</p>}
      {checks && (
        <div className="card">
          <strong className={checks.wouldPass ? "ok" : "bad"}>{checks.wouldPass ? "Would pass" : "Would fail"}</strong>
          <ul>{checks.checks.map((k, i) => <li key={i} className={k.ok ? "ok" : "bad"}>{k.ok ? "✓" : "✗"} {k.name} {k.detail && <span className="mute">— {k.detail}</span>}</li>)}</ul>
        </div>
      )}
      {out && <pre>{JSON.stringify(out, null, 2)}</pre>}
    </>
  );
}
