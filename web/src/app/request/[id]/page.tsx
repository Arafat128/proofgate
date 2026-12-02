"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, readVisitorId, type PublicTemplateRequest } from "@/lib/api";
import { requestKindLabel, requestStatus } from "@/lib/template-requests";

export default function RequestStatusPage() {
  const { id } = useParams<{ id: string }>();
  const [req, setReq] = useState<PublicTemplateRequest | null>(null);
  const [err, setErr] = useState("");
  const [voteMsg, setVoteMsg] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setErr("");
    setLoading(true);
    api<PublicTemplateRequest>(`/api/template-requests/${id}`)
      .then((row) => { setReq(row); setLoading(false); })
      .catch((e: { status?: number; body?: { message?: string }; message?: string }) => {
        setReq(null);
        setLoading(false);
        setErr(e.body?.message ?? (e.status === 404 ? "This request was not found." : e.message ?? "Couldn’t load this request."));
      });
  }, [id]);

  useEffect(() => { load(); }, [load]);

  async function upvote() {
    try {
      const visitor = readVisitorId();
      const r = await api<{ upvotes: number }>(`/api/template-requests/${id}/upvote`, { method: "POST", body: JSON.stringify(visitor ? { visitor } : {}) });
      setReq((cur) => cur ? { ...cur, upvotes: r.upvotes } : cur);
      setVoteMsg("Thanks — your vote was counted.");
    } catch (e: unknown) {
      const ex = e as { body?: { message?: string } };
      setVoteMsg(ex.body?.message ?? "Couldn’t record your vote.");
    }
  }

  if (err) {
    return (
      <div className="callout bad">
        <h3>We couldn’t open this request</h3>
        <p>{err}</p>
        <p style={{ marginBottom: 0 }}>
          <button type="button" className="secondary" onClick={load}>Retry</button>
          {" "}
          <Link href="/request#open-requests" className="btn secondary">Back to open requests</Link>
        </p>
      </div>
    );
  }
  if (loading || !req) return <p className="mute">Loading…</p>;

  const st = requestStatus(req.status);
  const isSub = req.kind === "submission";
  return (
    <>
      <p className="mute" style={{ marginBottom: 8 }}><Link href="/request#open-requests">← Open requests</Link></p>
      <div className="badge-row">
        <h1 style={{ marginBottom: 0 }}>{req.title}</h1>
        <span className="pill">{requestKindLabel(req.kind)}</span>
        <span className={`pill ${st.tone}`}>{st.label}</span>
      </div>
      <p className="mute">{isSub ? "Submission" : "Request"} ID <code>{req.id}</code> · {req.upvotes} upvote{req.upvotes === 1 ? "" : "s"}</p>

      {req.status === "done" && (
        <div className="callout ok">
          <h3>Template ready</h3>
          <p>This check is available when you create a campaign{req.templateId ? <> (template ID <code>{req.templateId}</code>)</> : ""}.</p>
          <p style={{ marginBottom: 0 }}><Link href="/projects" className="btn">Create a campaign</Link></p>
        </div>
      )}
      {req.status === "declined" && (
        <div className="callout">
          <h3>Declined</h3>
          <p>{req.ownerNote || "We can’t accept this check right now."}</p>
        </div>
      )}
      {req.status === "in_progress" && (
        <div className="callout warn">
          <h3>In progress</h3>
          <p>We’re looking at how to build this check.{req.ownerNote ? ` ${req.ownerNote}` : ""}</p>
        </div>
      )}
      {req.status === "pending_review" && (
        <div className="callout warn">
          <h3>Pending review</h3>
          <p>We received your template and will review the details{req.ownerNote ? `. ${req.ownerNote}` : "."}</p>
        </div>
      )}
      {req.status === "changes_requested" && (
        <div className="callout">
          <h3>Changes requested</h3>
          <p>{req.ownerNote || "Please update the details and submit again."}</p>
        </div>
      )}
      {req.status === "new" && req.ownerNote ? (
        <div className="callout"><p>{req.ownerNote}</p></div>
      ) : null}

      {req.description && <p className="lead">{req.description}</p>}
      <div className="card">
        {req.sourceUrl && <p><strong>Source.</strong> {req.httpMethod ? <code>{req.httpMethod}</code> : null}{" "}<a href={req.sourceUrl} target="_blank" rel="noreferrer">{req.sourceUrl}</a></p>}
        {req.templateId && <p><strong>Template ID.</strong> <code>{req.templateId}</code></p>}
        {req.fingerprint && <p><strong>Template fingerprint.</strong> <code>{req.fingerprint}</code></p>}
        {req.exampleCondition && !isSub && <p><strong>Example condition.</strong> {req.exampleCondition}</p>}
        {req.fields && req.fields.length > 0 && (
          <>
            <p><strong>Fields.</strong></p>
            <ul>
              {req.fields.map((f, i) => (
                <li key={i}><code>{f.path}</code> — {f.meaning}. Condition: <code>{f.condition}</code> ({f.valueType})</li>
              ))}
            </ul>
          </>
        )}
        {req.testSteps && <p><strong>Test steps.</strong> {req.testSteps}</p>}
        {req.projectName && <p><strong>Project.</strong> {req.projectName}</p>}
        {req.autoChecks && (
          <>
            <p><strong>Automatic checks.</strong></p>
            <ul className="check-list">
              <li className={req.autoChecks.uuidOk ? "ok" : "bad"}>Template ID format {req.autoChecks.uuidOk ? "looks valid" : "is not a UUID"}</li>
              {req.autoChecks.hostWarning && <li className="warn">{req.autoChecks.hostWarning}</li>}
              {req.autoChecks.sample && (
                <>
                  <li className={req.autoChecks.sample.parsed ? "ok" : "bad"}>{req.autoChecks.sample.parsed ? "Sample attestation parsed" : `Sample attestation: ${req.autoChecks.sample.error || "could not be parsed"}`}</li>
                  {req.autoChecks.sample.parsed && (
                    <>
                      <li className={req.autoChecks.sample.urlMatch ? "ok" : "bad"}>Request URL {req.autoChecks.sample.urlMatch ? "matches" : "does not match"} the declared source</li>
                      <li className={req.autoChecks.sample.methodMatch ? "ok" : "bad"}>HTTP method {req.autoChecks.sample.methodMatch ? "matches" : "does not match"}</li>
                      <li className={req.autoChecks.sample.fieldsMatch ? "ok" : "bad"}>
                        Declared fields {req.autoChecks.sample.fieldsMatch ? "are present in the sample" : `are missing: ${(req.autoChecks.sample.missingFields ?? []).join(", ")}`}
                      </li>
                      {req.autoChecks.sample.hasPersonalData && <li className="warn">The sample included values that looked personal. They were redacted before saving.</li>}
                    </>
                  )}
                </>
              )}
            </ul>
          </>
        )}
        {req.ownerNote && req.status === "done" && <p><strong>Note.</strong> {req.ownerNote}</p>}
      </div>

      <div className="row">
        <button type="button" className="secondary" onClick={upvote}>Upvote · {req.upvotes}</button>
        <Link href="/request" className="btn secondary">Back to templates</Link>
      </div>
      {voteMsg && <p className="mute">{voteMsg}</p>}
    </>
  );
}
