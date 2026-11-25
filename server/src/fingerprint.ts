import { encodeAbiParameters, keccak256, toBytes, type Hex } from "viem";
import type { PrimusAttestation } from "./types.js";

const k = (s: string): Hex => keccak256(toBytes(s ?? ""));

/**
 * Identifies the request/template shape of an attestation. MUST match ProofGate.fingerprintOf in
 * contracts/src/ProofGate.sol:
 *   h = 0; for each resolve: h = keccak(abi.encode(h, k(keyName), k(parseType), k(parsePath)))
 *   fp = keccak(abi.encode(k(url), k(method), h))
 */
export function fingerprintOf(att: Pick<PrimusAttestation, "request" | "reponseResolve">): Hex {
  let h: Hex = ("0x" + "00".repeat(32)) as Hex;
  for (const r of att.reponseResolve ?? []) {
    h = keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }],
        [h, k(r.keyName), k(r.parseType ?? ""), k(r.parsePath)],
      ),
    );
  }
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }],
      [k(att.request.url), k(att.request.method), h],
    ),
  );
}

/** keccak256 of the exact `attConditions` string the attestor returned. */
export function conditionsHashOf(attConditions: string): Hex {
  return k(attConditions);
}

export function valueHash(v: string): Hex {
  return k(v);
}
