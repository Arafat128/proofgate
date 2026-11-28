import { createHash, randomUUID } from "node:crypto";
import type { Express, Request, Response } from "express";
import { isAddress } from "viem";
import { z } from "zod";
import type { Config } from "./config.js";
import {
  countTemplateRequestsByStatus,
  deleteTemplateRequest,
  getTemplateRequest,
  insertTemplateRequest,
  listCustomTemplates,
  listPublicTemplateRequests,
  listTemplateRequests,
  publicTemplateRequest,
  updateTemplateRequest,
  upvoteTemplateRequest,
  upsertCustomTemplate,
  type Db,
  type TemplateRequestStatus,
} from "./db.js";
import { createRateLimiter, DEFAULT_REQUEST_LIMIT, type RateLimiter, type RateLimitOptions } from "./ratelimit.js";
import { listAllTemplates } from "./templates.js";
import type { RuleKind } from "./types.js";

const STATUSES = ["new", "in_progress", "done", "declined"] as const;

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

const RequestInput = z
  .object({
    title: trimmed(3, 120),
    description: trimmed(10, 2000),
    sourceUrl: httpUrl,
    exampleCondition: trimmed(3, 400),
    projectName: z.string().transform((v) => v.trim()).pipe(z.string().max(120)).optional().default(""),
    contactX: handle.optional().default(""),
    contactTelegram: handle.optional().default(""),
    contactEmail: email.optional().default(""),
    wallet: z
      .string()
      .transform((v) => v.trim())
      .pipe(z.union([z.literal(""), z.string().refine(isAddress, "invalid address")]))
      .optional()
      .default(""),
    /** Honeypot. Must stay empty. */
    company: z.string().optional().default(""),
  })
  .refine((v) => !!(v.contactX || v.contactTelegram || v.contactEmail), {
    message: "Add at least one way to reach you: an X handle, Telegram, or email.",
    path: ["contactEmail"],
  });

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

const KINDS: RuleKind[] = [
  "binance_spot_pnl", "binance_account", "binance_volume", "binance_kyc",
  "okx_volume", "okx_kyc", "okx_account", "x_followers_age", "x_account", "custom",
];

function asKind(v: string | undefined): RuleKind {
  return KINDS.includes(v as RuleKind) ? (v as RuleKind) : "custom";
}

export function clientKey(req: Request): string {
  const xf = (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim();
  return xf || req.socket.remoteAddress || req.ip || "unknown";
}

export function hashKey(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

function voterKey(req: Request, wallet?: string): string {
  if (wallet && isAddress(wallet)) return `wallet:${wallet.toLowerCase()}`;
  return `ip:${hashKey(clientKey(req))}`;
}

export interface TemplateRequestMount {
  db: Db;
  config: Config;
  now: () => number;
  admin: (req: Request, res: Response, next: () => void) => void;
  requestLimit?: Partial<RateLimitOptions>;
  limiter?: RateLimiter;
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

  app.get("/api/templates", (_req, res) => {
    res.json(listAllTemplates(listCustomTemplates(db)));
  });

  app.get("/api/template-requests", (_req, res) => {
    const requests = listPublicTemplateRequests(db).map((r) => publicTemplateRequest(r, false));
    res.json({ requests });
  });

  app.get("/api/template-requests/:id", (req, res) => {
    const r = getTemplateRequest(db, String(req.params.id));
    if (!r) return void res.status(404).json({ error: "not found", message: "This request was not found." });
    res.json(publicTemplateRequest(r, true));
  });

  app.post("/api/template-requests", (req, res) => {
    const p = RequestInput.safeParse(req.body ?? {});
    if (!p.success) {
      return void res.status(400).json({ error: "invalid request", message: p.error.issues[0]?.message ?? "Please check the form.", issues: p.error.issues });
    }
    const body = p.data;
    if (body.company) {
      return void res.status(201).json({ ok: true, id: randomUUID(), status: "new" });
    }
    const limited = limiter.check(hashKey(clientKey(req)), now());
    if (!limited.ok) {
      return void res.status(429).json({
        error: "too many requests",
        message: "Please wait a bit before sending another request.",
        retryAfterMs: limited.retryAfterMs,
      });
    }
    const row = insertTemplateRequest(
      db,
      {
        id: randomUUID(),
        title: body.title,
        description: body.description,
        sourceUrl: body.sourceUrl,
        exampleCondition: body.exampleCondition,
        projectName: body.projectName ?? "",
        contactX: body.contactX ?? "",
        contactTelegram: body.contactTelegram ?? "",
        contactEmail: body.contactEmail ?? "",
        wallet: body.wallet ? body.wallet : "",
      },
      now(),
    );
    res.status(201).json({ ok: true, id: row.id, status: row.status, request: publicTemplateRequest(row, true) });
  });

  app.post("/api/template-requests/:id/upvote", (req, res) => {
    const rawWallet = typeof req.body?.wallet === "string" ? req.body.wallet.trim() : "";
    if (rawWallet && !isAddress(rawWallet)) return void res.status(400).json({ error: "invalid address" });
    const result = upvoteTemplateRequest(db, String(req.params.id), voterKey(req, rawWallet || undefined), now());
    if (result === "missing") return void res.status(404).json({ error: "not found", message: "This request was not found." });
    if (result === "duplicate") return void res.status(409).json({ error: "already voted", message: "You’ve already voted for this request." });
    res.json({ ok: true, upvotes: result.upvotes });
  });

  app.get("/api/admin/template-requests", admin, (req, res) => {
    const status = typeof req.query.status === "string" && STATUSES.includes(req.query.status as TemplateRequestStatus)
      ? (req.query.status as TemplateRequestStatus)
      : undefined;
    const requests = listTemplateRequests(db, status);
    res.json({ requests, newCount: countTemplateRequestsByStatus(db, "new") });
  });

  app.get("/api/admin/template-requests/:id", admin, (req, res) => {
    const r = getTemplateRequest(db, String(req.params.id));
    if (!r) return void res.status(404).json({ error: "not found", message: "This request was not found." });
    res.json({ request: r, newCount: countTemplateRequestsByStatus(db, "new") });
  });

  app.patch("/api/admin/template-requests/:id", admin, (req, res) => {
    const cur = getTemplateRequest(db, String(req.params.id));
    if (!cur) return void res.status(404).json({ error: "not found", message: "This request was not found." });
    const p = StatusPatch.safeParse(req.body ?? {});
    if (!p.success) return void res.status(400).json({ error: "invalid update", message: p.error.issues[0]?.message ?? "invalid update" });
    const nextStatus = p.data.status ?? cur.status;
    const templateId = (p.data.templateId !== undefined ? p.data.templateId : cur.templateId) || "";
    if (nextStatus === "done" && !templateId) {
      return void res.status(400).json({ error: "template id required", message: "When a request is done, add the Primus template ID so organizers can use it." });
    }
    const updated = updateTemplateRequest(db, cur.id, { status: p.data.status, ownerNote: p.data.ownerNote, templateId: p.data.templateId }, now())!;
    if (updated.status === "done" && updated.templateId) {
      upsertCustomTemplate(
        db,
        {
          templateId: updated.templateId,
          kind: asKind(p.data.templateKind),
          title: (p.data.templateTitle || updated.title).slice(0, 120),
          notes: p.data.templateNotes || updated.exampleCondition,
          sourceKey: p.data.templateSourceKey || null,
          suggestedConditions: null,
          requestId: updated.id,
        },
        now(),
      );
    }
    res.json({ request: updated });
  });

  app.delete("/api/admin/template-requests/:id", admin, (req, res) => {
    const id = String(req.params.id);
    if (!deleteTemplateRequest(db, id)) return void res.status(404).json({ error: "not found", message: "This request was not found." });
    res.json({ ok: true, id });
  });

  app.post("/api/admin/templates", admin, (req, res) => {
    const p = AddTemplateInput.safeParse(req.body ?? {});
    if (!p.success) return void res.status(400).json({ error: "invalid template", message: p.error.issues[0]?.message ?? "invalid template" });
    upsertCustomTemplate(
      db,
      {
        templateId: p.data.templateId,
        kind: asKind(p.data.kind),
        title: p.data.title,
        notes: p.data.notes,
        sourceKey: p.data.sourceKey || null,
        suggestedConditions: null,
        requestId: p.data.requestId || null,
      },
      now(),
    );
    if (p.data.requestId && getTemplateRequest(db, p.data.requestId)) {
      updateTemplateRequest(db, p.data.requestId, { status: "done", templateId: p.data.templateId }, now());
    }
    res.status(201).json({ ok: true, templateId: p.data.templateId, templates: listAllTemplates(listCustomTemplates(db)) });
  });
}
