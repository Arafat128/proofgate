"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, readVisitorId, type PublicTemplateRequest, type TemplateField } from "@/lib/api";
import { requestKindLabel, requestStatus } from "@/lib/template-requests";

type Path = "submit" | "request" | null;

const emptyRequest = {
  title: "",
  description: "",
  sourceUrl: "",
  exampleCondition: "",
  projectName: "",
  contactX: "",
  contactTelegram: "",
  contactEmail: "",
  wallet: "",
  company: "",
};

const emptyField = (): TemplateField => ({ path: "", meaning: "", condition: "", valueType: "string" });

const emptySubmit = {
  title: "",
  description: "",
  templateId: "",
  sourceUrl: "",
  httpMethod: "GET",
  fields: [emptyField()],
  testSteps: "",
  sampleAttestation: "",
  publicFields: "",
  appId: "",
  projectName: "",
  contactX: "",
  contactTelegram: "",
  contactEmail: "",
  wallet: "",
  attestedNoSecrets: false,
  company: "",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function RequestTemplatePage() {
  const [path, setPath] = useState<Path>(null);
  const [reqForm, setReqForm] = useState(emptyRequest);
  const [subForm, setSubForm] = useState(emptySubmit);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ id: string; kind: "request" | "submission" } | null>(null);
  const [board, setBoard] = useState<PublicTemplateRequest[] | null>(null);
  const [boardErr, setBoardErr] = useState("");

  function refreshBoard() {
    setBoardErr("");
    api<{ requests: PublicTemplateRequest[] }>("/api/template-requests")
      .then((r) => setBoard(r.requests))
      .catch((e: { message?: string }) => {
        setBoard([]);
        setBoardErr(e.message ?? "Couldn’t load requests.");
      });
  }

  useEffect(() => { refreshBoard(); }, []);

  function setReq<K extends keyof typeof emptyRequest>(key: K, value: string) {
    setReqForm((f) => ({ ...f, [key]: value }));
  }
  function setSub<K extends keyof typeof emptySubmit>(key: K, value: (typeof emptySubmit)[K]) {
    setSubForm((f) => ({ ...f, [key]: value }));
  }
  function setField(i: number, patch: Partial<TemplateField>) {
    setSubForm((f) => ({ ...f, fields: f.fields.map((row, j) => (j === i ? { ...row, ...patch } : row)) }));
  }

  async function submitRequest() {
    setErr("");
    setBusy(true);
    try {
      const r = await api<{ id: string }>("/api/template-requests", { method: "POST", body: JSON.stringify({ kind: "request", ...reqForm }) });
      setDone({ id: r.id, kind: "request" });
      setReqForm(emptyRequest);
      refreshBoard();
    } catch (e: unknown) {
      const ex = e as { message?: string; body?: { message?: string } };
      setErr(ex.body?.message ?? ex.message ?? "Couldn’t send the request.");
    } finally {
      setBusy(false);
    }
  }

  async function submitTemplate() {
    setErr("");
    setBusy(true);
    try {
      const r = await api<{ id: string }>("/api/template-requests", {
        method: "POST",
        body: JSON.stringify({
          kind: "submission",
          ...subForm,
          fields: subForm.fields.filter((f) => f.path.trim() && f.meaning.trim() && f.condition.trim()),
        }),
      });
      setDone({ id: r.id, kind: "submission" });
      setSubForm(emptySubmit);
      refreshBoard();
    } catch (e: unknown) {
      const ex = e as { message?: string; body?: { message?: string } };
      setErr(ex.body?.message ?? ex.message ?? "Couldn’t submit the template.");
    } finally {
      setBusy(false);
    }
  }

  async function onSampleFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 100_000) {
      setErr("The sample file is too large (100 KB max). Please paste only the public fields if you can.");
      return;
    }
    setSub("sampleAttestation", await file.text());
  }

  async function upvote(id: string) {
    try {
      const visitor = readVisitorId();
      await api(`/api/template-requests/${id}/upvote`, { method: "POST", body: JSON.stringify(visitor ? { visitor } : {}) });
      refreshBoard();
    } catch (e: unknown) {
      const ex = e as { message?: string; body?: { message?: string } };
      setErr(ex.body?.message ?? ex.message ?? "Couldn’t record your vote.");
    }
  }

  const canSendRequest = reqForm.title.trim().length >= 3 && reqForm.description.trim().length >= 10 && reqForm.sourceUrl.trim() && reqForm.exampleCondition.trim()
    && (reqForm.contactX.trim() || reqForm.contactTelegram.trim() || reqForm.contactEmail.trim());
  const filledFields = subForm.fields.filter((f) => f.path.trim() && f.meaning.trim() && f.condition.trim());
  const uuidOk = !subForm.templateId.trim() || UUID_RE.test(subForm.templateId.trim());
  const canSendSubmit = subForm.title.trim().length >= 3 && subForm.description.trim().length >= 10 && UUID_RE.test(subForm.templateId.trim())
    && subForm.sourceUrl.trim() && filledFields.length >= 1 && subForm.testSteps.trim().length >= 10
    && (subForm.contactX.trim() || subForm.contactTelegram.trim() || subForm.contactEmail.trim())
    && subForm.attestedNoSecrets;

  return (
    <>
      <p className="mute" style={{ marginBottom: 8 }}><Link href="/projects">← For projects</Link></p>
      <p className="kicker">Templates</p>
      <h1>Templates for your <em>campaign</em></h1>
      <p className="lead">If you already created a zkTLS template in Primus DevHub, submit it for review. If you haven’t, tell us what you’d like people to prove and we can try to make one for you.</p>
      <p className="mute">To upvote an idea that’s already listed, go to <a href="#open-requests">Open requests</a> on this page.</p>

      <div id="request-form" className="path-grid" role="tablist" aria-label="Choose how to add a template">
        <button type="button" className={`card path-card${path === "submit" ? " on" : ""}`} aria-pressed={path === "submit"} onClick={() => { setPath("submit"); setErr(""); }}>
          <h3>I have a Primus template</h3>
          <p className="mute" style={{ margin: 0 }}>Submit a template you built yourself, with the verification details we need to review it.</p>
        </button>
        <button type="button" className={`card path-card${path === "request" ? " on" : ""}`} aria-pressed={path === "request"} onClick={() => { setPath("request"); setErr(""); }}>
          <h3>Make one for me</h3>
          <p className="mute" style={{ margin: 0 }}>Describe the check you need. If we can build it in Primus, it will show up in the campaign create form.</p>
        </button>
      </div>

      {done && (
        <div className="callout ok">
          <h3>{done.kind === "submission" ? "Submitted for review" : "Request sent"}</h3>
          <p>Your {done.kind === "submission" ? "submission" : "request"} ID is <code>{done.id}</code>. You can come back any time to check its status.</p>
          <p style={{ marginBottom: 0 }}><Link href={`/request/${done.id}`} className="btn">View status</Link></p>
        </div>
      )}

      {err && <div className="callout bad"><p style={{ margin: 0 }}>{err}</p></div>}

      {path === "request" && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>What should people prove?</h2>
          <label htmlFor="req-title">Title</label>
          <input id="req-title" value={reqForm.title} onChange={(e) => setReq("title", e.target.value)} placeholder="For example, GitHub account older than 1 year" maxLength={120} />

          <label htmlFor="req-desc">Description</label>
          <textarea id="req-desc" rows={4} value={reqForm.description} onChange={(e) => setReq("description", e.target.value)} placeholder="What this check is for, and why it matters for your campaign." maxLength={2000} />

          <label htmlFor="req-url">Website or data source (URL)</label>
          <input id="req-url" value={reqForm.sourceUrl} onChange={(e) => setReq("sourceUrl", e.target.value)} placeholder="https://github.com" inputMode="url" maxLength={500} />

          <label htmlFor="req-cond">Example condition</label>
          <input id="req-cond" value={reqForm.exampleCondition} onChange={(e) => setReq("exampleCondition", e.target.value)} placeholder="GitHub account older than 1 year" maxLength={400} />

          <label htmlFor="req-project">Project or campaign name (optional)</label>
          <input id="req-project" value={reqForm.projectName} onChange={(e) => setReq("projectName", e.target.value)} placeholder="Acme early supporters" maxLength={120} />

          <p className="mute">How can we reach you? Add at least one.</p>
          <label htmlFor="req-x">X handle</label>
          <input id="req-x" value={reqForm.contactX} onChange={(e) => setReq("contactX", e.target.value)} placeholder="@yourhandle" maxLength={80} />
          <label htmlFor="req-tg">Telegram</label>
          <input id="req-tg" value={reqForm.contactTelegram} onChange={(e) => setReq("contactTelegram", e.target.value)} placeholder="@yourhandle" maxLength={80} />
          <label htmlFor="req-email">Email</label>
          <input id="req-email" value={reqForm.contactEmail} onChange={(e) => setReq("contactEmail", e.target.value)} placeholder="you@example.com" inputMode="email" maxLength={120} />

          <label htmlFor="req-wallet">Wallet (optional)</label>
          <input id="req-wallet" value={reqForm.wallet} onChange={(e) => setReq("wallet", e.target.value)} placeholder="0x…" maxLength={64} />

          <div className="hp" aria-hidden="true">
            <label htmlFor="req-company">Company website</label>
            <input id="req-company" tabIndex={-1} autoComplete="off" value={reqForm.company} onChange={(e) => setReq("company", e.target.value)} />
          </div>

          <div className="row" style={{ marginTop: 16 }}>
            <button disabled={!canSendRequest || busy} onClick={submitRequest}>{busy ? "Sending…" : "Send request"}</button>
          </div>
        </div>
      )}

      {path === "submit" && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Submit your Primus template</h2>
          <p className="mute">We’ll run a few automatic checks, then review it before it appears in the campaign create form. Approved templates are marked as community templates.</p>

          <label htmlFor="sub-title">What it proves (plain words)</label>
          <input id="sub-title" value={subForm.title} onChange={(e) => setSub("title", e.target.value)} placeholder="For example, X account has at least 100 followers" maxLength={120} />

          <label htmlFor="sub-desc">Description</label>
          <textarea id="sub-desc" rows={4} value={subForm.description} onChange={(e) => setSub("description", e.target.value)} placeholder="What this check is for, and any context a reviewer should know." maxLength={2000} />

          <label htmlFor="sub-tid">Primus template ID</label>
          <input id="sub-tid" value={subForm.templateId} onChange={(e) => setSub("templateId", e.target.value)} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" maxLength={36} />
          {subForm.templateId.trim() && !uuidOk && <p className="mute">That doesn’t look like a UUID. Paste the template ID from Primus DevHub.</p>}

          <div className="row">
            <div className="grow">
              <label htmlFor="sub-url">Data source URL the template requests</label>
              <input id="sub-url" value={subForm.sourceUrl} onChange={(e) => setSub("sourceUrl", e.target.value)} placeholder="https://api.example.com/v1/me" inputMode="url" maxLength={500} />
            </div>
            <div>
              <label htmlFor="sub-method">HTTP method</label>
              <select id="sub-method" value={subForm.httpMethod} onChange={(e) => setSub("httpMethod", e.target.value)}>
                {["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
          </div>

          <h3>Data fields the template reads</h3>
          <p className="mute">Add each JSON path, what it means, the condition to check, and the value type.</p>
          {subForm.fields.map((f, i) => (
            <div className="field-block" key={i}>
              <div className="row">
                <strong className="grow">Field {i + 1}</strong>
                {subForm.fields.length > 1 && <button type="button" className="secondary" onClick={() => setSub("fields", subForm.fields.filter((_, j) => j !== i))}>Remove</button>}
              </div>
              <label htmlFor={`f-path-${i}`}>JSON path</label>
              <input id={`f-path-${i}`} value={f.path} onChange={(e) => setField(i, { path: e.target.value })} placeholder="$.data.followers" maxLength={200} />
              <label htmlFor={`f-mean-${i}`}>What it means</label>
              <input id={`f-mean-${i}`} value={f.meaning} onChange={(e) => setField(i, { meaning: e.target.value })} placeholder="Public follower count" maxLength={400} />
              <label htmlFor={`f-cond-${i}`}>Condition to check</label>
              <input id={`f-cond-${i}`} value={f.condition} onChange={(e) => setField(i, { condition: e.target.value })} placeholder="$.data.followers >= 100" maxLength={400} />
              <label htmlFor={`f-type-${i}`}>Value type</label>
              <select id={`f-type-${i}`} value={f.valueType} onChange={(e) => setField(i, { valueType: e.target.value })}>
                <option value="string">string</option>
                <option value="number">number</option>
                <option value="boolean">boolean</option>
                <option value="json">json</option>
              </select>
            </div>
          ))}
          {subForm.fields.length < 16 && (
            <button type="button" className="secondary" onClick={() => setSub("fields", [...subForm.fields, emptyField()])}>Add another field</button>
          )}

          <label htmlFor="sub-steps" style={{ marginTop: 16 }}>Test steps / how to log in</label>
          <textarea id="sub-steps" rows={4} value={subForm.testSteps} onChange={(e) => setSub("testSteps", e.target.value)} placeholder="Which site page the reviewer must open, and how to log in so the extension can run a real proof." maxLength={4000} />

          <label htmlFor="sub-sample">Sample attestation JSON (optional, encouraged)</label>
          <p className="mute">Paste or upload a proof result. Strip personal data first if you can — we’ll also redact values that look personal (emails, user IDs, wallets) and we never store signatures.</p>
          <input type="file" accept="application/json,.json,text/plain" onChange={(e) => void onSampleFile(e.target.files?.[0])} />
          <textarea id="sub-sample" rows={6} value={subForm.sampleAttestation} onChange={(e) => setSub("sampleAttestation", e.target.value)} placeholder='{"request":{"url":"https://…","method":"GET"},"reponseResolve":[…],"data":"{…}"}' />

          <label htmlFor="sub-public">Or paste the public fields (optional)</label>
          <textarea id="sub-public" rows={3} value={subForm.publicFields} onChange={(e) => setSub("publicFields", e.target.value)} placeholder='{"followers": 150}' />

          <label htmlFor="sub-app">DevHub appId (optional)</label>
          <input id="sub-app" value={subForm.appId} onChange={(e) => setSub("appId", e.target.value)} placeholder="The appId this template was created under" maxLength={80} />

          <label htmlFor="sub-project">Project or campaign name (optional)</label>
          <input id="sub-project" value={subForm.projectName} onChange={(e) => setSub("projectName", e.target.value)} placeholder="Acme early supporters" maxLength={120} />

          <p className="mute">How can we reach you? Add at least one.</p>
          <label htmlFor="sub-x">X handle</label>
          <input id="sub-x" value={subForm.contactX} onChange={(e) => setSub("contactX", e.target.value)} placeholder="@yourhandle" maxLength={80} />
          <label htmlFor="sub-tg">Telegram</label>
          <input id="sub-tg" value={subForm.contactTelegram} onChange={(e) => setSub("contactTelegram", e.target.value)} placeholder="@yourhandle" maxLength={80} />
          <label htmlFor="sub-email">Email</label>
          <input id="sub-email" value={subForm.contactEmail} onChange={(e) => setSub("contactEmail", e.target.value)} placeholder="you@example.com" inputMode="email" maxLength={120} />

          <label htmlFor="sub-wallet">Wallet (optional)</label>
          <input id="sub-wallet" value={subForm.wallet} onChange={(e) => setSub("wallet", e.target.value)} placeholder="0x…" maxLength={64} />

          <label className="check-label" htmlFor="sub-confirm">
            <input id="sub-confirm" type="checkbox" checked={subForm.attestedNoSecrets} onChange={(e) => setSub("attestedNoSecrets", e.target.checked)} />
            I confirm this template only reads the fields listed above and does not contain API secrets, cookies, or other private credentials.
          </label>

          <div className="hp" aria-hidden="true">
            <label htmlFor="sub-company">Company website</label>
            <input id="sub-company" tabIndex={-1} autoComplete="off" value={subForm.company} onChange={(e) => setSub("company", e.target.value)} />
          </div>

          <div className="row" style={{ marginTop: 16 }}>
            <button disabled={!canSendSubmit || busy} onClick={submitTemplate}>{busy ? "Submitting…" : "Submit for review"}</button>
          </div>
        </div>
      )}

      <h2 id="open-requests">Open requests</h2>
      <p className="mute">Upvote a request you’d also use. One vote per wallet or browser. Or <a href="#request-form">suggest a new one</a>.</p>
      {board === null && !boardErr && <p className="mute">Loading…</p>}
      {boardErr && (
        <div className="callout bad">
          <p style={{ margin: 0 }}>{boardErr}</p>
          <p style={{ margin: "12px 0 0" }}><button type="button" className="secondary" onClick={() => { setBoard(null); refreshBoard(); }}>Retry</button></p>
        </div>
      )}
      {board && board.length === 0 && !boardErr && (
        <div className="card">
          <p style={{ marginBottom: 0 }}>No requests yet. Be the first to <a href="#request-form">suggest one</a>.</p>
        </div>
      )}
      {board?.map((r) => {
        const st = requestStatus(r.status);
        return (
          <div className="card" key={r.id}>
            <div className="row">
              <div className="grow">
                <div className="badge-row">
                  <strong>{r.title}</strong>
                  <span className="pill">{requestKindLabel(r.kind)}</span>
                  <span className={`pill ${st.tone}`}>{st.label}</span>
                </div>
              </div>
              <button type="button" className="secondary" onClick={() => upvote(r.id)}>Upvote · {r.upvotes}</button>
              <Link href={`/request/${r.id}`} className="btn secondary">Status</Link>
            </div>
          </div>
        );
      })}
    </>
  );
}
