/** Shape returned by PrimusZKTLS.startAttestation (see zktls-js-sdk references/attestation-structure.md). */
export interface PrimusAttestation {
  recipient: string;
  request: { url: string; header: string; method: string; body: string };
  reponseResolve: { keyName: string; parseType: string; parsePath: string }[];
  data: string; // stringified JSON
  attConditions: string; // stringified JSON
  timestamp: number; // unix ms
  additionParams: string;
  attestors: { attestorAddr: string; url: string }[];
  signatures: string[];
}

/** One element of AttConditions (array of arrays: one inner array per request in the template). */
export type AttCondition = { field: string; op: string; value?: string; type?: string; reveal_id?: string };

export type RuleKind =
  | "binance_spot_pnl"
  | "binance_account"
  | "binance_volume"
  | "binance_kyc"
  | "okx_volume"
  | "okx_kyc"
  | "okx_account"
  | "x_followers_age"
  | "x_account"
  | "x_follow"
  | "custom";
