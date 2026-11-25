import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { getAddress, isAddress } from "viem";
import { z } from "zod";
import type { ChainReader } from "./chain.js";
import { buildMerkle, toCsv } from "./exporter.js";
import { publicConfig, type Config } from "./config.js";
import {
  findSourceOwner, getCampaign, insertCampaign, listCampaigns, saveSubmission, verifiedSubmissions, walletSubmissions,
  type Db,
} from "./db.js";
import type { PrimusService } from "./primus.js";
import { TEMPLATE_CATALOG } from "./templates.js";
import type { PrimusAttestation } from "./types.js";
import { checkAttestation } from "./verify.js";

export interface AppDeps {
  db: Db;
  primus: PrimusService;
  config: Config;
  now?: () => number; // ms
  /** optional: reads the on-chain allowlist; when absent exports use the off-chain verified set */
  chain?: ChainReader | null;
}

const Condition = z.object({ field: z.string().min(1), op: z.string().min(1), value: z.string().optional(), type: z.string().optional() }).passthrough();

export const RuleInput = z.object({
  kind: z.enum(["binance_spot_pnl", "binance_account", "binance_volume", "binance_kyc", "okx_account", "x_account", "custom"]),
  label: z.string().min(1).max(120),
  templateId: z.string().min(8).max(64),
  /** array of arrays: one inner array per request in the template */
  attConditions: z.array(z.array(Condition)).nullable().optional(),
  additionParams: z.string().max(4000).nullable().optional(),
  // calibration values (usually filled later from a real attestation via /calibrate)
  fingerprint: z.string().regex(/^0x[0-9a-fA-F]{64}$/).nullable().optional(),
  conditionsHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).nullable().optional(),
  passKey: z.string().max(64).nullable().optional(),
  passValue: z.string().max(64).nullable().optional(),
  sourceKey: z.string().max(64).nullable().optional(),
});

export const CampaignInput = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2000).default(""),
  maxAgeSeconds: z.number().int().min(60).max(30 * 24 * 3600).default(3600),
  startTime: z.number().int().min(0).default(0),
  endTime: z.number().int().min(0).default(0),
  rules: z.array(RuleInput).min(1).max(16),
});

export const AddressInput = z.object({ address: z.string().refine(isAddress, "invalid address") });

export function createApp(deps: AppDeps) {
  const { db, primus, config } = deps;
  const now = deps.now ?? (() => Date.now());
  const app = express();
  app.use(cors({ origin: config.CORS_ORIGIN.split(",") }));
  app.use(express.json({ limit: "512kb" }));

  const admin = (req: Request, res: Response, next: NextFunction) => {
    if (req.header("authorization") !== `Bearer ${config.adminToken}`) return void res.status(401).json({ error: "admin token required" });
    next();
  };

  app.get("/api/health", (_req, res) => res.json({ ok: true, mode: config.PROOFGATE_MODE }));
  app.get("/api/config", (_req, res) => res.json(publicConfig(config)));
  app.get("/api/templates", (_req, res) => res.json(TEMPLATE_CATALOG));

  // ── campaigns ──────────────────────────────────────────────
  app.post("/api/campaigns", admin, (req, res) => {
    const p = CampaignInput.safeParse(req.body);
    if (!p.success) return void res.status(400).json({ error: "invalid campaign", issues: p.error.issues });
    const c = p.data;
    if (c.endTime && c.endTime <= c.startTime) return void res.status(400).json({ error: "endTime must be after startTime" });
    const id = randomUUID();
    insertCampaign(
      db,
      {
        id, name: c.name, description: c.description, maxAgeSeconds: c.maxAgeSeconds, startTime: c.startTime, endTime: c.endTime,
        rules: c.rules.map((r, idx) => ({
          campaignId: id, idx, kind: r.kind, label: r.label, templateId: r.templateId,
          attConditions: r.attConditions ?? null, additionParams: r.additionParams ?? null,
          fingerprint: r.fingerprint ?? null, conditionsHash: r.conditionsHash ?? null,
          passKey: r.passKey ?? null, passValue: r.passValue ?? null, sourceKey: r.sourceKey ?? null,
        })),
      },
      now(),
    );
    res.status(201).json(getCampaign(db, id));
  });

  app.get("/api/campaigns", (_req, res) => res.json(listCampaigns(db)));
  app.get("/api/campaigns/:id", (req, res) => {
    const c = getCampaign(db, String(req.params.id));
    if (!c) return void res.status(404).json({ error: "not found" });
    res.json(c);
  });

  // ── step 1: request signing (appSecret never leaves the server) ──
  app.post("/api/campaigns/:id/rules/:idx/request", async (req, res) => {
    const c = getCampaign(db, String(req.params.id));
    const rule = c?.rules[Number(req.params.idx)];
    if (!c || !rule) return void res.status(404).json({ error: "campaign or rule not found" });
    const p = AddressInput.safeParse(req.body);
    if (!p.success) return void res.status(400).json({ error: "valid wallet address required" });
    if (!isActive(c, now())) return void res.status(409).json({ error: "campaign not active" });
    // The server — not the browser — decides template, conditions and addition params.
    const signedRequest = await primus.signRequest({
      templateId: rule.templateId,
      address: getAddress(p.data.address),
      attConditions: rule.attConditions,
      additionParams: rule.additionParams,
    });
    res.json({ signedRequest, appId: publicConfig(config).appId, templateId: rule.templateId });
  });

  // ── step 1: submit + verify an attestation off-chain (pre-flight for the on-chain claim) ──
  app.post("/api/campaigns/:id/rules/:idx/submit", (req, res) => {
    const c = getCampaign(db, String(req.params.id));
    const rule = c?.rules[Number(req.params.idx)];
    if (!c || !rule) return void res.status(404).json({ error: "campaign or rule not found" });
    const body = z.object({ address: z.string().refine(isAddress), attestation: z.unknown() }).safeParse(req.body);
    if (!body.success) return void res.status(400).json({ error: "address and attestation required" });
    const wallet = getAddress(body.data.address);
    const att = body.data.attestation as PrimusAttestation;

    const result = checkAttestation({ primus, campaign: c, rule, wallet, att, nowSeconds: Math.floor(now() / 1000) });

    // anti-Sybil (server side mirror of the contract rule)
    let sybilOk = true;
    if (result.ok && result.sourceId) {
      const owner = findSourceOwner(db, c.id, rule.idx, result.sourceId);
      if (owner && owner !== wallet.toLowerCase()) {
        sybilOk = false;
        result.checks.push({ name: "source account not used by another wallet", ok: false, detail: `already bound to ${owner}` });
      } else {
        result.checks.push({ name: "source account not used by another wallet", ok: true });
      }
    }
    const ok = result.ok && sybilOk;
    saveSubmission(db, {
      campaignId: c.id, ruleIdx: rule.idx, wallet: wallet.toLowerCase(), sourceId: ok ? result.sourceId : null,
      status: ok ? "verified" : "rejected",
      reason: ok ? null : result.checks.filter((x) => !x.ok).map((x) => x.name).join("; "),
      attestation: JSON.stringify(att), createdAt: now(),
    });
    res.status(ok ? 200 : 422).json({
      ok,
      checks: result.checks,
      calibrated: !!rule.fingerprint,
      // claim(campaignId, ruleIndex, attestation) is called by the wallet itself (recipient must equal msg.sender)
      claim: ok && c.chainCampaignId !== null
        ? { contract: config.PROOFGATE_CONTRACT_ADDRESS ?? null, campaignId: c.chainCampaignId, ruleIndex: rule.idx }
        : null,
    });
  });

  app.get("/api/campaigns/:id/status", (req, res) => {
    const c = getCampaign(db, String(req.params.id));
    if (!c) return void res.status(404).json({ error: "not found" });
    const p = AddressInput.safeParse(req.query);
    if (!p.success) return void res.status(400).json({ error: "address query param required" });
    const subs = walletSubmissions(db, c.id, p.data.address);
    const rules = c.rules.map((r) => {
      const s = subs.find((x) => x.ruleIdx === r.idx);
      return { idx: r.idx, label: r.label, status: s?.status ?? "none", reason: s?.reason ?? null };
    });
    res.json({ rules, eligibleOffchain: rules.every((r) => r.status === "verified") });
  });


  // ── step 3: allowlist export (admin) ───────────────────────
  async function eligibleSet(c: NonNullable<ReturnType<typeof getCampaign>>) {
    if (deps.chain && c.chainCampaignId !== null) {
      const addrs = await deps.chain.eligible(c.chainCampaignId);
      return { source: "onchain" as const, rows: addrs.map((a) => ({ address: getAddress(a), rulesProven: c.rules.length, totalRules: c.rules.length })) };
    }
    const byWallet = new Map<string, Set<number>>();
    for (const s of verifiedSubmissions(db, c.id)) {
      if (!byWallet.has(s.wallet)) byWallet.set(s.wallet, new Set());
      byWallet.get(s.wallet)!.add(s.ruleIdx);
    }
    const rows = [...byWallet.entries()]
      .filter(([, set]) => set.size === c.rules.length)
      .map(([w, set]) => ({ address: getAddress(w), rulesProven: set.size, totalRules: c.rules.length }));
    rows.sort((a, b) => a.address.localeCompare(b.address));
    return { source: "offchain" as const, rows };
  }

  app.get("/api/campaigns/:id/export.csv", admin, async (req, res, next) => {
    try {
      const c = getCampaign(db, String(req.params.id));
      if (!c) return void res.status(404).json({ error: "not found" });
      const { source, rows } = await eligibleSet(c);
      res.setHeader("content-type", "text/csv; charset=utf-8");
      res.setHeader("x-proofgate-source", source);
      res.setHeader("content-disposition", `attachment; filename="proofgate-${c.id}.csv"`);
      res.send(toCsv(rows));
    } catch (e) { next(e); }
  });

  app.get("/api/campaigns/:id/export.json", admin, async (req, res, next) => {
    try {
      const c = getCampaign(db, String(req.params.id));
      if (!c) return void res.status(404).json({ error: "not found" });
      const { source, rows } = await eligibleSet(c);
      const m = buildMerkle(rows.map((r) => r.address));
      res.json({
        campaign: c.id, source, count: m.count,
        merkle: { root: m.root, leafEncoding: ["address"], lib: "@openzeppelin/merkle-tree StandardMerkleTree" },
        leaves: m.leaves,
      });
    } catch (e) { next(e); }
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    // never echo internals (could include SDK config); log the message only
    console.error("[proofgate] error:", err instanceof Error ? err.message : "unknown");
    res.status(500).json({ error: "internal error" });
  });
  return app;
}

export function isActive(c: { startTime: number; endTime: number }, nowMs: number): boolean {
  const s = Math.floor(nowMs / 1000);
  return s >= c.startTime && (c.endTime === 0 || s <= c.endTime);
}
