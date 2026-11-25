import { PrimusZKTLS } from "@primuslabs/zktls-js-sdk";
import type { Config } from "./config.js";
import type { AttCondition, PrimusAttestation } from "./types.js";

export interface SignRequestInput {
  templateId: string;
  address: string;
  attConditions: AttCondition[][] | null;
  additionParams: string | null;
}

/** Everything that touches the Primus SDK / appSecret lives behind this interface. */
export interface PrimusService {
  /** Build + sign an attestation request. Output is the `signedRequestStr` the browser passes to startAttestation. */
  signRequest(input: SignRequestInput): Promise<string>;
  /** Attestor-signature check (same as PrimusZKTLS.verifyAttestation). */
  verifyAttestation(att: PrimusAttestation): boolean;
}

/**
 * Live implementation — follows the official production-example server:
 *   new PrimusZKTLS(); init(appId, appSecret); generateRequestParams(templateId, userAddress);
 *   request.setAttConditions / setAdditionParams / setAttMode; request.toJsonString(); sign(...)
 * appSecret is only ever read here and handed to the SDK.
 */
export async function createLivePrimus(cfg: Pick<Config, "PRIMUS_APP_ID" | "PRIMUS_APP_SECRET">): Promise<PrimusService> {
  const appId = cfg.PRIMUS_APP_ID!;
  const sdk = new PrimusZKTLS();
  await sdk.init(appId, cfg.PRIMUS_APP_SECRET!);
  return {
    async signRequest({ templateId, address, attConditions, additionParams }) {
      const request = sdk.generateRequestParams(templateId, address);
      request.setAttMode({ algorithmType: "proxytls" });
      if (attConditions) request.setAttConditions(attConditions as never);
      if (additionParams) request.setAdditionParams(additionParams);
      return sdk.sign(request.toJsonString());
    },
    verifyAttestation(att) {
      return sdk.verifyAttestation(att as never);
    },
  };
}

/** Offline stand-in for local dev and tests (PROOFGATE_MODE=mock). Signatures are NOT real. */
export function createMockPrimus(appId = "mock-app"): PrimusService {
  return {
    async signRequest({ templateId, address, attConditions, additionParams }) {
      return JSON.stringify({
        attRequest: { appId, attTemplateID: templateId, userAddress: address, attConditions, additionParams, timestamp: Date.now() },
        appSignature: "mock",
      });
    },
    verifyAttestation(att) {
      return att.signatures?.[0] === "0xmock";
    },
  };
}
