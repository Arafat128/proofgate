import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanFollowHandle, duplicateFollowHandles, FOLLOW_LIMIT_HINT, isValidFollowHandle, MAX_X_FOLLOW_RULES } from "../src/lib/follow";

describe("follow account limit helpers", () => {
  it("caps a campaign at five follow accounts with a short hint", () => {
    assert.equal(MAX_X_FOLLOW_RULES, 5);
    assert.equal(FOLLOW_LIMIT_HINT, "Up to 5 accounts");
  });

  it("cleans @, profile links and spaces", () => {
    assert.equal(cleanFollowHandle("  @@Primus_Labs "), "Primus_Labs");
    assert.equal(cleanFollowHandle("https://x.com/Primus_Labs?s=20"), "Primus_Labs");
    assert.equal(isValidFollowHandle("@ok_1"), true);
    assert.equal(isValidFollowHandle("not a handle"), false);
    assert.equal(isValidFollowHandle(""), false);
  });

  it("finds repeated accounts ignoring case and @, and skips blanks", () => {
    assert.deepEqual([...duplicateFollowHandles(["alpha", "@Alpha", "beta", "", ""])], ["alpha"]);
    assert.equal(duplicateFollowHandles(["a", "b", "c"]).size, 0);
    assert.equal(duplicateFollowHandles(["", ""]).size, 0);
  });
});
