import { getAddress } from "viem";

export function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (!a.startsWith("--")) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    const val = next && !next.startsWith("--") ? argv[++i]! : "true";
    out[key] = val;
  }
  return out;
}

export function toCsv(rows: { wallet: string; block: number; txHash: string }[]): string {
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return ["wallet,block,tx_hash", ...rows.map((r) => [esc(r.wallet), r.block, esc(r.txHash)].join(","))].join("\n") + "\n";
}

export function uniqueEligible(
  logs: { args: { wallet: string }; blockNumber: bigint; transactionHash: string }[],
): { wallet: string; block: number; txHash: string }[] {
  const byWallet = new Map<string, { wallet: string; block: number; txHash: string }>();
  for (const log of logs) {
    const wallet = getAddress(log.args.wallet);
    if (!byWallet.has(wallet)) {
      byWallet.set(wallet, { wallet, block: Number(log.blockNumber), txHash: log.transactionHash });
    }
  }
  return [...byWallet.values()].sort((a, b) => a.wallet.localeCompare(b.wallet));
}
