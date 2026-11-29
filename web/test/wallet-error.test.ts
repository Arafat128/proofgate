import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { explainWalletError, TBNB_FAUCET } from "../src/lib/copy";

describe("explainWalletError", () => {
  it("maps a wallet rejection, including viem UserRejectedRequestError shape", () => {
    const err = {
      name: "UserRejectedRequestError",
      shortMessage: "User rejected the request.",
      message: "User rejected the request.",
      code: 4001,
    };
    const out = explainWalletError(err);
    assert.equal(out.kind, "rejected");
    assert.match(out.detail, /Nothing was sent/);
  });

  it("does not treat a contract revert as a user rejection", () => {
    const err = {
      name: "ContractFunctionExecutionError",
      shortMessage: "The contract function \"claim\" reverted.",
      message: "The contract function \"claim\" reverted with custom error WrongRecipient().",
      data: { errorName: "WrongRecipient" },
    };
    const out = explainWalletError(err);
    assert.equal(out.kind, "revert");
    assert.equal(out.revertName, "WrongRecipient");
    assert.match(out.detail, /Connect the wallet you used to verify/);
  });

  it("maps wrong-network errors", () => {
    const out = explainWalletError({
      name: "ChainMismatchError",
      shortMessage: "The current chain of the wallet (id: 56) does not match the target chain for the transaction (id: 97).",
    });
    assert.equal(out.kind, "wrong_network");
    assert.match(out.detail, /BSC testnet/i);
  });

  it("maps insufficient tBNB / funds errors", () => {
    const out = explainWalletError({
      name: "TransactionExecutionError",
      shortMessage: "The total cost (gas * gas fee + value) of executing this transaction exceeds the balance of the account.",
      details: "insufficient funds for gas * price + value",
    });
    assert.equal(out.kind, "insufficient_funds");
    assert.match(out.detail, /faucet/);
    assert.match(TBNB_FAUCET, /bnbchain\.org/);
  });

  it("decodes other known contract error names", () => {
    const out = explainWalletError({
      cause: { data: { errorName: "SourceAlreadyClaimed" }, shortMessage: "execution reverted" },
    });
    assert.equal(out.kind, "revert");
    assert.equal(out.revertName, "SourceAlreadyClaimed");
  });

  it("falls back to the generic copy only when nothing matches", () => {
    const out = explainWalletError(new Error("Internal JSON-RPC error."));
    assert.equal(out.kind, "unknown");
    assert.equal(out.title, "Your wallet didn’t finish");
    assert.match(out.detail, /try again/i);
  });
});
