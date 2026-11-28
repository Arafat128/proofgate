"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { OwnerKeyField, readStoredOwnerKey } from "@/components/OwnerKeyField";
import { ProjectsTabs } from "@/components/ProjectsTabs";
import { api, type AdminTemplateRequest, type TemplateRequestStatus } from "@/lib/api";
import { requestStatus } from "@/lib/template-requests";

export default function RequestDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [token, setToken] = useState("");
  const [needKey, setNeedKey] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [req, setReq] = useState<AdminTemplateRequest | null>(null);
  const [newCount, setNewCount] = useState(0);
  const [note, setNote] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [templateTitle, setTemplateTitle] = useState("");
  const [delOpen, setDelOpen] = useState(false);
  const [delName, setDelName] = useState("");
  const [deleting, setDeleting] = useState(false);

  useEffect(() => { setToken(readStoredOwnerKey()); }, []);

  const load = useCallback(() => {
    api<{ request: AdminTemplateRequest; newCount: number }>(`/api/admin/template-requests/${id}`, { admin: token || undefined })
      .then((r) => {
        setReq(r.request);
        setNewCount(r.newCount);
        setNote(r.request.ownerNote ?? "");
        setTemplateId(r.request.templateId ?? "");
        setTemplateTitle(r.request.title);
        setErr("");
        setNeedKey(false);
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
      setMsg(status === "done" ? "Marked done. The template is in the create form." : "Request updated.");
    } catch (e: unknown) {
      const ex = e as { body?: { message?: string }; message?: string };
      setErr(ex.body?.message ?? ex.message ?? "Couldn’t update this request.");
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

  return (
    <div className="wide">
      <p className="mute" style={{ marginBottom: 8 }}><Link href="/projects/requests">← Template requests</Link></p>
      <ProjectsTabs newCount={newCount} />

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
            <span className={`pill ${requestStatus(req.status).tone}`}>{requestStatus(req.status).label}</span>
          </div>
          <p className="mute">{req.upvotes} upvote{req.upvotes === 1 ? "" : "s"} · ID <code>{req.id}</code></p>

          <div className="card">
            <p>{req.description}</p>
            <p><strong>Source.</strong> <a href={req.sourceUrl} target="_blank" rel="noreferrer">{req.sourceUrl}</a></p>
            <p><strong>Example condition.</strong> {req.exampleCondition}</p>
            {req.projectName && <p><strong>Project.</strong> {req.projectName}</p>}
            <p><strong>Contact.</strong> {[
              req.contactX && `X @${req.contactX.replace(/^@/, "")}`,
              req.contactTelegram && `Telegram @${req.contactTelegram.replace(/^@/, "")}`,
              req.contactEmail,
              req.wallet && `wallet ${req.wallet}`,
            ].filter(Boolean).join(" · ") || "None given"}</p>
          </div>

          <div className="card">
            <label htmlFor="owner-note">Public note (optional)</label>
            <textarea id="owner-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="A short update the requester can see." />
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
          </div>

          {delOpen ? (
            <div className="callout bad">
              <h3>Delete this request?</h3>
              <p>This cannot be undone. Type the request title to confirm, or click Delete again.</p>
              <label htmlFor="del-req">Request title</label>
              <input id="del-req" value={delName} onChange={(e) => setDelName(e.target.value)} placeholder={req.title} autoComplete="off" />
              <div className="row">
                <button className="danger" disabled={deleting} onClick={remove}>Delete</button>
                <button className="secondary" disabled={deleting} onClick={() => { setDelOpen(false); setDelName(""); }}>Cancel</button>
              </div>
            </div>
          ) : (
            <button type="button" className="danger" onClick={() => setDelOpen(true)}>Delete request</button>
          )}
        </>
      )}
    </div>
  );
}
