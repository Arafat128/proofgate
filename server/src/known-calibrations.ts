import type { RuleRow } from "./db.js";

/**
 * Request-shape calibration pinned from real Primus attestations (27 Nov 2026)
 * for the owner-confirmed DevHub template IDs. Only field names, request URLs,
 * resolve paths and hashes are stored — never account ids, handles, or balances.
 */
export interface KnownCalibration {
  templateId: string;
  fingerprint: `0x${string}`;
  conditionsHash: `0x${string}`;
  sourceKey: string | null;
  /** Presence check only when passValue is omitted — do not pin a personal id as the expected value. */
  passKey: string;
  passValue: null;
  attConditionsJson: string;
  additionParams: string;
  requestMethod: "GET";
  requestUrl: string;
  resolves: { keyName: string; parseType: string; parsePath: string }[];
  dataItems: string[];
}

export const BINANCE_ACCOUNT_TEMPLATE_ID = "e790545d-eda1-4569-863f-2a6d280b5386";
export const X_ACCOUNT_TEMPLATE_ID = "2e3160ae-8b1e-45e3-8c59-426366278b9d";
export const BINANCE_VOLUME_GT100_TEMPLATE_ID = "ad7d29c8-d820-495a-8bf1-02b8f236a1af";

export const BINANCE_ACCOUNT_CALIBRATION: KnownCalibration = {
  templateId: BINANCE_ACCOUNT_TEMPLATE_ID,
  fingerprint: "0x484f1d65843fa4331b9eb39ec090af8005f2025d17321620b4390e5b1bfa6270",
  conditionsHash: "0xf44bc19e41abd907b10d35b850392854514101ebee60c38d519833d92b1eea39",
  sourceKey: "userId",
  passKey: "userId",
  passValue: null,
  attConditionsJson: '[{"op":"REVEAL_STRING","field":"$.data.userId","reveal_id":"userId"}]',
  additionParams: '{"algorithmType":"proxytls"}',
  requestMethod: "GET",
  requestUrl: "https://www.binance.com/bapi/accounts/v1/private/account/get-user-base-info",
  resolves: [{ keyName: "userId", parseType: "", parsePath: "$.data.userId" }],
  dataItems: ["userId"],
};

export const X_ACCOUNT_CALIBRATION: KnownCalibration = {
  templateId: X_ACCOUNT_TEMPLATE_ID,
  fingerprint: "0xcd408b39840f7b56ad6bd0bfc983b6f7722366fb91258561a577c1a5ea4a6040",
  conditionsHash: "0x578478078e9b0d90d42a84276c4a24bc9fb05a6db485f2cfca51e8ad18042695",
  sourceKey: "screen_name",
  passKey: "screen_name",
  passValue: null,
  attConditionsJson: '[{"op":"REVEAL_STRING","field":"$.screen_name","reveal_id":"screen_name"}]',
  additionParams: '{"algorithmType":"proxytls"}',
  requestMethod: "GET",
  requestUrl:
    "https://api.x.com/1.1/account/settings.json?include_ext_sharing_audiospaces_listening_data_with_followers=true&include_mention_filter=true&include_nsfw_user_flag=true&include_nsfw_admin_flag=true&include_ranked_timeline=true&include_alt_text_compose=true&include_ext_dm_av_call_settings=true&ext=ssoConnections&include_country_code=true&include_ext_dm_nsfw_media_filter=true",
  resolves: [{ keyName: "screen_name", parseType: "", parsePath: "$.screen_name" }],
  dataItems: ["screen_name"],
};


export const BINANCE_VOLUME_GT100_CALIBRATION: KnownCalibration = {
  templateId: BINANCE_VOLUME_GT100_TEMPLATE_ID,
  fingerprint: "0x081d3b7789034c02c9fc5e1101d7313dd7b545f8f7f47b7ce6fe830cbd1b2c15",
  conditionsHash: "0xa983f8777f1a6a849dc938e449a7b35f8c2b82e8811dbe5fbda31a1c82fd9a87",
  // Volume is not a stable account id — pair this rule with Binance account ownership for anti-Sybil.
  sourceKey: null,
  passKey: "spotVolume30d",
  passValue: null,
  attConditionsJson: '[{"op":"REVEAL_STRING","field":"$.data.traderProgram.spotTrader.spotVolume30d","reveal_id":"spotVolume30d"}]',
  additionParams: '{"algorithmType":"proxytls"}',
  requestMethod: "GET",
  requestUrl: "https://www.binance.com/bapi/accounts/v1/private/vip/vip-portal/vip-fee/vip-programs-and-fees",
  resolves: [{ keyName: "spotVolume30d", parseType: "", parsePath: "$.data.traderProgram.spotTrader.spotVolume30d" }],
  dataItems: ["spotVolume30d"],
};

/** X Follow Account (`a3e54876-7876-4ec5-a733-8f3594d6f582`):
 *  The attestor reveals following, rest_id, and core.screen_name (REVEAL_STRING).
 *  The conditions hash of that exact attConditions string is pinned in x-follow.ts
 *  (`X_FOLLOW_CONDITIONS_HASH`) and applied when a Follow rule is created.
 *  The fingerprint cannot be globally precomputed: the attested URL includes
 *  `variables.screen_name` (and X feature flags), so it differs per handle and
 *  must be calibrated per campaign after a real attestation.
 */
export const KNOWN_CALIBRATIONS: Record<string, KnownCalibration> = {
  [BINANCE_ACCOUNT_TEMPLATE_ID]: BINANCE_ACCOUNT_CALIBRATION,
  [X_ACCOUNT_TEMPLATE_ID]: X_ACCOUNT_CALIBRATION,
  [BINANCE_VOLUME_GT100_TEMPLATE_ID]: BINANCE_VOLUME_GT100_CALIBRATION,
};

export function knownCalibration(templateId: string): KnownCalibration | undefined {
  return KNOWN_CALIBRATIONS[templateId];
}

/** Fill fingerprint / anti-Sybil fields when the template is already calibrated and the rule has none. */
export function withKnownCalibration<T extends Partial<RuleRow> & { templateId: string }>(rule: T): T {
  const k = knownCalibration(rule.templateId);
  if (!k) return rule;
  return {
    ...rule,
    fingerprint: rule.fingerprint ?? k.fingerprint,
    conditionsHash: rule.conditionsHash ?? k.conditionsHash,
    sourceKey: rule.sourceKey ?? k.sourceKey,
    passKey: rule.passKey ?? k.passKey,
    passValue: rule.passValue ?? k.passValue,
    additionParams: rule.additionParams ?? k.additionParams,
  };
}
