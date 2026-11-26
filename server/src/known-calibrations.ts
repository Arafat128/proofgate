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
  sourceKey: string;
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

export const KNOWN_CALIBRATIONS: Record<string, KnownCalibration> = {
  [BINANCE_ACCOUNT_TEMPLATE_ID]: BINANCE_ACCOUNT_CALIBRATION,
  [X_ACCOUNT_TEMPLATE_ID]: X_ACCOUNT_CALIBRATION,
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
