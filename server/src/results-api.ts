import type { Express, NextFunction, Request, Response } from "express";
import { getAddress, isAddress } from "viem";
import { z } from "zod";
import { buildMerkle } from "./exporter.js";
import type { Config } from "./config.js";
import {
  countProofStarts,
  getCampaign,
  insertSybilBlock,
  listSubmissions,
  listSybilBlocks,
  recordProofStart,
  recordVisit,
  setCampaignProfile,
  setSubmissionTxHash,
  visitCounts,
  type Db,
} from "./db.js";
import { hashKey, clientKey } from "./template-requests.js";
import {
  asChecks,
  buildParticipantResults,
  buildResultsSummary,
  campaignProvesHandle,
  publicSybilLog,
  redactAttestationForResults,
  resultsCsv,
} from "./results.js";
import type { ChainReader } from "./chain.js";

export function mountResults(
  app: Express,
  deps: {
    db: Db;
    config: Config;
    now: () => number;
    admin: (req: Request, res: Response, next: () => void) => void;
    chain?: ChainReader | null;
    visitLimit?: (req: Request, res: Response, next: NextFunction) => void;
    claimLimit?: (req: Request, res: Response, next: NextFunction) => void;
  },
) {
  const { db, now, admin } = deps;
  const pass = (_req: Request, _res: Response, next: NextFunction) => next();
  const visitLimit = deps.visitLimit ?? pass;
  const claimLimit = deps.claimLimit ?? pass;

  async function onChainSet(chainCampaignId: number | null): Promise<Set<string>> {
    const set = new Set<string>();
    if (!deps.chain || chainCampaignId === null) return set;
    try {
      const addrs = await deps.chain.eligible(chainCampaignId);
      for (const a of addrs) set.add(a.toLowerCase());
    } catch {
      /* chain reads are best-effort */
    }
    return set;
  }

  async function assemble(id: string) {
    const c = await getCampaign(db, id);
    if (!c) return null;
    const onChain = await onChainSet(c.chainCampaignId);
    const participants = buildParticipantResults(c, await listSubmissions(db, c.id), onChain);
    const visits = await visitCounts(db, c.id);
    const summary = buildResultsSummary(c, participants, {
      visitors: visits.visitors,
      uniqueVisitors: visits.uniqueVisitors,
      proofsStarted: await countProofStarts(db, c.id),
      sybilBlocked: (await listSybilBlocks(db, c.id)).length,
    });
    return { c, participants, summary, sybil: publicSybilLog(await listSybilBlocks(db, c.id)), onChain };
  }

  app.post("/api/campaigns/:id/visit", visitLimit, async (req, res) => {
    const c = await getCampaign(db, String(req.params.id));
    if (!c) return void res.status(404).json({ error: "not found" });
    await recordVisit(db, c.id, hashKey(clientKey(req)), now());
    res.json({ ok: true });
  });

  app.get("/api/campaigns/:id/results", admin, async (req, res) => {
    const assembled = await assemble(String(req.params.id));
    if (!assembled) return void res.status(404).json({ error: "not found", message: "This campaign was not found." });
    const { c, participants, summary, sybil } = assembled;
    const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
    const status = typeof req.query.status === "string" ? req.query.status : "all";
    let rows = participants;
    if (status && status !== "all") rows = rows.filter((p) => p.status === status);
    if (q) {
      rows = rows.filter((p) => p.wallet.includes(q) || (p.publicHandle && p.publicHandle.toLowerCase().includes(q.replace(/^@/, ""))));
    }
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const start = (page - 1) * limit;
    res.json({
      campaign: {
        id: c.id,
        name: c.name,
        description: c.description,
        chainCampaignId: c.chainCampaignId,
        showPublicHandle: c.showPublicHandle,
        provesHandle: campaignProvesHandle(c),
        hasSybilRule: summary.hasSybilRule,
        startTime: c.startTime,
        endTime: c.endTime,
        maxAgeSeconds: c.maxAgeSeconds,
        rules: c.rules.map((r) => ({
          idx: r.idx,
          kind: r.kind,
          label: r.label,
          templateId: r.templateId,
          fingerprint: r.fingerprint,
          hasSourceKey: !!r.sourceKey,
        })),
      },
      summary,
      participants: rows.slice(start, start + limit),
      total: rows.length,
      page,
      limit,
      sybil,
    });
  });

  app.get("/api/campaigns/:id/results/wallets/:address", admin, async (req, res) => {
    const c = await getCampaign(db, String(req.params.id));
    if (!c) return void res.status(404).json({ error: "not found" });
    const rawAddr = String(req.params.address ?? "");
    if (!isAddress(rawAddr)) return void res.status(400).json({ error: "invalid address" });
    const wallet = getAddress(rawAddr).toLowerCase();
    const assembled = await assemble(c.id);
    const row = assembled?.participants.find((p) => p.wallet === wallet);
    if (!row) return void res.status(404).json({ error: "not found", message: "No proofs from this wallet yet." });
    const allowHandle = c.showPublicHandle && campaignProvesHandle(c);
    const subs = (await listSubmissions(db, c.id)).filter((s) => s.wallet === wallet);
    const proofs = c.rules.map((rule) => {
      const s = subs.filter((r) => r.ruleIdx === rule.idx).sort((a, b) => b.createdAt - a.createdAt)[0];
      const redacted = s ? redactAttestationForResults(s.attestation, { allowHandle }) : null;
      return {
        idx: rule.idx,
        label: rule.label,
        templateId: rule.templateId,
        fingerprint: rule.fingerprint,
        status: s?.status ?? "none",
        at: s?.createdAt ?? null,
        reason: s?.reason ?? null,
        checks: s ? asChecks(s.checks) : [],
        attestor: row.rules.find((r) => r.idx === rule.idx)?.attestor ?? null,
        accountHash: s?.sourceId ?? null,
        txHash: s?.txHash || null,
        publicFields: redacted?.publicFields ?? null,
        attestation: redacted?.attestation ?? null,
      };
    });
    res.json({ wallet: row.wallet, status: row.status, publicHandle: row.publicHandle, proofs });
  });

  app.get("/api/campaigns/:id/results.csv", admin, async (req, res) => {
    const assembled = await assemble(String(req.params.id));
    if (!assembled) return void res.status(404).json({ error: "not found" });
    res.setHeader("content-type", "text/csv; charset=utf-8");
    res.setHeader("content-disposition", `attachment; filename="proofgate-${assembled.c.id}-results.csv"`);
    res.send(resultsCsv(assembled.participants));
  });

  app.get("/api/campaigns/:id/results.json", admin, async (req, res) => {
    const assembled = await assemble(String(req.params.id));
    if (!assembled) return void res.status(404).json({ error: "not found" });
    res.json({
      campaign: assembled.c.id,
      name: assembled.c.name,
      summary: assembled.summary,
      participants: assembled.participants,
      sybil: assembled.sybil,
    });
  });

  app.get("/api/campaigns/:id/results/merkle.json", admin, async (req, res) => {
    const assembled = await assemble(String(req.params.id));
    if (!assembled) return void res.status(404).json({ error: "not found" });
    const wallets = assembled.participants.filter((p) => p.status === "onchain").map((p) => p.wallet);
    const source = wallets.length ? "onchain" : "none";
    const addrs = wallets.length ? wallets : assembled.participants.filter((p) => p.status === "qualified").map((p) => p.wallet);
    const m = buildMerkle(addrs);
    res.json({
      campaign: assembled.c.id,
      source: wallets.length ? source : assembled.c.chainCampaignId !== null ? "offchain-qualified" : "offchain",
      count: m.count,
      merkle: {
        root: m.root,
        leafEncoding: ["address"],
        leafFormat: "OpenZeppelin StandardMerkleTree over a single address per leaf (checksummed), hashed as keccak256(abi.encode(address)). Pairs are sorted before hashing.",
        lib: "@openzeppelin/merkle-tree StandardMerkleTree",
      },
      leaves: m.leaves,
    });
  });

  app.post("/api/campaigns/:id/rules/:idx/claimed", claimLimit, async (req, res) => {
    const c = await getCampaign(db, String(req.params.id));
    const rule = c?.rules[Number(req.params.idx)];
    if (!c || !rule) return void res.status(404).json({ error: "campaign or rule not found" });
    const p = z.object({
      address: z.string().refine(isAddress),
      txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/, "invalid transaction hash"),
    }).safeParse(req.body ?? {});
    if (!p.success) return void res.status(400).json({ error: "address and tx hash required" });
    const saved = await setSubmissionTxHash(db, c.id, rule.idx, p.data.address, p.data.txHash);
    if (!saved.ok && saved.reason === "missing") return void res.status(404).json({ error: "no verified proof for this wallet" });
    if (!saved.ok && saved.reason === "conflict") return void res.status(409).json({ error: "a different transaction is already recorded" });
    res.json({ ok: true });
  });

  app.post("/api/campaigns/:id/rules/:idx/sybil-report", claimLimit, async (req, res) => {
    const c = await getCampaign(db, String(req.params.id));
    const rule = c?.rules[Number(req.params.idx)];
    if (!c || !rule) return void res.status(404).json({ error: "campaign or rule not found" });
    const p = z.object({
      address: z.string().refine(isAddress),
      existingWallet: z.string().refine(isAddress).optional(),
      accountHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional(),
      txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional().or(z.literal("")),
    }).safeParse(req.body ?? {});
    if (!p.success) return void res.status(400).json({ error: "address required" });
    const attempted = getAddress(p.data.address).toLowerCase();
    const blocks = (await listSybilBlocks(db, c.id)).filter((b) => b.attemptedWallet === attempted && b.ruleIdx === rule.idx);
    const prior = blocks[0];
    // Only record a contract rejection for an attempt the server itself already blocked; otherwise anyone
    // could write made-up entries into the organizer's Sybil log.
    const existing = prior?.existingWallet;
    const hash = prior?.accountHash;
    if (!existing || !hash) {
      return void res.status(409).json({ error: "unknown attempt", message: "We can only record a contract rejection when we already have the account hash from the server check." });
    }
    await insertSybilBlock(db, {
      campaignId: c.id,
      ruleIdx: rule.idx,
      accountHash: hash,
      attemptedWallet: attempted,
      existingWallet: existing,
      blockedAt: "contract",
      txHash: p.data.txHash || "",
      createdAt: now(),
    });
    res.status(201).json({ ok: true });
  });
}

export async function noteProofStart(db: Db, campaignId: string, ruleIdx: number, wallet: string, nowMs: number) {
  await recordProofStart(db, campaignId, ruleIdx, wallet, nowMs);
}

export async function recordServerSybil(args: {
  db: Db;
  campaignId: string;
  ruleIdx: number;
  accountHash: string;
  attemptedWallet: string;
  existingWallet: string;
  now: number;
}) {
  await insertSybilBlock(args.db, {
    campaignId: args.campaignId,
    ruleIdx: args.ruleIdx,
    accountHash: args.accountHash,
    attemptedWallet: args.attemptedWallet.toLowerCase(),
    existingWallet: args.existingWallet.toLowerCase(),
    blockedAt: "server",
    txHash: "",
    createdAt: args.now,
  });
}

/** Re-export for settings updates from app.ts without a circular type issue. */
export { setCampaignProfile };
