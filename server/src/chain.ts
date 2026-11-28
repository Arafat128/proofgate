import { createPublicClient, createWalletClient, http, parseAbi, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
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

const writeAbi = parseAbi([
  "function closeCampaign(uint256 campaignId)",
  "function setCampaignWindow(uint256 campaignId, uint64 startTime, uint64 endTime)",
]);

export interface ChainWriter {
  closeCampaign(chainCampaignId: number): Promise<`0x${string}`>;
  setCampaignWindow(chainCampaignId: number, startTime: number, endTime: number): Promise<`0x${string}`>;
}

/** Uses DEPLOYER_PRIVATE_KEY when present. Never logs the key. */
export function createChainWriter(
  cfg: Pick<Config, "BSC_TESTNET_RPC" | "PROOFGATE_CONTRACT_ADDRESS" | "DEPLOYER_PRIVATE_KEY">,
): ChainWriter | null {
  const address = cfg.PROOFGATE_CONTRACT_ADDRESS as Address | undefined;
  const key = cfg.DEPLOYER_PRIVATE_KEY;
  if (!address || !key) return null;
  const hex = (key.startsWith("0x") ? key : `0x${key}`) as `0x${string}`;
  let account: ReturnType<typeof privateKeyToAccount>;
  try {
    account = privateKeyToAccount(hex);
  } catch {
    console.error("[proofgate] on-chain admin key is not usable; published lists will be closed/updated off-chain only");
    return null;
  }
  const wallet = createWalletClient({ account, chain: bscTestnet, transport: http(cfg.BSC_TESTNET_RPC) });
  return {
    async closeCampaign(id) {
      return wallet.writeContract({ address, abi: writeAbi, functionName: "closeCampaign", args: [BigInt(id)], account, chain: bscTestnet });
    },
    async setCampaignWindow(id, startTime, endTime) {
      return wallet.writeContract({
        address, abi: writeAbi, functionName: "setCampaignWindow",
        args: [BigInt(id), BigInt(startTime), BigInt(endTime)],
        account, chain: bscTestnet,
      });
    },
  };
}
