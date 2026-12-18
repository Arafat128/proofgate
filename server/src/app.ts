import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { getAddress, isAddress } from "viem";
import { z } from "zod";
import type { ChainReader, ChainWriter } from "./chain.js";
import { buildMerkle, toCsv } from "./exporter.js";
import { publicConfig, type Config } from "./config.js";
import { attachAuth, canManageCampaign, mountAuth, requireCampaignOwner, requireOrganizer, requireSuperAdmin, type AuthedRequest } from "./auth.js";
import { backfillSourceIds, pinFingerprintFromAttestation } from "./apply-calibration.js";
import {
  deleteCampaign, findSourceOwner, getCampaign, insertCampaign, listCampaigns, listCampaignsByOwner, listCustomTemplates, listParticipants, saveSubmission, setCampaignProfile, setChainCampaignId, setMaxAgeSeconds, setSchedule, snapshotDatabase, updateRuleCalibration, verifiedSubmissions, walletCampaignIds, walletSubmissions,
  type CampaignRow,
  type Db,
} from "./db.js";
import { withKnownCalibration } from "./known-calibrations.js";
import type { PrimusService } from "./primus.js";
import { mountTemplateRequests } from "./template-requests.js";
import { mountResults, noteProofStart, recordServerSybil } from "./results-api.js";
import { createRateLimiter, type RateLimitOptions } from "./ratelimit.js";
import { attestationSize, MAX_ATTESTATION_BYTES, parseCorsOrigins, requestIp, securityHeaders } from "./security.js";
import { publicParseError } from "./http-errors.js";
import type { PrimusAttestation } from "./types.js";
import { conditionsHashOf, fingerprintOf, valueHash } from "./fingerprint.js";
import { isActiveWindow, windowError } from "./schedule.js";
import { attestationSeconds, checkAttestation, parseData } from "./verify.js";
import {
  checkFollowRuleSet,
  followAdditionParams,
  followAttConditions,
  followRuleLabel,
  isValidHandle,
  normalizeHandle,
  hasXAccountAnchor,
  pickXFollowTemplateId,
  X_FOLLOW_CONDITIONS_HASH,
  X_FOLLOW_TEMPLATE_ID,
} from "./x-follow.js";
import { X_ACCOUNT_TEMPLATE_ID } from "./known-calibrations.js";
import { lookupXProfile } from "./x-follow-lookup.js";

export interface AppDeps {
  db: Db;
  primus: PrimusService;
  config: Config;
  now?: () => number; // ms
  /** optional: reads the on-chain allowlist; when absent exports use the off-chain verified set */
  chain?: ChainReader | null;
  /** optional: creator wallet for closeCampaign / setCampaignWindow */
  chainWriter?: ChainWriter | null;
  /** Looser limits in tests. */
  requestLimit?: Partial<RateLimitOptions>;
  upvoteLimit?: Partial<RateLimitOptions>;
}

/** ProofGate.MAX_RULES on the contract. */
const MAX_CAMPAIGN_RULES = 16;

const Condition = z.object({ field: z.string().min(1), op: z.string().min(1), value: z.string().optional(), type: z.string().optional() }).passthrough();

export const RuleInput = z.object({
  kind: z.enum(["binance_spot_pnl", "binance_account", "binance_volume", "binance_kyc", "okx_volume", "okx_kyc", "okx_account", "x_account", "x_followers_age", "x_follow", "custom"]),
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
  /** Target X handle for kind=x_follow (with or without @). */
  targetHandle: z.string().max(80).optional(),
});

const httpUrl = z
  .string()
  .max(500)
  .transform((v) => v.trim())
  .refine((v) => v === "" || /^https?:\/\//i.test(v), "must be an http or https link")
  .refine((v) => v === "" || URL.canParse(v), "must be a valid URL");
const optionalHttpUrl = httpUrl.default("");

export const CampaignInput = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2000).default(""),
  logoUrl: optionalHttpUrl,
  websiteUrl: optionalHttpUrl,
  showPublicHandle: z.boolean().optional(),
  maxAgeSeconds: z.number().int().min(60).max(30 * 24 * 3600).default(7 * 24 * 3600),
  startTime: z.number().int().min(0).default(0),
  endTime: z.number().int().min(0).default(0),
  rules: z.array(RuleInput).min(1).max(16),
});

export const AddressInput = z.object({ address: z.string().refine(isAddress, "invalid address") });

export function createApp(deps: AppDeps) {
  const { db, primus, config } = deps;
  const now = deps.now ?? (() => Date.now());
  const app = express();
  app.disable("x-powered-by");
  if (config.TRUST_PROXY) app.set("trust proxy", /^\d+$/.test(config.TRUST_PROXY) ? Number(config.TRUST_PROXY) : config.TRUST_PROXY);
  app.use(securityHeaders);
  app.use(cors({ origin: parseCorsOrigins(config.CORS_ORIGIN) }));
  app.use(express.json({ limit: "512kb" }));

  const proofLimiter = createRateLimiter({
    max: deps.requestLimit?.max ?? 40,
    windowMs: deps.requestLimit?.windowMs ?? 60 * 60 * 1000,
    minIntervalMs: deps.requestLimit?.minIntervalMs ?? 0,
  });
  const visitLimiter = createRateLimiter({
    max: deps.requestLimit?.max ?? 120,
    windowMs: deps.requestLimit?.windowMs ?? 10 * 60 * 1000,
    minIntervalMs: 0,
  });
  const limitByIp = (limiter: ReturnType<typeof createRateLimiter>) =>
    (req: Request, res: Response, next: NextFunction) => {
      const ip = requestIp(req);
      const r = limiter.check(ip, now());
      if (!r.ok) {
        res.setHeader("Retry-After", String(Math.max(1, Math.ceil(r.retryAfterMs / 1000))));
        return void res.status(429).json({ error: "too many requests" });
      }
      next();
    };

  app.use(attachAuth(db, config, now));
  const ownerOf = async (req: Request) => {
    const c = await getCampaign(db, String(req.params.id));
    if (!c) return { missing: true } as const;
    return { ownerWallet: c.ownerWallet };
  };
  const admin = requireOrganizer(db, config, now);
  const owner = requireCampaignOwner(db, config, now, ownerOf);
  const superAdmin = requireSuperAdmin(db, config, now);
  mountAuth(app, { db, config, now });

  app.get(["/health", "/api/health"], (_req, res) => res.json({ ok: true, mode: config.PROOFGATE_MODE }));
  app.get("/api/config", (_req, res) => res.json(publicConfig(config)));

  const lookupHits = new Map<string, number[]>();
  app.get("/api/x/lookup", async (req, res) => {
    const raw = String(req.query.handle ?? "");
    if (!isValidHandle(raw)) return void res.status(400).json({ error: "invalid handle", message: "Enter a valid X handle (1–15 letters, numbers, or underscores)." });
    const ip = requestIp(req);
    const nowMs = now();
    const recent = (lookupHits.get(ip) ?? []).filter((t0) => nowMs - t0 < 60_000);
    if (recent.length >= 30) return void res.status(429).json({ error: "too many requests" });
    recent.push(nowMs);
    lookupHits.set(ip, recent);
    const profile = await lookupXProfile(normalizeHandle(raw));
    res.json(profile);
  });
  mountTemplateRequests(app, { db, config, now, admin: superAdmin, requestLimit: deps.requestLimit, upvoteLimit: deps.upvoteLimit });
  mountResults(app, { db, config, now, admin: owner, chain: deps.chain, visitLimit: limitByIp(visitLimiter), claimLimit: limitByIp(proofLimiter) });

  // ── campaigns ──────────────────────────────────────────────
  app.post("/api/campaigns", admin, async (req, res) => {
    const p = CampaignInput.safeParse(req.body);
    if (!p.success) return void res.status(400).json(publicParseError("invalid campaign", p.error));
    const c = p.data;
    if (c.endTime && c.endTime <= c.startTime) return void res.status(400).json({ error: "endTime must be after startTime" });
    const customTemplates = await listCustomTemplates(db);
    const followTemplateId = pickXFollowTemplateId({
      envId: config.X_FOLLOW_TEMPLATE_ID,
      custom: customTemplates,
    });
    for (const r of c.rules) {
      if (r.kind !== "x_follow") continue;
      const handle = r.targetHandle || "";
      if (!isValidHandle(handle)) {
        return void res.status(400).json({
          error: "invalid X handle",
          message: "Enter a valid X handle (1–15 letters, numbers, or underscores).",
        });
      }
    }
    const followProblem = checkFollowRuleSet(c.rules);
    if (followProblem) return void res.status(400).json(followProblem);
    const id = randomUUID();
    const hydratedRules = (() => {
      const hydrated = c.rules.map((r) => {
        if (r.kind === "x_follow") {
          const handle = normalizeHandle(r.targetHandle!);
          return {
            campaignId: id, idx: 0, kind: r.kind, label: followRuleLabel(handle),
            templateId: pickXFollowTemplateId({ envId: config.X_FOLLOW_TEMPLATE_ID, custom: customTemplates, requested: r.templateId }) || followTemplateId || X_FOLLOW_TEMPLATE_ID,
            attConditions: followAttConditions(handle),
            additionParams: followAdditionParams(handle),
            fingerprint: r.fingerprint ?? null, conditionsHash: r.conditionsHash ?? X_FOLLOW_CONDITIONS_HASH,
            passKey: null, passValue: null, sourceKey: null,
          };
        }
        return withKnownCalibration({
          campaignId: id, idx: 0, kind: r.kind, label: r.label, templateId: r.templateId,
          attConditions: r.attConditions ?? null, additionParams: r.additionParams ?? null,
          fingerprint: r.fingerprint ?? null, conditionsHash: r.conditionsHash ?? null,
          passKey: r.passKey ?? null, passValue: r.passValue ?? null, sourceKey: r.sourceKey ?? null,
        });
      });
      // This template does not reveal the participant's X account, so a Follow campaign
      // always includes X Account Ownership as the anti-Sybil anchor (same wallet, both must pass).
      const withAnchor = hasXAccountAnchor(hydrated) || !hydrated.some((r) => r.kind === "x_follow")
        ? hydrated
        : [
            withKnownCalibration({
              campaignId: id, idx: 0, kind: "x_account", label: "Has an X account",
              templateId: X_ACCOUNT_TEMPLATE_ID,
              attConditions: null, additionParams: null,
              fingerprint: null, conditionsHash: null,
              passKey: null, passValue: null, sourceKey: null,
            }),
            ...hydrated,
          ];
      return withAnchor.map((r, idx) => ({ ...r, campaignId: id, idx }));
    })();
    if (hydratedRules.length > MAX_CAMPAIGN_RULES) {
      return void res.status(400).json({
        error: "too many requirements",
        message: `A campaign can have up to ${MAX_CAMPAIGN_RULES} requirements in total, including the X account check that follow requirements add automatically.`,
      });
    }
    await insertCampaign(
      db,
      {
        id, name: c.name, description: c.description, logoUrl: c.logoUrl, websiteUrl: c.websiteUrl, maxAgeSeconds: c.maxAgeSeconds, startTime: c.startTime, endTime: c.endTime, showPublicHandle: c.showPublicHandle,
        ownerWallet: (req as AuthedRequest).auth?.wallet ?? null,
        rules: hydratedRules,
      },
      now(),
    );
    res.status(201).json(await getCampaign(db, id));
  });

  app.get("/api/campaigns", async (_req, res) => res.json(await listCampaigns(db, { includeTest: false })));

  app.get("/api/projects/campaigns", admin, async (req: AuthedRequest, res) => {
    const auth = req.auth;
    if (!auth) return;
    if (auth.role === "superadmin") return void res.json(await listCampaigns(db, { includeTest: true }));
    if (!auth.wallet) return void res.json([]);
    res.json(await listCampaignsByOwner(db, auth.wallet, { includeTest: false }));
  });

  app.get("/api/wallets/:address/campaigns", async (req, res) => {
    const p = AddressInput.safeParse({ address: String(req.params.address) });
    if (!p.success) return void res.status(400).json({ error: "invalid address" });
    const wallet = getAddress(p.data.address);
    const fromSubs = await walletCampaignIds(db, wallet);
    const published = (await listCampaigns(db, { includeTest: false })).filter((c) => c.chainCampaignId !== null);
    const savedOnChain = new Set<string>();
    if (deps.chain) {
      await Promise.all(published.map(async (c) => {
        try {
          const elig = await deps.chain!.eligible(c.chainCampaignId!);
          if (elig.some((a) => a.toLowerCase() === wallet.toLowerCase())) savedOnChain.add(c.id);
        } catch { /* chain read is best-effort */ }
      }));
    }
    const ids = [...new Set([...fromSubs, ...savedOnChain])];
    const out = [];
    for (const id of ids) {
      const c = await getCampaign(db, id);
      if (!c) continue;
      const people = await listParticipants(db, c.id, c.rules.length);
      const mine = people.find((x) => x.wallet === wallet.toLowerCase());
      const onChain = savedOnChain.has(c.id);
      const status = onChain || mine?.status === "qualified" ? "qualified" as const : mine?.status ?? "in_progress";
      out.push({
        ...c,
        status,
        rulesProven: mine?.rulesProven ?? (onChain ? c.rules.length : 0),
        totalRules: c.rules.length,
        savedOnChain: onChain,
      });
    }
    res.json({ campaigns: out });
  });
  app.get("/api/campaigns/:id", async (req, res) => {
    const c = await getCampaign(db, String(req.params.id));
    if (!c) return void res.status(404).json({ error: "not found", code: "removed", message: "This campaign was removed." });
    res.json(c);
  });

  app.delete("/api/campaigns/:id", owner, async (req, res) => {
    const id = String(req.params.id);
    const c = await getCampaign(db, id);
    if (!c) return void res.status(404).json({ error: "not found", code: "removed", message: "This campaign was removed." });
    let closedOnChain: boolean | null = null;
    let closeError: string | undefined;
    if (c.chainCampaignId !== null) {
      if (deps.chainWriter) {
        try {
          await deps.chainWriter.closeCampaign(c.chainCampaignId);
          closedOnChain = true;
        } catch {
          closedOnChain = false;
          closeError = "Couldn’t close this campaign on the network. It’s still removed from this server.";
        }
      } else {
        closedOnChain = false;
        closeError = "This campaign is published on the network; close it there if you can. It’s removed from this server.";
      }
    }
    await snapshotDatabase(db, config.SQLITE_PATH, "before-delete");
    await deleteCampaign(db, id);
    res.json({ ok: true, id, closedOnChain, closeError });
  });

  // ── step 1: request signing (appSecret never leaves the server) ──
  app.post("/api/campaigns/:id/rules/:idx/request", limitByIp(proofLimiter), async (req, res) => {
    const c = await getCampaign(db, String(req.params.id));
    const rule = c?.rules[Number(req.params.idx)];
    if (!c || !rule) return void res.status(404).json({ error: "campaign or rule not found" });
    const p = AddressInput.safeParse(req.body);
    if (!p.success) return void res.status(400).json({ error: "valid wallet address required" });
    if (!isActive(c, now())) return void res.status(409).json(windowError(c, now()));
    // The server — not the browser — decides template, conditions and addition params.
    const signedRequest = await primus.signRequest({
      templateId: rule.templateId,
      address: getAddress(p.data.address),
      attConditions: rule.attConditions,
      additionParams: rule.additionParams,
    });
    await noteProofStart(db, c.id, rule.idx, getAddress(p.data.address), now());
    res.json({ signedRequest, appId: publicConfig(config).appId, templateId: rule.templateId });
  });

  // ── step 1: submit + verify an attestation off-chain (pre-flight for the on-chain claim) ──
  app.post("/api/campaigns/:id/rules/:idx/submit", limitByIp(proofLimiter), async (req, res) => {
    const c = await getCampaign(db, String(req.params.id));
    const rule = c?.rules[Number(req.params.idx)];
    if (!c || !rule) return void res.status(404).json({ error: "campaign or rule not found" });
    const body = z.object({ address: z.string().refine(isAddress), attestation: z.unknown() }).safeParse(req.body);
    if (!body.success) return void res.status(400).json({ error: "address and attestation required" });
    const wallet = getAddress(body.data.address);
    const att = body.data.attestation as PrimusAttestation;
    if (attestationSize(att) > MAX_ATTESTATION_BYTES) {
      return void res.status(413).json({ error: "attestation too large" });
    }
    if (!isActive(c, now())) return void res.status(409).json(windowError(c, now()));

    const result = checkAttestation({ primus, campaign: c, rule, wallet, att, nowSeconds: Math.floor(now() / 1000) });

    // anti-Sybil (server side mirror of the contract rule)
    let sybilOk = true;
    if (result.ok && result.sourceId) {
      const owner = await findSourceOwner(db, c.id, rule.idx, result.sourceId);
      if (owner && owner !== wallet.toLowerCase()) {
        sybilOk = false;
        result.checks.push({ name: "This login isn’t already linked to another wallet", ok: false });
        await recordServerSybil({
          db,
          campaignId: c.id,
          ruleIdx: rule.idx,
          accountHash: result.sourceId,
          attemptedWallet: wallet,
          existingWallet: owner,
          now: now(),
        });
      } else {
        result.checks.push({ name: "This login isn’t already linked to another wallet", ok: true });
      }
    }
    const ok = result.ok && sybilOk;
    // A later failed attempt (bad proof, expired, Sybil-blocked) must not erase an earlier verified proof,
    // otherwise anyone could knock a wallet out of the allowlist and free its source account for reuse.
    const previous = ok ? undefined : (await walletSubmissions(db, c.id, wallet)).find((x) => x.ruleIdx === rule.idx);
    if (!(previous && previous.status === "verified")) await saveSubmission(db, {
      campaignId: c.id, ruleIdx: rule.idx, wallet: wallet.toLowerCase(),
      sourceId: ok ? result.sourceId : null,
      status: ok ? "verified" : "rejected",
      reason: ok ? null : result.checks.filter((x) => !x.ok).map((x) => x.name).join("; "),
      attestation: JSON.stringify(att),
      checks: result.checks,
      txHash: "",
      createdAt: now(),
    });
    let calibrated = !!rule.fingerprint;
    if (ok && !calibrated) {
      calibrated = await pinFingerprintFromAttestation(db, c.id, rule.idx, JSON.stringify(att));
    }
    res.status(ok ? 200 : 422).json({
      ok,
      checks: result.checks,
      calibrated,
      // claim(campaignId, ruleIndex, attestation) is called by the wallet itself (recipient must equal msg.sender)
      claim: ok && c.chainCampaignId !== null
        ? { contract: config.PROOFGATE_CONTRACT_ADDRESS ?? null, campaignId: c.chainCampaignId, ruleIndex: rule.idx }
        : null,
    });
  });

  app.get("/api/campaigns/:id/status", async (req, res) => {
    const c = await getCampaign(db, String(req.params.id));
    if (!c) return void res.status(404).json({ error: "not found" });
    const p = AddressInput.safeParse(req.query);
    if (!p.success) return void res.status(400).json({ error: "address query param required" });
    const subs = await walletSubmissions(db, c.id, p.data.address);
    const rules = c.rules.map((r) => {
      const s = subs.find((x) => x.ruleIdx === r.idx);
      let attestation: unknown = null;
      if (s?.attestation) {
        try { attestation = JSON.parse(s.attestation); } catch { attestation = null; }
      }
      return { idx: r.idx, label: r.label, status: s?.status ?? "none", reason: s?.reason ?? null, attestation, txHash: s?.txHash || null };
    });
    res.json({ rules, eligibleOffchain: rules.every((r) => r.status === "verified") });
  });


  // ── organizer: who qualified (no attestations / source values) ──
  app.get("/api/campaigns/:id/participants", owner, async (req, res) => {
    const c = await getCampaign(db, String(req.params.id));
    if (!c) return void res.status(404).json({ error: "not found" });
    res.json({ participants: await listParticipants(db, c.id, c.rules.length) });
  });

  app.post("/api/campaigns/:id/settings", owner, async (req, res) => {
    const c = await getCampaign(db, String(req.params.id));
    if (!c) return void res.status(404).json({ error: "not found" });
    const p = z.object({
      maxAgeSeconds: z.number().int().min(60).max(30 * 24 * 3600).optional(),
      startTime: z.number().int().min(0).optional(),
      endTime: z.number().int().min(0).optional(),
      action: z.enum(["start-now", "end-now"]).optional(),
      description: z.string().max(2000).optional(),
      logoUrl: httpUrl.optional(),
      websiteUrl: httpUrl.optional(),
      showPublicHandle: z.boolean().optional(),
    }).safeParse(req.body);
    if (!p.success) return void res.status(400).json({ error: "invalid settings" });
    const nowSec = Math.floor(now() / 1000);
    let startTime = p.data.startTime !== undefined ? p.data.startTime : c.startTime;
    let endTime = p.data.endTime !== undefined ? p.data.endTime : c.endTime;
    if (p.data.action === "start-now") {
      startTime = 0;
      if (endTime !== 0 && endTime <= nowSec) endTime = 0;
    }
    // The contract accepts claims while block.timestamp <= endTime, so end one second earlier.
    if (p.data.action === "end-now") endTime = Math.max(1, nowSec - 1);
    if (endTime !== 0 && startTime !== 0 && endTime <= startTime) {
      return void res.status(400).json({ error: "The end time must be after the start time." });
    }
    if (p.data.action !== "end-now" && endTime !== 0 && startTime === 0 && endTime < nowSec) {
      return void res.status(400).json({ error: "The end time must be in the future, or use End now." });
    }
    // Validate the window before writing anything, so a 400 never leaves a partial update.
    if (p.data.maxAgeSeconds) await setMaxAgeSeconds(db, c.id, p.data.maxAgeSeconds);
    if (p.data.description !== undefined || p.data.logoUrl !== undefined || p.data.websiteUrl !== undefined || p.data.showPublicHandle !== undefined) {
      await setCampaignProfile(db, c.id, { description: p.data.description, logoUrl: p.data.logoUrl, websiteUrl: p.data.websiteUrl, showPublicHandle: p.data.showPublicHandle });
    }
    const windowChanged = startTime !== c.startTime || endTime !== c.endTime;
    if (windowChanged) await setSchedule(db, c.id, startTime, endTime);
    let onChainError: string | undefined;
    if (windowChanged && c.chainCampaignId !== null) {
      if (deps.chainWriter) {
        try {
          await deps.chainWriter.setCampaignWindow(c.chainCampaignId, startTime, endTime);
        } catch {
          onChainError = "The campaign was updated here, but the network copy could not be updated.";
        }
      } else {
        onChainError = "The campaign was updated here. The network copy still uses the times from when it was published.";
      }
    }
    res.json({ ...(await getCampaign(db, c.id))!, onChainError });
  });

  // ── step 3: allowlist export (admin) ───────────────────────
  async function eligibleSet(c: CampaignRow) {
    if (deps.chain && c.chainCampaignId !== null) {
      const addrs = await deps.chain.eligible(c.chainCampaignId);
      return { source: "onchain" as const, rows: addrs.map((a) => ({ address: getAddress(a), rulesProven: c.rules.length, totalRules: c.rules.length })) };
    }
    const byWallet = new Map<string, Set<number>>();
    for (const s of await verifiedSubmissions(db, c.id)) {
      if (!byWallet.has(s.wallet)) byWallet.set(s.wallet, new Set());
      byWallet.get(s.wallet)!.add(s.ruleIdx);
    }
    const rows = [...byWallet.entries()]
      .filter(([, set]) => set.size === c.rules.length)
      .map(([w, set]) => ({ address: getAddress(w), rulesProven: set.size, totalRules: c.rules.length }));
    rows.sort((a, b) => a.address.localeCompare(b.address));
    return { source: "offchain" as const, rows };
  }

  app.get("/api/campaigns/:id/export.csv", owner, async (req, res, next) => {
    try {
      const c = await getCampaign(db, String(req.params.id));
      if (!c) return void res.status(404).json({ error: "not found" });
      const { source, rows } = await eligibleSet(c);
      res.setHeader("content-type", "text/csv; charset=utf-8");
      res.setHeader("x-proofgate-source", source);
      res.setHeader("content-disposition", `attachment; filename="proofgate-${c.id}.csv"`);
      res.send(toCsv(rows));
    } catch (e) { next(e); }
  });

  app.get("/api/campaigns/:id/export.json", owner, async (req, res, next) => {
    try {
      const c = await getCampaign(db, String(req.params.id));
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

  // ── step 4/5: calibration, debug panel, on-chain publishing helpers (admin) ──
  const AttestationInput = z.object({ attestation: z.unknown() });
  const asAtt = (v: unknown) => v as PrimusAttestation;
  const looksLikeAtt = (a: PrimusAttestation) =>
    !!a && typeof a.data === "string" && !!a.request && Array.isArray(a.reponseResolve) && typeof a.attConditions === "string";

  /** Derive what a rule must pin on-chain from ONE real attestation (the exact serialization isn't documented). */
  app.post("/api/campaigns/:id/rules/:idx/calibrate", owner, async (req, res) => {
    const c = await getCampaign(db, String(req.params.id));
    const rule = c?.rules[Number(req.params.idx)];
    if (!c || !rule) return void res.status(404).json({ error: "campaign or rule not found" });
    const body = AttestationInput.extend({
      passKey: z.string().max(64).nullable().optional(),
      passValue: z.string().max(64).nullable().optional(),
      sourceKey: z.string().max(64).nullable().optional(),
      pinConditions: z.boolean().default(true),
    }).safeParse(req.body);
    if (!body.success || !looksLikeAtt(asAtt(body.data.attestation))) return void res.status(400).json({ error: "a real Primus attestation is required" });
    const att = asAtt(body.data.attestation);
    const data = parseData(att.data);
    const sourceKey = body.data.sourceKey ?? rule.sourceKey;
    if (sourceKey && !(data && sourceKey in data)) return void res.status(400).json({ error: `data has no key '${sourceKey}'`, dataKeys: data ? Object.keys(data) : [] });
    const passKey = body.data.passKey ?? rule.passKey;
    if (passKey && !(data && passKey in data)) return void res.status(400).json({ error: `data has no key '${passKey}'`, dataKeys: data ? Object.keys(data) : [] });
    // Existence-only when passValue is omitted and the key is the anti-Sybil id (never pin a personal userId/handle).
    const explicitPass = Object.prototype.hasOwnProperty.call(body.data, "passValue");
    const passValue = !passKey
      ? null
      : explicitPass
        ? (body.data.passValue ?? null)
        : (passKey === (sourceKey ?? null) ? (rule.passValue ?? null) : (rule.passValue ?? String(data![passKey])));
    const cal = {
      fingerprint: fingerprintOf(att),
      conditionsHash: body.data.pinConditions ? conditionsHashOf(att.attConditions) : null,
      passKey: passKey ?? null,
      passValue,
      sourceKey: sourceKey ?? null,
    };
    await updateRuleCalibration(db, c.id, rule.idx, cal);
    const updated = await getCampaign(db, c.id);
    if (updated) await backfillSourceIds(db, updated);
    res.json({ ok: true, calibration: cal });
  });

  /** Debug panel: explain an attestation without storing anything. */
  app.post("/api/debug/inspect", admin, async (req, res) => {
    const body = AttestationInput.extend({ campaignId: z.string().optional(), ruleIdx: z.number().int().min(0).optional() }).safeParse(req.body);
    if (!body.success || !looksLikeAtt(asAtt(body.data.attestation))) return void res.status(400).json({ error: "attestation required" });
    const auth = (req as AuthedRequest).auth;
    if (body.data.campaignId) {
      const target = await getCampaign(db, body.data.campaignId);
      if (!target) return void res.status(404).json({ error: "not found", message: "This campaign was not found." });
      if (!canManageCampaign(auth, target.ownerWallet)) {
        return void res.status(403).json({ error: "forbidden", message: "You can only manage your own campaigns." });
      }
    } else if (auth?.role !== "superadmin") {
      return void res.status(403).json({ error: "forbidden", message: "Inspecting a proof without a campaign is limited to program admins." });
    }
    const att = asAtt(body.data.attestation);
    const data = parseData(att.data);
    const out: Record<string, unknown> = {
      fingerprint: fingerprintOf(att),
      conditionsHash: conditionsHashOf(att.attConditions),
      dataKeys: data ? Object.keys(data) : null,
      data,
      attConditions: att.attConditions,
      request: { url: att.request.url, method: att.request.method },
      reponseResolve: att.reponseResolve,
      recipient: att.recipient,
      timestamp: { raw: att.timestamp, unit: att.timestamp > 1e11 ? "ms" : "s", iso: new Date(attestationSeconds(att.timestamp) * 1000).toISOString() },
      attestors: att.attestors,
      signatureValid: (() => { try { return primus.verifyAttestation(att); } catch { return false; } })(),
    };
    if (body.data.campaignId !== undefined && body.data.ruleIdx !== undefined) {
      const c = await getCampaign(db, body.data.campaignId);
      const rule = c?.rules[body.data.ruleIdx];
      if (c && rule && isAddress(att.recipient)) {
        const r = checkAttestation({ primus, campaign: c, rule, wallet: att.recipient, att, nowSeconds: Math.floor(now() / 1000) });
        out.checks = r.checks;
        out.wouldPass = r.ok;
      }
    }
    res.json(out);
  });

  /** Exact args for ProofGate.createCampaign — refuses until every rule is calibrated. */
  app.get("/api/campaigns/:id/onchain-args", owner, async (req, res) => {
    const c = await getCampaign(db, String(req.params.id));
    if (!c) return void res.status(404).json({ error: "not found" });
    const uncalibrated = c.rules.filter((r) => !r.fingerprint).map((r) => r.idx);
    if (uncalibrated.length) return void res.status(409).json({ error: "campaign not ready", message: "This campaign isn’t ready to publish yet. Ask someone to complete each requirement on the join page first." });
    const followFps = c.rules.filter((r) => r.kind === "x_follow").map((r) => (r.fingerprint ?? "").toLowerCase());
    if (new Set(followFps).size !== followFps.length) {
      return void res.status(409).json({ error: "follow requirements not distinct", message: "Two “Follow an X account” requirements look identical, so they can’t be told apart on the network. Each one needs its own account, completed once on the join page." });
    }
    if (!c.rules.some((r) => r.sourceKey)) return void res.status(409).json({ error: "account identifier required", message: "At least one requirement needs an account identifier so the same person cannot claim with many wallets." });
    const Z = "0x" + "00".repeat(32);
    res.json({
      function: "createCampaign(string metadataURI, uint64 startTime, uint64 endTime, uint32 maxAge, (bytes32 fingerprint, bytes32 conditionsHash, string passKey, bytes32 passValueHash, string sourceKey)[] rules)",
      args: {
        metadataURI: `proofgate:${c.id}`,
        startTime: c.startTime, endTime: c.endTime, maxAge: c.maxAgeSeconds,
        rules: c.rules.map((r) => ({
          fingerprint: r.fingerprint, conditionsHash: r.conditionsHash ?? Z,
          // x_follow: the attestor only REVEALs `following`; enforce following == "true" on-chain too.
          passKey: r.kind === "x_follow" ? "following" : (r.passKey ?? ""),
          passValueHash: r.kind === "x_follow" ? valueHash("true") : (r.passKey && r.passValue !== null ? valueHash(r.passValue) : Z),
          sourceKey: r.sourceKey ?? "",
        })),
      },
    });
  });

  /** Record the on-chain id after the creator wallet called createCampaign. */
  app.post("/api/campaigns/:id/link", owner, async (req, res) => {
    const c = await getCampaign(db, String(req.params.id));
    if (!c) return void res.status(404).json({ error: "not found" });
    const p = z.object({ chainCampaignId: z.number().int().min(1) }).safeParse(req.body);
    if (!p.success) return void res.status(400).json({ error: "chainCampaignId required" });
    await setChainCampaignId(db, c.id, p.data.chainCampaignId);
    res.json({ ok: true });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const e = err as { status?: number; type?: string };
    // express.json() throws SyntaxError (status 400, type entity.parse.failed) on bad bodies
    if (e.status === 400 || e.type === "entity.parse.failed") {
      return res.status(400).json({ error: "invalid json" });
    }
    // never echo internals (could include SDK config); log the message only
    console.error("[proofgate] error:", err instanceof Error ? err.message : "unknown");
    res.status(500).json({ error: "internal error" });
  });
  return app;
}

export function isActive(c: { startTime: number; endTime: number }, nowMs: number): boolean {
  return isActiveWindow(c, nowMs);
}
