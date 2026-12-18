// PG-02 regression: /onchain-args must publish x_follow rules with passKey "following" and
// passValueHash keccak256("true"), so ProofGate.claim rejects a signed proof with following="false".
import { describe, expect, it } from "vitest";
import request from "supertest";
import { keccak256, toBytes } from "viem";
import { followAdditionParams, userByScreenNameUrl, X_FOLLOW_ATT_CONDITIONS_JSON, X_FOLLOW_TEMPLATE_ID } from "../src/x-follow.js";
import type { PrimusAttestation } from "../src/types.js";
import { ADMIN, ALICE, NOW_MS, makeApp } from "./helpers.js";

const auth = { Authorization: "Bearer " + ADMIN };

function followAtt(recipient: string, handle: string): PrimusAttestation {
  return {
    recipient,
    request: { url: userByScreenNameUrl(handle), header: "", method: "GET", body: "" },
    reponseResolve: [
      { keyName: "following", parseType: "", parsePath: "$.data.user.result.relationship_perspectives.following" },
      { keyName: "rest_id", parseType: "", parsePath: "$.data.user.result.rest_id" },
      { keyName: "screen_name", parseType: "", parsePath: "$.data.user.result.core.screen_name" },
    ],
    data: JSON.stringify({ following: "true", rest_id: "0", screen_name: handle }),
    attConditions: X_FOLLOW_ATT_CONDITIONS_JSON,
    timestamp: NOW_MS - 60_000,
    additionParams: followAdditionParams(handle),
    attestors: [{ attestorAddr: "0x0000000000000000000000000000000000000a77", url: "https://primuslabs.org" }],
    signatures: ["0xmock"],
  };
}

describe("PG-02 on-chain X-follow rule enforces following == true", () => {
  it("publishes every x_follow rule with passKey following and passValueHash keccak256(\"true\")", async () => {
    const { app } = makeApp();
    const created = await request(app).post("/api/campaigns").set(auth).send({
      name: "Follow check", maxAgeSeconds: 3600,
      rules: ["alpha", "beta"].map((h) => ({ kind: "x_follow", label: "Follow", templateId: X_FOLLOW_TEMPLATE_ID, targetHandle: h })),
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    for (const r of created.body.rules as { idx: number; kind: string; label: string }[]) {
      if (r.kind !== "x_follow") continue;
      const h = r.label.replace(/^Follow @/, "").replace(/ on X$/, "");
      const sub = await request(app).post("/api/campaigns/" + id + "/rules/" + r.idx + "/submit").send({ address: ALICE, attestation: followAtt(ALICE, h) });
      expect(sub.status).toBe(200);
    }
    const args = await request(app).get("/api/campaigns/" + id + "/onchain-args").set(auth);
    expect(args.status).toBe(200);
    const rules = args.body.args.rules as { passKey: string; passValueHash: string }[];
    expect(rules.length).toBe(3);
    expect(rules[0]!.passKey).not.toBe("following");
    for (const r of rules.slice(1)) {
      expect(r.passKey).toBe("following");
      expect(r.passValueHash).toBe(keccak256(toBytes("true")));
    }
  });
});
