import { publicParseError } from "./http-errors.js";
import { createHash, randomUUID } from "node:crypto";
import type { Express, Request, Response } from "express";
import { isAddress } from "viem";
import { z } from "zod";
import type { Config } from "./config.js";
import {
  countTemplateRequestsByStatus,
  deleteCustomTemplatesByRequest,
  deleteTemplateRequest,
  getCampaign,
  getTemplateRequest,
  insertCampaign,
  insertTemplateRequest,
  listCustomTemplates,
  listPublicTemplateRequests,
  listTemplateRequests,
  publicTemplateRequest,
  updateTemplateRequest,
  upvoteTemplateRequest,
  upsertCustomTemplate,
  type Db,
  type TemplateRequestKind,
  type TemplateRequestStatus,
  type TemplateRequestRow,
} from "./db.js";
import { createRateLimiter, DEFAULT_REQUEST_LIMIT, DEFAULT_UPVOTE_LIMIT, type RateLimiter, type RateLimitOptions } from "./ratelimit.js";
import { listAllTemplates } from "./templates.js";
import type { RuleKind } from "./types.js";
import {
  HTTP_METHODS,
  VALUE_TYPES,
  isTemplateUuid,
  keyFromPath,
  runSubmitChecks,
  submitterCredit,
  suggestedConditionsOf,
  type DeclaredField,
} from "./template-submit.js";

const STATUSES = ["new", "in_progress", "pending_review", "changes_requested", "done", "declined"] as const;
const KINDS_REQ: TemplateRequestKind[] = ["request", "submission"];

const trimmed = (min: number, max: number) =>
  z.string().transform((v) => v.trim()).pipe(z.string().min(min).max(max));

const handle = z
  .string()
  .transform((v) =>
    v
      .trim()
      .replace(/^https?:\/\/(www\.)?(x\.com|twitter\.com|t\.me)\//i, "")
      .replace(/^@/, "")
      .trim(),
  )
  .pipe(z.union([z.literal(""), z.string().regex(/^[A-Za-z0-9_]{2,40}$/, "Enter a valid handle")]));

const email = z
  .string()
  .transform((v) => v.trim())
  .pipe(z.union([z.literal(""), z.string().email()]));

const httpUrl = z
  .string()
  .transform((v) => v.trim())
  .pipe(
    z
      .string()
      .min(8)
      .max(500)
      .refine((v) => /^https?:\/\//i.test(v) && URL.canParse(v), "must be an http or https link"),
  );

const walletField = z
  .string()
  .transform((v) => v.trim())
  .pipe(z.union([z.literal(""), z.string().refine(isAddress, "invalid address")]))
  .optional()
  .default("");

const contactRefine = {
  message: "Add at least one way to reach you: an X handle, Telegram, or email.",
  path: ["contactEmail"] as (string | number)[],
};

const RequestInput = z
  .object({
    kind: z.literal("request").optional(),
    title: trimmed(3, 120),
    description: trimmed(10, 2000),
    sourceUrl: httpUrl,
    exampleCondition: trimmed(3, 400),
    projectName: z.string().transform((v) => v.trim()).pipe(z.string().max(120)).optional().default(""),
    contactX: handle.optional().default(""),
    contactTelegram: handle.optional().default(""),
    contactEmail: email.optional().default(""),
    wallet: walletField,
    /** Honeypot. Must stay empty. */
    company: z.string().optional().default(""),
  })
  .refine((v) => !!(v.contactX || v.contactTelegram || v.contactEmail), contactRefine);

const FieldInput = z.object({
  path: trimmed(2, 200),
  meaning: trimmed(2, 400),
  condition: trimmed(1, 400),
  valueType: z.enum(VALUE_TYPES).optional().default("string"),
});

const jsonOrText = z.union([z.string(), z.record(z.string(), z.unknown()), z.array(z.unknown())]).optional();

const SubmitInput = z
  .object({
    kind: z.literal("submission").optional(),
    title: trimmed(3, 120),
    description: trimmed(10, 2000),
    templateId: z
      .string()
      .transform((v) => v.trim())
      .pipe(z.string().refine(isTemplateUuid, "Enter a valid Primus template ID (UUID format).")),
    sourceUrl: httpUrl,
    httpMethod: z
      .string()
      .transform((v) => v.trim().toUpperCase())
      .pipe(z.enum(HTTP_METHODS, { message: "Choose an HTTP method such as GET or POST." })),
    fields: z.array(FieldInput).min(1, "Add at least one data field the template reads.").max(16),
    testSteps: trimmed(10, 4000),
    sampleAttestation: jsonOrText,
    publicFields: jsonOrText,
    appId: z.string().transform((v) => v.trim()).pipe(z.string().max(80)).optional().default(""),
    projectName: z.string().transform((v) => v.trim()).pipe(z.string().max(120)).optional().default(""),
    contactX: handle.optional().default(""),
    contactTelegram: handle.optional().default(""),
    contactEmail: email.optional().default(""),
    wallet: walletField,
    attestedNoSecrets: z.literal(true, { message: "Please confirm the template only reads the stated fields and contains no secrets." }),
    company: z.string().optional().default(""),
  })
  .refine((v) => !!(v.contactX || v.contactTelegram || v.contactEmail), contactRefine);

const StatusPatch = z.object({
  status: z.enum(STATUSES).optional(),
  ownerNote: z.string().transform((v) => v.trim()).pipe(z.string().max(2000)).optional(),
  templateId: z
    .string()
    .transform((v) => v.trim())
    .pipe(z.union([z.literal(""), z.string().min(8).max(64)]))
    .optional(),
  templateTitle: z.string().transform((v) => v.trim()).pipe(z.string().max(120)).optional(),
  templateKind: z.string().max(40).optional(),
  templateNotes: z.string().transform((v) => v.trim()).pipe(z.string().max(2000)).optional(),
  templateSourceKey: z.string().transform((v) => v.trim()).pipe(z.string().max(64)).optional(),
});

const AddTemplateInput = z.object({
  templateId: z.string().trim().min(8).max(64),
  title: trimmed(3, 120),
  kind: z.string().max(40).default("custom"),
  notes: z.string().transform((v) => v.trim()).pipe(z.string().max(2000)).optional().default(""),
  sourceKey: z.string().transform((v) => v.trim()).pipe(z.string().max(64)).optional().default(""),
  requestId: z.string().trim().max(80).optional(),
});

const RULE_KINDS: RuleKind[] = [
  "binance_spot_pnl", "binance_account", "binance_volume", "binance_kyc",
  "okx_volume", "okx_kyc", "okx_account", "x_followers_age", "x_account", "x_follow", "custom",
];

function asKind(v: string | undefined): RuleKind {
  return RULE_KINDS.includes(v as RuleKind) ? (v as RuleKind) : "custom";
}

export function clientKey(req: Request): string {
  // Only trust proxy headers when Express is configured to (TRUST_PROXY); otherwise a client can
  // spoof X-Forwarded-For to get a fresh rate-limit key on every request.
  if (req.app?.get("trust proxy")) return req.ip || req.socket.remoteAddress || "unknown";
  return req.socket.remoteAddress || req.ip || "unknown";
}

export function hashKey(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

const VISITOR_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function voterKey(req: Request, wallet?: string, visitor?: string): string {
  if (wallet && isAddress(wallet)) return `wallet:${wallet.toLowerCase()}`;
  if (visitor && VISITOR_RE.test(visitor)) return `browser:${hashKey(visitor)}`;
  return `ip:${hashKey(clientKey(req))}`;
}

function isEmptySample(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === "string" && !v.trim());
}

export interface TemplateRequestMount {
  db: Db;
  config: Config;
  now: () => number;
  admin: (req: Request, res: Response, next: () => void) => void;
  requestLimit?: Partial<RateLimitOptions>;
  limiter?: RateLimiter;
  upvoteLimit?: Partial<RateLimitOptions>;
  upvoteLimiter?: RateLimiter;
}

async function registerApprovedTemplate(
  db: Db,
  updated: TemplateRequestRow,
  opts: { title?: string; kind?: string; notes?: string; sourceKey?: string },
  now: number,
) {
  if (!updated || !updated.templateId) return;
  const community = updated.kind === "submission";
  const sourceKey =
    opts.sourceKey ||
    (updated.fields[0] ? keyFromPath(updated.fields[0].path) : null);
  await upsertCustomTemplate(
    db,
    {
      templateId: updated.templateId,
      kind: asKind(opts.kind),
      title: (opts.title || updated.title).slice(0, 120),
      notes: opts.notes || updated.description || updated.exampleCondition,
      sourceKey: sourceKey || null,
      suggestedConditions: updated.fields.length ? suggestedConditionsOf(updated.fields as DeclaredField[]) : null,
      requestId: updated.id,
      community,
      credit: community ? submitterCredit(updated) : "",
      fingerprint: updated.fingerprint || "",
    },
    now,
  );
}

export function mountTemplateRequests(app: Express, deps: TemplateRequestMount) {
  const { db, now, admin } = deps;
  const limiter =
    deps.limiter ??
    createRateLimiter({
      max: deps.requestLimit?.max ?? DEFAULT_REQUEST_LIMIT.max,
      windowMs: deps.requestLimit?.windowMs ?? DEFAULT_REQUEST_LIMIT.windowMs,
      minIntervalMs: deps.requestLimit?.minIntervalMs ?? DEFAULT_REQUEST_LIMIT.minIntervalMs,
    });
  const upvoteLimiter =
    deps.upvoteLimiter ??
    createRateLimiter({
      max: deps.upvoteLimit?.max ?? DEFAULT_UPVOTE_LIMIT.max,
      windowMs: deps.upvoteLimit?.windowMs ?? DEFAULT_UPVOTE_LIMIT.windowMs,
      minIntervalMs: deps.upvoteLimit?.minIntervalMs ?? DEFAULT_UPVOTE_LIMIT.minIntervalMs,
    });

  app.get("/api/templates", async (_req, res) => {
    res.json(listAllTemplates(await listCustomTemplates(db)));
  });

  app.get("/api/template-requests", async (_req, res) => {
    const requests = (await listPublicTemplateRequests(db)).map((r) => publicTemplateRequest(r, false));
    res.json({ requests });
  });

  app.get("/api/template-requests/:id", async (req, res) => {
    const r = await getTemplateRequest(db, String(req.params.id));
    if (!r) return void res.status(404).json({ error: "not found", message: "This request was not found." });
    res.json(publicTemplateRequest(r, true));
  });

  app.post("/api/template-requests", async (req, res) => {
    const kind = (req.body as { kind?: string } | undefined)?.kind === "submission" ? "submission" : "request";
    const p = kind === "submission" ? SubmitInput.safeParse(req.body ?? {}) : RequestInput.safeParse(req.body ?? {});
    if (!p.success) {
      return void res.status(400).json(publicParseError("invalid request", p.error));
    }
    const body = p.data;
    if (body.company) {
      return void res.status(201).json({ ok: true, id: randomUUID(), status: kind === "submission" ? "pending_review" : "new" });
    }
    const limited = limiter.check(hashKey(clientKey(req)), now());
    if (!limited.ok) {
      return void res.status(429).json({
        error: "too many requests",
        message: "Please wait a bit before sending another request.",
        retryAfterMs: limited.retryAfterMs,
      });
    }

    if (kind === "submission") {
      const sub = body as z.infer<typeof SubmitInput>;
      const fields: DeclaredField[] = sub.fields.map((f) => ({
        path: f.path,
        meaning: f.meaning,
        condition: f.condition,
        valueType: f.valueType,
      }));
      const { checks, sanitizedSample, sanitizedPublicFields, fingerprint } = runSubmitChecks({
        templateId: sub.templateId,
        sourceUrl: sub.sourceUrl,
        method: sub.httpMethod,
        fields,
        sampleAttestation: isEmptySample(sub.sampleAttestation) ? undefined : sub.sampleAttestation,
        publicFields: isEmptySample(sub.publicFields) ? undefined : sub.publicFields,
      });
      const row = await insertTemplateRequest(
        db,
        {
          id: randomUUID(),
          kind: "submission",
          status: "pending_review",
          title: sub.title,
          description: sub.description,
          sourceUrl: sub.sourceUrl,
          exampleCondition: fields[0]?.condition ?? "",
          projectName: sub.projectName ?? "",
          contactX: sub.contactX ?? "",
          contactTelegram: sub.contactTelegram ?? "",
          contactEmail: sub.contactEmail ?? "",
          wallet: sub.wallet ? sub.wallet : "",
          templateId: sub.templateId,
          httpMethod: sub.httpMethod,
          fields,
          testSteps: sub.testSteps,
          sampleAttestation: sanitizedSample,
          publicFields: sanitizedPublicFields,
          appId: sub.appId ?? "",
          attestedNoSecrets: true,
          autoChecks: checks,
          fingerprint,
        },
        now(),
      );
      return void res.status(201).json({ ok: true, id: row.id, status: row.status, request: publicTemplateRequest(row, true), checks, fingerprint });
    }

    const reqBody = body as z.infer<typeof RequestInput>;
    const row = await insertTemplateRequest(
      db,
      {
        id: randomUUID(),
        kind: "request",
        title: reqBody.title,
        description: reqBody.description,
        sourceUrl: reqBody.sourceUrl,
        exampleCondition: reqBody.exampleCondition,
        projectName: reqBody.projectName ?? "",
        contactX: reqBody.contactX ?? "",
        contactTelegram: reqBody.contactTelegram ?? "",
        contactEmail: reqBody.contactEmail ?? "",
        wallet: reqBody.wallet ? reqBody.wallet : "",
        templateId: "",
        httpMethod: "",
        fields: [],
        testSteps: "",
        sampleAttestation: "",
        publicFields: "",
        appId: "",
        attestedNoSecrets: false,
        autoChecks: null,
        fingerprint: "",
      },
      now(),
    );
    res.status(201).json({ ok: true, id: row.id, status: row.status, request: publicTemplateRequest(row, true) });
  });

  app.post("/api/template-requests/:id/upvote", async (req, res) => {
    const rawWallet = typeof req.body?.wallet === "string" ? req.body.wallet.trim() : "";
    const rawVisitor = typeof req.body?.visitor === "string" ? req.body.visitor.trim() : "";
    if (rawWallet && !isAddress(rawWallet)) return void res.status(400).json({ error: "invalid address", message: "That wallet address isn’t valid." });
    const limited = upvoteLimiter.check(hashKey(`upvote:${clientKey(req)}`), now());
    if (!limited.ok) {
      return void res.status(429).json({
        error: "too many votes",
        message: "Please wait a bit before voting again.",
        retryAfterMs: limited.retryAfterMs,
      });
    }
    const result = await upvoteTemplateRequest(db, String(req.params.id), voterKey(req, rawWallet || undefined, rawVisitor || undefined), now());
    if (result === "missing") return void res.status(404).json({ error: "not found", message: "This request was not found." });
    if (result === "duplicate") return void res.status(409).json({ error: "already voted", message: "You’ve already voted for this request." });
    res.json({ ok: true, upvotes: result.upvotes });
  });

  app.get("/api/admin/template-requests", admin, async (req, res) => {
    const status = typeof req.query.status === "string" && STATUSES.includes(req.query.status as TemplateRequestStatus)
      ? (req.query.status as TemplateRequestStatus)
      : undefined;
    const kind = typeof req.query.kind === "string" && KINDS_REQ.includes(req.query.kind as TemplateRequestKind)
      ? (req.query.kind as TemplateRequestKind)
      : undefined;
    const requests = await listTemplateRequests(db, { status, kind });
    res.json({
      requests,
      newCount: await countTemplateRequestsByStatus(db, "new"),
      pendingCount: await countTemplateRequestsByStatus(db, "pending_review"),
    });
  });

  app.get("/api/admin/template-requests/:id", admin, async (req, res) => {
    const r = await getTemplateRequest(db, String(req.params.id));
    if (!r) return void res.status(404).json({ error: "not found", message: "This request was not found." });
    res.json({
      request: r,
      newCount: await countTemplateRequestsByStatus(db, "new"),
      pendingCount: await countTemplateRequestsByStatus(db, "pending_review"),
    });
  });

  app.patch("/api/admin/template-requests/:id", admin, async (req, res) => {
    const cur = await getTemplateRequest(db, String(req.params.id));
    if (!cur) return void res.status(404).json({ error: "not found", message: "This request was not found." });
    const p = StatusPatch.safeParse(req.body ?? {});
    if (!p.success) return void res.status(400).json(publicParseError("invalid update", p.error));
    const nextStatus = p.data.status ?? cur.status;
    const templateId = (p.data.templateId !== undefined ? p.data.templateId : cur.templateId) || "";
    const ownerNote = p.data.ownerNote !== undefined ? p.data.ownerNote : cur.ownerNote;
    if (nextStatus === "done" && !templateId) {
      return void res.status(400).json({ error: "template id required", message: "When a request is done, add the Primus template ID so organizers can use it." });
    }
    if (nextStatus === "changes_requested" && !ownerNote) {
      return void res.status(400).json({ error: "note required", message: "Add a note so the submitter knows what to change." });
    }
    const updated = (await updateTemplateRequest(db, cur.id, { status: p.data.status, ownerNote: p.data.ownerNote, templateId: p.data.templateId }, now()))!;
    if (updated.status === "done" && updated.templateId) {
      await registerApprovedTemplate(db, updated, {
        title: p.data.templateTitle,
        kind: p.data.templateKind,
        notes: p.data.templateNotes,
        sourceKey: p.data.templateSourceKey,
      }, now());
    } else if (cur.status === "done" && updated.status !== "done") {
      await deleteCustomTemplatesByRequest(db, updated.id);
    }
    res.json({ request: updated });
  });

  app.delete("/api/admin/template-requests/:id", admin, async (req, res) => {
    const id = String(req.params.id);
    if (!await deleteTemplateRequest(db, id)) return void res.status(404).json({ error: "not found", message: "This request was not found." });
    res.json({ ok: true, id });
  });

  app.post("/api/admin/template-requests/:id/test-campaign", admin, async (req, res) => {
    const cur = await getTemplateRequest(db, String(req.params.id));
    if (!cur) return void res.status(404).json({ error: "not found", message: "This request was not found." });
    if (cur.kind !== "submission" || !cur.templateId) {
      return void res.status(400).json({ error: "not a submission", message: "A test campaign can only be opened for a submitted template with an ID." });
    }
    if (cur.testCampaignId) {
      const existing = await getCampaign(db, cur.testCampaignId);
      if (existing) {
        return void res.json({
          ok: true,
          reused: true,
          campaignId: existing.id,
          claimPath: `/c/${existing.id}`,
          debugPath: `/debug?campaignId=${encodeURIComponent(existing.id)}&templateId=${encodeURIComponent(cur.templateId)}&requestId=${encodeURIComponent(cur.id)}`,
        });
      }
    }
    const id = randomUUID();
    const fields = cur.fields;
    const sourceKey = fields[0] ? keyFromPath(fields[0].path) : null;
    const conditions = fields.length ? suggestedConditionsOf(fields as DeclaredField[]) : null;
    const t = Math.floor(now() / 1000);
    await insertCampaign(
      db,
      {
        id,
        name: `Test: ${cur.title}`.slice(0, 120),
        description: [
          "Hidden test campaign for reviewing a submitted template. It does not appear on Explore.",
          cur.testSteps ? `Test steps:\n${cur.testSteps}` : "",
        ].filter(Boolean).join("\n\n"),
        logoUrl: "",
        websiteUrl: "",
        maxAgeSeconds: 3600,
        startTime: t,
        endTime: t + 14 * 24 * 3600,
        isTest: true,
        rules: [{
          campaignId: id,
          idx: 0,
          kind: "custom",
          label: cur.title,
          templateId: cur.templateId,
          attConditions: conditions,
          additionParams: null,
          fingerprint: cur.fingerprint || null,
          conditionsHash: null,
          passKey: null,
          passValue: null,
          sourceKey,
        }],
      },
      now(),
    );
    await updateTemplateRequest(db, cur.id, { testCampaignId: id }, now());
    res.status(201).json({
      ok: true,
      reused: false,
      campaignId: id,
      claimPath: `/c/${id}`,
      debugPath: `/debug?campaignId=${encodeURIComponent(id)}&templateId=${encodeURIComponent(cur.templateId)}&requestId=${encodeURIComponent(cur.id)}`,
    });
  });

  app.post("/api/admin/templates", admin, async (req, res) => {
    const p = AddTemplateInput.safeParse(req.body ?? {});
    if (!p.success) return void res.status(400).json(publicParseError("invalid template", p.error));
    await upsertCustomTemplate(
      db,
      {
        templateId: p.data.templateId,
        kind: asKind(p.data.kind),
        title: p.data.title,
        notes: p.data.notes,
        sourceKey: p.data.sourceKey || null,
        suggestedConditions: null,
        requestId: p.data.requestId || null,
        community: false,
        credit: "",
        fingerprint: "",
      },
      now(),
    );
    if (p.data.requestId && await getTemplateRequest(db, p.data.requestId)) {
      await updateTemplateRequest(db, p.data.requestId, { status: "done", templateId: p.data.templateId }, now());
    }
    res.status(201).json({ ok: true, templateId: p.data.templateId, templates: listAllTemplates(await listCustomTemplates(db)) });
  });
}
