"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type Campaign, type PublicConfig } from "@/lib/api";
import { explainRule } from "@/lib/copy";
import { OwnerKeyField, readStoredOwnerKey } from "@/components/OwnerKeyField";

/**
 * Organizer-only proof inspector. Hidden behind the access key when the server requires one.
 */
export default function DebugPage() {
  const [token, setToken] = useState("");
  const [needKey, setNeedKey] = useState(false);
  const [ready, setReady] = useState(false);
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
    api<PublicConfig>("/api/config").then((c) => { if (c.ownerKeyRequired) setNeedKey(true); }).catch(() => {}).finally(() => setReady(true));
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
        } catch { /* listed campaigns are enough if the campaign was removed */ }
      }
      setCampaigns(list);
    }).catch(() => {});
  }, []);

  const locked = needKey && !token;
  const parse = () => { try { return JSON.parse(text); } catch { setErr("That doesn’t look like valid JSON."); return null; } };

  async function inspect() {
    setErr(""); const attestation = parse(); if (!attestation) return;
    try { setOut(await api("/api/debug/inspect", { method: "POST", admin: token || undefined, body: JSON.stringify({ attestation, ...(campaignId ? { campaignId, ruleIdx } : {}) }) })); }
    catch (e: unknown) {
      const ex = e as { status?: number; message?: string };
      if (ex.status === 401) { setNeedKey(true); setErr("Enter your organizer access key to continue."); return; }
      setErr(ex.message ?? "Couldn’t inspect this proof.");
    }
  }
  async function calibrate() {
    setErr(""); const attestation = parse(); if (!attestation || !campaignId) return setErr("Pick a campaign and a requirement first.");
    try {
      const body: Record<string, unknown> = { attestation };
      for (const k of ["sourceKey", "passKey", "passValue"] as const) if (cal[k]) body[k] = cal[k];
      setOut(await api(`/api/campaigns/${campaignId}/rules/${ruleIdx}/calibrate`, { method: "POST", admin: token || undefined, body: JSON.stringify(body) }));
    } catch (e: unknown) {
      const errObj = e as { message?: string };
      setErr(errObj.message ?? "Couldn’t save this setup.");
    }
  }

  const c = campaigns.find((x) => x.id === campaignId);
  const checks = out && Array.isArray((out as { checks?: { ok: boolean; name: string; detail?: string }[] }).checks)
    ? (out as { checks: { ok: boolean; name: string; detail?: string }[]; wouldPass?: boolean })
    : null;

  return (
    <>
      <p className="mute"><Link href="/projects">← Campaigns</Link></p>
      <p className="kicker">Organizers</p>
      <h1>Inspect a <em>proof</em></h1>
      <p className="lead">Review a completed verification and finish setup so a campaign can be published.</p>
      {ready && locked && (
        <OwnerKeyField value={token} onChange={setToken} />
      )}
      {ready && !locked && (
        <>
          {(templateHint || requestHint) && (
            <div className="callout">
              <h3>Reviewing a submitted template</h3>
              <p>Complete a verification on the review campaign, then paste the result here to inspect the fields{templateHint ? " for this template." : "."}</p>
              {requestHint && <p style={{ marginBottom: 0 }}><Link href={`/projects/requests/${requestHint}`}>Back to the review</Link></p>}
            </div>
          )}
          <div className="card">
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
            <label>Verification result</label>
            <textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste the verification result here" />
            <div className="row" style={{ marginTop: 8 }}>
              <button onClick={inspect} disabled={!text}>Inspect</button>
            </div>
            <h3>Pin the selected requirement from this result</h3>
            <div className="row">
              <div className="grow"><label>Account field</label><input value={cal.sourceKey} onChange={(e) => setCal({ ...cal, sourceKey: e.target.value })} /></div>
              <div className="grow"><label>Result field</label><input value={cal.passKey} onChange={(e) => setCal({ ...cal, passKey: e.target.value })} /></div>
              <div className="grow"><label>Expected value</label><input value={cal.passValue} onChange={(e) => setCal({ ...cal, passValue: e.target.value })} /></div>
            </div>
            <button className="secondary" style={{ marginTop: 8 }} onClick={calibrate} disabled={!text || !campaignId}>Save setup</button>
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
      )}
      {ready && locked && err && <p className="bad">{err}</p>}
    </>
  );
}
