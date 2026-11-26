import { conditionsHashOf, fingerprintOf } from "../../src/fingerprint.js";
import {
  BINANCE_ACCOUNT_CALIBRATION,
  BINANCE_VOLUME_GT100_CALIBRATION,
  X_ACCOUNT_CALIBRATION,
} from "../../src/known-calibrations.js";
import type { PrimusAttestation } from "../../src/types.js";
import { NOW_MS } from "../helpers.js";

/** Redacted Binance Account Ownership attestation. Data values are placeholders, not real user ids. */
export function binanceAccountAtt(
  recipient: string,
  userId = "100000001",
  ageSeconds = 60,
  over: Partial<PrimusAttestation> = {},
): PrimusAttestation {
  const k = BINANCE_ACCOUNT_CALIBRATION;
  return {
    recipient,
    request: { url: k.requestUrl, header: "", method: k.requestMethod, body: "" },
    reponseResolve: k.resolves,
    data: JSON.stringify({ userId }),
    attConditions: k.attConditionsJson,
    timestamp: NOW_MS - ageSeconds * 1000,
    additionParams: k.additionParams,
    attestors: [{ attestorAddr: "0x0000000000000000000000000000000000000a77", url: "https://primuslabs.org" }],
    signatures: ["0xmock"],
    ...over,
  };
}

/** Redacted X Account Ownership attestation. The handle is a placeholder, not a real account. */
export function xAccountAtt(
  recipient: string,
  screenName = "example_user",
  ageSeconds = 60,
  over: Partial<PrimusAttestation> = {},
): PrimusAttestation {
  const k = X_ACCOUNT_CALIBRATION;
  return {
    recipient,
    request: { url: k.requestUrl, header: "", method: k.requestMethod, body: "" },
    reponseResolve: k.resolves,
    data: JSON.stringify({ screen_name: screenName }),
    attConditions: k.attConditionsJson,
    timestamp: NOW_MS - ageSeconds * 1000,
    additionParams: k.additionParams,
    attestors: [{ attestorAddr: "0x0000000000000000000000000000000000000a77", url: "https://primuslabs.org" }],
    signatures: ["0xmock"],
    ...over,
  };
}

export const BINANCE_ACCOUNT_FP = fingerprintOf(binanceAccountAtt("0x0000000000000000000000000000000000000001"));
export const BINANCE_ACCOUNT_CH = conditionsHashOf(BINANCE_ACCOUNT_CALIBRATION.attConditionsJson);
export const X_ACCOUNT_FP = fingerprintOf(xAccountAtt("0x0000000000000000000000000000000000000001"));
export const X_ACCOUNT_CH = conditionsHashOf(X_ACCOUNT_CALIBRATION.attConditionsJson);

/** Redacted Binance Spot 30-Day Volume > $100 attestation. The volume figure is a placeholder. */
export function binanceVolumeAtt(
  recipient: string,
  volume = "1000",
  ageSeconds = 60,
  over: Partial<PrimusAttestation> = {},
): PrimusAttestation {
  const k = BINANCE_VOLUME_GT100_CALIBRATION;
  return {
    recipient,
    request: { url: k.requestUrl, header: "", method: k.requestMethod, body: "" },
    reponseResolve: k.resolves,
    data: JSON.stringify({ spotVolume30d: volume }),
    attConditions: k.attConditionsJson,
    timestamp: NOW_MS - ageSeconds * 1000,
    additionParams: k.additionParams,
    attestors: [{ attestorAddr: "0x0000000000000000000000000000000000000a77", url: "https://primuslabs.org" }],
    signatures: ["0xmock"],
    ...over,
  };
}

export const BINANCE_VOLUME_FP = fingerprintOf(binanceVolumeAtt("0x0000000000000000000000000000000000000001"));
export const BINANCE_VOLUME_CH = conditionsHashOf(BINANCE_VOLUME_GT100_CALIBRATION.attConditionsJson);
