import type { PublicConfig } from "./api";

export type ResultStatus = "qualified" | "onchain" | "failed" | "in_progress";
export type FailReason = "wrong_template" | "expired" | "condition_not_met" | "wrong_wallet" | "other";

export const RESULT_STATUS: Record<ResultStatus, { label: string; tone: string }> = {
  qualified: { label: "Qualified", tone: "live" },
  onchain: { label: "Saved on-chain", tone: "live" },
  failed: { label: "Failed", tone: "ended" },
  in_progress: { label: "In progress", tone: "scheduled" },
};

export const FAIL_REASON: Record<FailReason, string> = {
  wrong_template: "Wrong template",
  expired: "Expired",
  condition_not_met: "Condition not met",
  wrong_wallet: "Wrong wallet",
  other: "Other",
};

export function explorerBase(chainId?: number) {
  return chainId === 56 ? "https://bscscan.com" : "https://testnet.bscscan.com";
}

export function explorerAddress(address: string, chainId?: number) {
  return `${explorerBase(chainId)}/address/${address}`;
}

export function explorerTx(hash: string, chainId?: number) {
  return `${explorerBase(chainId)}/tx/${hash}`;
}

export function sourcifyUrl(address: string, chainId?: number) {
  return `https://repo.sourcify.dev/${chainId ?? 97}/${address}/`;
}

export function shortenHash(hash: string, left = 6, right = 4) {
  const h = hash.startsWith("0x") ? hash : `0x${hash}`;
  if (h.length <= left + right + 2) return h;
  return `${h.slice(0, left + 2)}…${h.slice(-right)}`;
}

export function publicRpc(cfg: PublicConfig | null) {
  return cfg?.rpcUrl || (cfg?.chainId === 56 ? "https://bsc-dataseed.binance.org" : "https://bsc-testnet-rpc.publicnode.com");
}
