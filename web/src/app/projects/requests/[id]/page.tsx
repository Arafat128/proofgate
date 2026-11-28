"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { OwnerKeyField, readStoredOwnerKey } from "@/components/OwnerKeyField";
import { ProjectsTabs } from "@/components/ProjectsTabs";
import { api, type AdminTemplateRequest, type TemplateRequestStatus } from "@/lib/api";
import { requestKindLabel, requestStatus } from "@/lib/template-requests";

export default function RequestDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [token, setToken] = useState("");
  const [needKey, setNeedKey] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [req, setReq] = useState<AdminTemplateRequest | null>(null);
  const [newCount, setNewCount] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [note, setNote] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [templateTitle, setTemplateTitle] = useState("");
  const [delOpen, setDelOpen] = useState(false);
  const [delName, setDelName] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testLinks, setTestLinks] = useState<{ claimPath: string; debugPath: string } | null>(null);

  useEffect(() => { setToken(readStoredOwnerKey()); }, []);

  const load = useCallback(() => {
    api<{ request: AdminTemplateRequest; newCount: number; pendingCount?: number }>(`/api/admin/template-requests/${id}`, { admin: token || undefined })
      .then((r) => {
        setReq(r.request);
        setNewCount(r.newCount);
        setPendingCount(r.pendingCount ?? 0);
        setNote(r.request.ownerNote ?? "");
        setTemplateId(r.request.templateId ?? "");
        setTemplateTitle(r.request.title);
        setErr("");
        setNeedKey(false);
        if (r.request.testCampaignId) {
          setTestLinks({
            claimPath: `/c/${r.request.testCampaignId}`,
            debugPath: `/debug?campaignId=${encodeURIComponent(r.request.testCampaignId)}&templateId=${encodeURIComponent(r.request.templateId ?? "")}&requestId=${encodeURIComponent(r.request.id)}`,
          });
        }
      })
      .catch((e: { status?: number; message?: string; body?: { message?: string } }) => {
        if (e.status === 401) { setNeedKey(true); setErr("This setup needs an owner key to view requests."); return; }
        setErr(e.body?.message ?? e.message ?? "Couldn’t load this request.");
      });
  }, [id, token]);

  useEffect(() => { load(); }, [load]);

  async function save(status?: TemplateRequestStatus) {
    setErr("");
    try {
      const r = await api<{ request: AdminTemplateRequest }>(`/api/admin/template-requests/${id}`, {
        method: "PATCH",
        admin: token || undefined,
        body: JSON.stringify({
          status,
          ownerNote: note,
          templateId,
          templateTitle: templateTitle || undefined,
        }),
      });
      setReq(r.request);
      const approved = status === "done";
      setMsg(approved
        ? (r.request.kind === "submission" ? "Approved. The community template is in the create form." : "Marked done. The template is in the create form.")
        : status === "changes_requested"
          ? "Asked for changes. The submitter will see your note."
          : "Request updated.");
    } catch (e: unknown) {
      const ex = e as { body?: { message?: string }; message?: string };
      setErr(ex.body?.message ?? ex.message ?? "Couldn’t update this request.");
    }
  }

  async function testIt() {
    setErr("");
    setTesting(true);
    try {
      const r = await api<{ claimPath: string; debugPath: string }>(`/api/admin/template-requests/${id}/test-campaign`, {
        method: "POST",
        admin: token || undefined,
        body: JSON.stringify({}),
      });
      setTestLinks({ claimPath: r.claimPath, debugPath: r.debugPath });
      setMsg("A hidden test campaign is ready. Open it to run a real proof with the extension, then inspect the result on the developer page.");
    } catch (e: unknown) {
      const ex = e as { body?: { message?: string }; message?: string };
      setErr(ex.body?.message ?? ex.message ?? "Couldn’t open a test campaign.");
    } finally {
      setTesting(false);
    }
  }

  async function remove() {
    setDeleting(true);
    try {
      await api(`/api/admin/template-requests/${id}`, { method: "DELETE", admin: token || undefined });
      router.push("/projects/requests");
    } catch (e: unknown) {
      setDeleting(false);
      const ex = e as { message?: string };
      setErr(ex.message ?? "Couldn’t delete this request.");
    }
  }

  const isSub = req?.kind === "submission";
  const checks = req?.autoChecks;

  return (
    <div className="wide">
      <p className="mute" style={{ marginBottom: 8 }}><Link href="/projects/requests">← Template requests</Link></p>
      <ProjectsTabs newCount={newCount + pendingCount} />

      {needKey && (
        <OwnerKeyField
          value={token}
          onChange={setToken}
          reason="This copy of ProofGate is set up for shared or public use, so managing requests needs a key."
        />
      )}
      {err && <div className="callout bad"><p style={{ margin: 0 }}>{err}</p></div>}
      {msg && <div className="callout ok"><p style={{ margin: 0 }}>{msg}</p></div>}
      {!req && !err && <p className="mute">Loading…</p>}

      {req && (
        <>
          <div className="badge-row">
            <h1 style={{ marginBottom: 0 }}>{req.title}</h1>
            <span className="pill">{requestKindLabel(req.kind)}</span>
            <span className={`pill ${requestStatus(req.status).tone}`}>{requestStatus(req.status).label}</span>
          </div>
          <p className="mute">{req.upvotes} upvote{req.upvotes === 1 ? "" : "s"} · ID <code>{req.id}</code></p>

          <div className="card">
            <p>{req.description}</p>
            <p><strong>Source.</strong> {req.httpMethod ? <code>{req.httpMethod}</code> : null}{" "}{req.sourceUrl ? <a href={req.sourceUrl} target="_blank" rel="noreferrer">{req.sourceUrl}</a> : "—"}</p>
            {req.templateId && <p><strong>Template ID.</strong> <code>{req.templateId}</code></p>}
            {req.fingerprint && <p><strong>Fingerprint.</strong> <code>{req.fingerprint}</code></p>}
            {req.exampleCondition && !isSub && <p><strong>Example condition.</strong> {req.exampleCondition}</p>}
            {req.fields && req.fields.length > 0 && (
              <>
                <p><strong>Declared fields.</strong></p>
                <ul>
                  {req.fields.map((f, i) => (
                    <li key={i}><code>{f.path}</code> — {f.meaning}. Condition: <code>{f.condition}</code> ({f.valueType})</li>
                  ))}
                </ul>
              </>
            )}
            {req.testSteps && (
              <>
                <p><strong>Test steps.</strong></p>
                <p style={{ whiteSpace: "pre-wrap" }}>{req.testSteps}</p>
              </>
            )}
            {req.appId && <p><strong>DevHub appId.</strong> <code>{req.appId}</code></p>}
            {req.projectName && <p><strong>Project.</strong> {req.projectName}</p>}
            <p><strong>Contact.</strong> {[
              req.contactX && `X @${req.contactX.replace(/^@/, "")}`,
              req.contactTelegram && `Telegram @${req.contactTelegram.replace(/^@/, "")}`,
              req.contactEmail,
              req.wallet && `wallet ${req.wallet}`,
            ].filter(Boolean).join(" · ") || "None given"}</p>
            {isSub && <p><strong>Confirmation.</strong> {req.attestedNoSecrets ? "Submitter confirmed the template only reads the stated fields and contains no secrets." : "Confirmation missing."}</p>}
          </div>

          {isSub && checks && (
            <div className="card">
              <h2 style={{ marginTop: 0 }}>Automatic checks</h2>
              <ul className="check-list">
                <li className={checks.uuidOk ? "ok" : "bad"}>Template ID format {checks.uuidOk ? "looks valid" : "is not a UUID"}</li>
                {checks.hostWarning ? <li className="warn">{checks.hostWarning}</li> : <li className="ok">Data source host looks familiar</li>}
                {checks.sample ? (
                  <>
                    <li className={checks.sample.parsed ? "ok" : "bad"}>{checks.sample.parsed ? "Sample attestation parsed" : `Sample attestation: ${checks.sample.error || "could not be parsed"}`}</li>
                    {checks.sample.parsed && (
                      <>
                        <li className={checks.sample.urlMatch ? "ok" : "bad"}>Request URL {checks.sample.urlMatch ? "matches" : "does not match"} the declared source</li>
                        <li className={checks.sample.methodMatch ? "ok" : "bad"}>HTTP method {checks.sample.methodMatch ? "matches" : "does not match"}</li>
                        <li className={checks.sample.fieldsMatch ? "ok" : "bad"}>
                          Declared fields {checks.sample.fieldsMatch ? "are present in the sample" : `are missing: ${(checks.sample.missingFields ?? []).join(", ")}`}
                        </li>
                        <li className={checks.sample.fingerprintMatchesDeclared ? "ok" : "warn"}>
                          Sample fingerprint {checks.sample.fingerprintMatchesDeclared ? "matches the declared fields" : "differs from the fingerprint computed from the declared fields (key names or parse types may differ)"}
                        </li>
                        {checks.sample.hasPersonalData && <li className="warn">Personal-looking values in the sample were redacted before saving.</li>}
                      </>
                    )}
                  </>
                ) : (
                  <li className="warn">No sample attestation was provided.</li>
                )}
                {checks.publicFields?.parsed && (
                  <li className={checks.publicFields.fieldsMatch ? "ok" : "warn"}>
                    Public fields {checks.publicFields.fieldsMatch ? "include the declared keys" : `are missing: ${(checks.publicFields.missingFields ?? []).join(", ")}`}
                    {checks.publicFields.hasPersonalData ? " (personal-looking values were redacted)" : ""}
                  </li>
                )}
              </ul>
              {req.fingerprint && <p><strong>Stored fingerprint.</strong> <code>{req.fingerprint}</code></p>}
              {req.sampleAttestation && (
                <>
                  <p><strong>Sanitized sample.</strong></p>
                  <pre className="sample-pre">{req.sampleAttestation}</pre>
                </>
              )}
            </div>
          )}

          <div className="card">
            <label htmlFor="owner-note">Public note {isSub ? "(required to request changes)" : "(optional)"}</label>
            <textarea id="owner-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={isSub ? "A short update the submitter can see." : "A short update the requester can see."} />

            {isSub ? (
              <>
                <label htmlFor="ttitle">Title in the create form</label>
                <input id="ttitle" value={templateTitle} onChange={(e) => setTemplateTitle(e.target.value)} />
                <p className="mute">Approving adds this template to the create form as a community template, credited to the submitter. It is not used by any campaign until you approve it. In live mode, open the hidden test campaign and start it if you want to run a real proof with the extension.</p>
                <div className="row">
                  <button type="button" className="secondary" disabled={testing} onClick={testIt}>{testing ? "Opening…" : "Test it"}</button>
                  <button type="button" onClick={() => save("done")} disabled={!templateId.trim()}>Approve</button>
                  <button type="button" className="secondary" onClick={() => save("changes_requested")} disabled={!note.trim()}>Request changes</button>
                  <button type="button" className="secondary" onClick={() => save("declined")}>Decline</button>
                  <button type="button" className="secondary" onClick={() => save()}>Save note</button>
                </div>
                {testLinks && (
                  <p className="mute" style={{ marginBottom: 0 }}>
                    <Link href={testLinks.claimPath}>Open test campaign</Link>
                    {" · "}
                    <Link href={testLinks.debugPath}>Inspect on the developer page</Link>
                  </p>
                )}
              </>
            ) : (
              <>
                <label htmlFor="tid">Primus template ID (needed to mark as done)</label>
                <input id="tid" value={templateId} onChange={(e) => setTemplateId(e.target.value)} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" />
                <label htmlFor="ttitle">Title in the create form</label>
                <input id="ttitle" value={templateTitle} onChange={(e) => setTemplateTitle(e.target.value)} />
                <p className="mute">Create the template in Primus DevHub first, then paste the ID. Steps are in <code>docs/templates.md</code>.</p>
                <div className="row">
                  <button type="button" className="secondary" onClick={() => save("in_progress")}>Mark in progress</button>
                  <button type="button" onClick={() => save("done")} disabled={!templateId.trim()}>Mark done</button>
                  <button type="button" className="secondary" onClick={() => save("declined")}>Decline</button>
                  <button type="button" className="secondary" onClick={() => save()}>Save note</button>
                </div>
              </>
            )}
          </div>

          {delOpen ? (
            <div className="callout bad">
              <h3>Delete this {isSub ? "submission" : "request"}?</h3>
              <p>This cannot be undone. Type the title to confirm.</p>
              <label htmlFor="del-req">Title</label>
              <input id="del-req" value={delName} onChange={(e) => setDelName(e.target.value)} placeholder={req.title} autoComplete="off" />
              <div className="row">
                <button className="danger" disabled={deleting || delName.trim() !== req.title} onClick={remove}>Delete</button>
                <button className="secondary" disabled={deleting} onClick={() => { setDelOpen(false); setDelName(""); }}>Cancel</button>
              </div>
            </div>
          ) : (
            <button type="button" className="danger" onClick={() => setDelOpen(true)}>Delete {isSub ? "submission" : "request"}</button>
          )}
        </>
      )}
    </div>
  );
}
