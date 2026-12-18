// Regression: when TRUST_PROXY is not set, a client-supplied X-Forwarded-For must not pick the rate-limit key.
import request from "supertest";
import { describe, expect, it } from "vitest";
import { ALICE, makeApp } from "./helpers.js";

describe("W2 auth rate limit cannot be bypassed with spoofed X-Forwarded-For", () => {
  it("rotating X-Forwarded-For still hits the 10/minute nonce limit", async () => {
    const { app } = makeApp();
    const codes: number[] = [];
    for (let i = 0; i < 14; i++) {
      const r = await request(app).post("/api/auth/nonce").set("Origin", "http://localhost:3000").set("X-Forwarded-For", `10.0.0.${i}`).send({ address: ALICE });
      codes.push(r.status);
    }
    expect(codes.filter((c) => c === 429).length).toBeGreaterThan(0);
  });

  it("control: without the header the limit applies", async () => {
    const { app } = makeApp();
    const codes: number[] = [];
    for (let i = 0; i < 14; i++) {
      const r = await request(app).post("/api/auth/nonce").set("Origin", "http://localhost:3000").send({ address: ALICE });
      codes.push(r.status);
    }
    expect(codes.filter((c) => c === 429).length).toBeGreaterThan(0);
  });
});
