"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type Campaign, type PublicConfig } from "@/lib/api";
import { explainRule } from "@/lib/copy";
import { OwnerKeyField, readStoredOwnerKey } from "@/components/OwnerKeyField";

/**
 * Developer / calibration page. Paste the JSON of one real result to inspect keys and pin a rule.
 */
export default function DebugPage() {
  const [token, setToken] = useState("");
  const [needKey, setNeedKey] = useState(false);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [text, setText] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const [ruleIdx, setRuleIdx] = useState(0);
  const [out, setOut] = useState<Record<string, unknown> | null>(null);
  const [err, setErr] = useState("");
  const [cal, setCal] = useState({ sourceKey: "", passKey: "", passValue: "" });
  const [templateHint, setTemplateHint] = useState("");
  const [requestHint, setRequestHint] = useState("");

  useEffect(() => {
    setToken(readStoredOwnerKey());
    api<PublicConfig>("/api/config").then((c) => { if (c.ownerKeyRequired) setNeedKey(true); }).catch(() => {});
    const q = new URLSearchParams(window.location.search);
    const cid = q.get("campaignId") ?? "";
    const tid = q.get("templateId") ?? "";
    const rid = q.get("requestId") ?? "";
    if (cid) setCampaignId(cid);
    if (tid) setTemplateHint(tid);
    if (rid) setRequestHint(rid);
    api<Campaign[]>("/api/campaigns").then(async (list) => {
      if (cid && !list.some((c) => c.id === cid)) {
        try {
          const one = await api<Campaign>(`/api/campaigns/${cid}`);
          setCampaigns([one, ...list]);
          return;
        } catch { /* listed campaigns are enough if the test campaign was removed */ }
      }
      setCampaigns(list);
    }).catch(() => {});
  }, []);

  const parse = () => { try { return JSON.parse(text); } catch { setErr("That doesn’t look like valid JSON."); return null; } };

  async function inspect() {
    setErr(""); const attestation = parse(); if (!attestation) return;
    try { setOut(await api("/api/debug/inspect", { method: "POST", admin: token || undefined, body: JSON.stringify({ attestation, ...(campaignId ? { campaignId, ruleIdx } : {}) }) })); }
    catch (e: unknown) {
      const ex = e as { status?: number; message?: string };
      if (ex.status === 401) { setNeedKey(true); setErr("This setup needs an owner key. Paste the ADMIN_TOKEN from your .env file below."); return; }
      setErr(ex.message ?? "Inspect failed");
    }
  }
  async function calibrate() {
    setErr(""); const attestation = parse(); if (!attestation || !campaignId) return setErr("Pick a campaign and a requirement first.");
    try {
      const body: Record<string, unknown> = { attestation };
      for (const k of ["sourceKey", "passKey", "passValue"] as const) if (cal[k]) body[k] = cal[k];
      setOut(await api(`/api/campaigns/${campaignId}/rules/${ruleIdx}/calibrate`, { method: "POST", admin: token || undefined, body: JSON.stringify(body) }));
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
      <p className="mute"><Link href="/projects">← Create a campaign</Link></p>
      <p className="kicker">Internal</p>
      <h1>Developer <em>tools</em></h1>
      <p className="lead">Paste one real result to see its fields, then pin a requirement so it can be published. Everyday users don’t need this page.</p>
      {(templateHint || requestHint) && (
        <div className="callout">
          <h3>Testing a submitted template</h3>
          <p>Run a proof on the test campaign, then paste the result here to inspect calibrated fields{templateHint ? <> for template <code>{templateHint}</code></> : ""}.</p>
          {requestHint && <p style={{ marginBottom: 0 }}><Link href={`/projects/requests/${requestHint}`}>Back to the review</Link></p>}
        </div>
      )}
      <div className="card">
        {needKey && <OwnerKeyField value={token} onChange={setToken} />}
        <div className="row">
          <div className="grow"><label>Campaign (optional)</label>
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
          <button onClick={inspect} disabled={!text || (needKey && !token)}>Inspect</button>
        </div>
        <h3>Pin the selected requirement from this result</h3>
        <div className="row">
          <div className="grow"><label>sourceKey</label><input value={cal.sourceKey} onChange={(e) => setCal({ ...cal, sourceKey: e.target.value })} /></div>
          <div className="grow"><label>passKey</label><input value={cal.passKey} onChange={(e) => setCal({ ...cal, passKey: e.target.value })} /></div>
          <div className="grow"><label>expected value</label><input value={cal.passValue} onChange={(e) => setCal({ ...cal, passValue: e.target.value })} /></div>
        </div>
        <button className="secondary" style={{ marginTop: 8 }} onClick={calibrate} disabled={!text || !campaignId || (needKey && !token)}>Save setup</button>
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
