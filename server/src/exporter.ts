import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { getAddress } from "viem";

/** OpenZeppelin StandardMerkleTree over `["address"]` leaves (double-hashed, sorted pairs). */
export function buildMerkle(addresses: string[]) {
  const unique = [...new Set(addresses.map((a) => getAddress(a)))].sort();
  if (unique.length === 0) return { root: null as string | null, count: 0, leaves: [] as { address: string; proof: string[] }[] };
  const tree = StandardMerkleTree.of(unique.map((a) => [a]), ["address"]);
  return {
    root: tree.root,
    count: unique.length,
    leaves: unique.map((a, i) => ({ address: a, proof: tree.getProof(i) })),
  };
}

export function toCsv(rows: { address: string; rulesProven: number; totalRules: number }[]): string {
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return ["address,rules_proven,total_rules", ...rows.map((r) => [esc(r.address), r.rulesProven, r.totalRules].join(","))].join("\n") + "\n";
}
