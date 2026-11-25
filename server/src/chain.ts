import { createPublicClient, http, parseAbi, type Address } from "viem";
import { bscTestnet } from "viem/chains";
import type { Config } from "./config.js";

export interface ChainReader {
  /** All wallets recorded as Eligible on-chain for a campaign. */
  eligible(chainCampaignId: number): Promise<Address[]>;
}

const abi = parseAbi([
  "function eligibleCount(uint256 campaignId) view returns (uint256)",
  "function eligibleSlice(uint256 campaignId, uint256 offset, uint256 limit) view returns (address[])",
]);

export function createChainReader(cfg: Pick<Config, "BSC_TESTNET_RPC" | "PROOFGATE_CONTRACT_ADDRESS">): ChainReader | null {
  const address = cfg.PROOFGATE_CONTRACT_ADDRESS as Address | undefined;
  if (!address) return null;
  const client = createPublicClient({ chain: bscTestnet, transport: http(cfg.BSC_TESTNET_RPC) });
  return {
    async eligible(id) {
      const total = Number(await client.readContract({ address, abi, functionName: "eligibleCount", args: [BigInt(id)] }));
      const out: Address[] = [];
      const page = 500;
      for (let o = 0; o < total; o += page) {
        out.push(...(await client.readContract({ address, abi, functionName: "eligibleSlice", args: [BigInt(id), BigInt(o), BigInt(page)] })));
      }
      return out;
    },
  };
}
