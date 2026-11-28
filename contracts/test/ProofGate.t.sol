// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ProofGate} from "../src/ProofGate.sol";
import {JsonLite} from "../src/libraries/JsonLite.sol";
import {Attestation, AttNetworkRequest, AttNetworkResponseResolve, Attestor} from "../src/interfaces/IPrimusZKTLS.sol";
import {MockPrimusZKTLS} from "./mocks/MockPrimusZKTLS.sol";

contract ProofGateTest is Test {
    ProofGate gate;
    MockPrimusZKTLS verifier;

    address creator = makeAddr("creator");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");

    string constant CONDITIONS = '[[{"field":"spotPnlRate","op":">","value":"0.1"}]]';

    function setUp() public {
        vm.warp(1_800_000_000); // fixed "now" (seconds)
        verifier = new MockPrimusZKTLS();
        gate = new ProofGate(verifier);
    }

    // ── helpers ──────────────────────────────────────────────

    function _att(address recipient, string memory url, string memory data, uint256 tsMs)
        internal
        pure
        returns (Attestation memory a)
    {
        a.recipient = recipient;
        a.request = AttNetworkRequest({url: url, header: "{}", method: "GET", body: ""});
        a.reponseResolve = new AttNetworkResponseResolve[](1);
        a.reponseResolve[0] = AttNetworkResponseResolve("spotPnlRate", "", "$.data.cumulativeCurrMonth.spotPnlRate");
        a.data = data;
        a.attConditions = CONDITIONS;
        a.timestamp = uint64(tsMs);
        a.additionParams = "";
        a.attestors = new Attestor[](1);
        a.attestors[0] = Attestor(address(0xA77E), "https://primuslabs.org");
        a.signatures = new bytes[](1);
        a.signatures[0] = hex"01";
    }

    function _binanceAtt(address who, string memory userId, uint256 ageSeconds) internal view returns (Attestation memory) {
        return _att(
            who,
            "https://www.binance.com/bapi/binance-api/v1/private/pnl",
            string.concat('{"spotPnlRate":"true","userId":"', userId, '"}'),
            (block.timestamp - ageSeconds) * 1000
        );
    }

    function _xAtt(address who, string memory handle, uint256 ageSeconds) internal view returns (Attestation memory a) {
        a = _att(
            who,
            "https://x.com/i/api/graphql/viewer",
            string.concat('{"screen_name":"', handle, '"}'),
            (block.timestamp - ageSeconds) * 1000
        );
        a.reponseResolve[0] = AttNetworkResponseResolve("screen_name", "", "$.data.viewer.screen_name");
    }

    function _binanceRule() internal view returns (ProofGate.Rule memory r) {
        Attestation memory sample = _binanceAtt(alice, "1", 0);
        r.fingerprint = _fp(sample);
        r.conditionsHash = keccak256(bytes(CONDITIONS));
        r.passKey = "spotPnlRate";
        r.passValueHash = keccak256("true");
        r.sourceKey = "userId";
    }

    function _xRule() internal view returns (ProofGate.Rule memory r) {
        r.fingerprint = _fp(_xAtt(alice, "a", 0));
        r.sourceKey = "screen_name";
    }

    function _fp(Attestation memory a) internal view returns (bytes32) {
        return this.fingerprintExternal(a);
    }

    // calldata bridge so tests can use the contract's own fingerprint function
    function fingerprintExternal(Attestation calldata a) external view returns (bytes32) {
        return gate.fingerprintOf(a);
    }

    function _create(ProofGate.Rule[] memory rules) internal returns (uint256 id) {
        vm.prank(creator);
        id = gate.createCampaign("ipfs://meta", 0, 0, 1 hours, rules);
    }

    function _oneRule() internal view returns (ProofGate.Rule[] memory rules) {
        rules = new ProofGate.Rule[](1);
        rules[0] = _binanceRule();
    }

    function _twoRules() internal view returns (ProofGate.Rule[] memory rules) {
        rules = new ProofGate.Rule[](2);
        rules[0] = _binanceRule();
        rules[1] = _xRule();
    }

    // ── campaign creation ────────────────────────────────────

    function test_createCampaign_storesRules() public {
        uint256 id = _create(_twoRules());
        assertEq(id, 1);
        ProofGate.Campaign memory c = gate.getCampaign(id);
        assertEq(c.creator, creator);
        assertEq(c.ruleCount, 2);
        assertEq(gate.getRules(id).length, 2);
        assertEq(gate.getRules(id)[0].sourceKey, "userId");
    }

    function test_createCampaign_revertsWithoutRules() public {
        ProofGate.Rule[] memory none = new ProofGate.Rule[](0);
        vm.expectRevert(ProofGate.BadRules.selector);
        gate.createCampaign("", 0, 0, 1 hours, none);
    }

    function test_createCampaign_revertsWithoutSybilRule() public {
        ProofGate.Rule[] memory rules = _oneRule();
        rules[0].sourceKey = "";
        vm.expectRevert(ProofGate.NoSybilRule.selector);
        gate.createCampaign("", 0, 0, 1 hours, rules);
    }

    function test_createCampaign_revertsOnZeroFingerprint() public {
        ProofGate.Rule[] memory rules = _oneRule();
        rules[0].fingerprint = bytes32(0);
        vm.expectRevert(ProofGate.BadRules.selector);
        gate.createCampaign("", 0, 0, 1 hours, rules);
    }

    function test_createCampaign_revertsOnBadMaxAgeAndWindow() public {
        ProofGate.Rule[] memory rules = _oneRule();
        vm.expectRevert(ProofGate.BadParams.selector);
        gate.createCampaign("", 0, 0, 0, rules);
        vm.expectRevert(ProofGate.BadParams.selector);
        gate.createCampaign("", 0, 0, uint32(31 days), rules);
        vm.expectRevert(ProofGate.BadParams.selector);
        gate.createCampaign("", 100, 100, 1 hours, rules);
    }

    function test_constructor_rejectsZeroVerifier() public {
        vm.expectRevert(ProofGate.BadParams.selector);
        new ProofGate(MockPrimusZKTLS(address(0)));
    }

    // ── happy path ───────────────────────────────────────────

    function test_claim_singleRule_makesWalletEligible() public {
        uint256 id = _create(_oneRule());
        vm.expectEmit(true, true, false, false);
        emit ProofGate.Eligible(id, alice);
        vm.prank(alice);
        gate.claim(id, 0, _binanceAtt(alice, "uid-1", 60));

        assertTrue(gate.isEligible(id, alice));
        assertEq(gate.eligibleCount(id), 1);
        assertEq(gate.getCampaign(id).eligibleCount, 1);
        assertEq(gate.eligibleSlice(id, 0, 10)[0], alice);
    }

    function test_claim_multiRule_needsAllRules() public {
        uint256 id = _create(_twoRules());
        vm.startPrank(alice);
        gate.claim(id, 0, _binanceAtt(alice, "uid-1", 60));
        assertFalse(gate.isEligible(id, alice), "one of two rules is not enough");
        assertEq(gate.passedMask(id, alice), 1);
        gate.claim(id, 1, _xAtt(alice, "alice_x", 60));
        vm.stopPrank();
        assertTrue(gate.isEligible(id, alice));
        assertEq(gate.passedMask(id, alice), 3);
    }

    function test_claim_isIdempotentAndDoesNotDoubleCountEligible() public {
        uint256 id = _create(_oneRule());
        vm.startPrank(alice);
        gate.claim(id, 0, _binanceAtt(alice, "uid-1", 60));
        gate.claim(id, 0, _binanceAtt(alice, "uid-1", 30));
        vm.stopPrank();
        assertEq(gate.eligibleCount(id), 1);
    }

    function test_claim_acceptsSecondsTimestamps() public {
        uint256 id = _create(_oneRule());
        Attestation memory a = _binanceAtt(alice, "uid-1", 60);
        a.timestamp = uint64(block.timestamp - 60); // seconds, not ms
        vm.prank(alice);
        gate.claim(id, 0, a);
        assertTrue(gate.isEligible(id, alice));
    }

    // ── attestation checks ───────────────────────────────────

    function test_claim_revertsOnWrongRecipient() public {
        uint256 id = _create(_oneRule());
        vm.prank(bob);
        vm.expectRevert(ProofGate.WrongRecipient.selector);
        gate.claim(id, 0, _binanceAtt(alice, "uid-1", 60)); // alice's proof submitted by bob
    }

    function test_claim_revertsWhenVerifierRejects() public {
        uint256 id = _create(_oneRule());
        verifier.setShouldRevert(true);
        vm.prank(alice);
        vm.expectRevert(MockPrimusZKTLS.InvalidAttestation.selector);
        gate.claim(id, 0, _binanceAtt(alice, "uid-1", 60));
    }

    function test_claim_revertsOnStaleAttestation() public {
        uint256 id = _create(_oneRule());
        vm.prank(alice);
        vm.expectRevert(ProofGate.StaleAttestation.selector);
        gate.claim(id, 0, _binanceAtt(alice, "uid-1", 1 hours + 1));
    }

    function test_claim_acceptsAttestationAtExactMaxAge() public {
        uint256 id = _create(_oneRule());
        vm.prank(alice);
        gate.claim(id, 0, _binanceAtt(alice, "uid-1", 1 hours));
        assertTrue(gate.isEligible(id, alice));
    }

    function test_claim_revertsOnFutureAttestation() public {
        uint256 id = _create(_oneRule());
        Attestation memory a = _binanceAtt(alice, "uid-1", 0);
        a.timestamp = uint64((block.timestamp + 10 minutes) * 1000);
        vm.prank(alice);
        vm.expectRevert(ProofGate.FutureAttestation.selector);
        gate.claim(id, 0, a);
    }

    function test_claim_revertsOnWrongTemplate() public {
        uint256 id = _create(_oneRule());
        vm.prank(alice);
        vm.expectRevert(ProofGate.TemplateNotAllowed.selector);
        gate.claim(id, 0, _xAtt(alice, "alice_x", 60)); // X proof presented for the Binance rule
    }

    function test_claim_revertsOnDifferentUrl() public {
        uint256 id = _create(_oneRule());
        Attestation memory a = _binanceAtt(alice, "uid-1", 60);
        a.request.url = "https://evil.example/pnl";
        vm.prank(alice);
        vm.expectRevert(ProofGate.TemplateNotAllowed.selector);
        gate.claim(id, 0, a);
    }

    function test_claim_revertsOnDifferentConditions() public {
        uint256 id = _create(_oneRule());
        Attestation memory a = _binanceAtt(alice, "uid-1", 60);
        a.attConditions = '[[{"field":"spotPnlRate","op":">","value":"-100"}]]'; // weaker threshold
        vm.prank(alice);
        vm.expectRevert(ProofGate.ConditionsMismatch.selector);
        gate.claim(id, 0, a);
    }

    function test_claim_revertsWhenConditionResultIsFalse() public {
        uint256 id = _create(_oneRule());
        Attestation memory a = _binanceAtt(alice, "uid-1", 60);
        a.data = '{"spotPnlRate":"false","userId":"uid-1"}';
        vm.prank(alice);
        vm.expectRevert(ProofGate.PassCheckFailed.selector);
        gate.claim(id, 0, a);
    }

    function test_claim_revertsWhenPassKeyMissing() public {
        uint256 id = _create(_oneRule());
        Attestation memory a = _binanceAtt(alice, "uid-1", 60);
        a.data = '{"userId":"uid-1"}';
        vm.prank(alice);
        vm.expectRevert(ProofGate.PassCheckFailed.selector);
        gate.claim(id, 0, a);
    }

    function test_claim_revertsWhenSourceIdMissing() public {
        uint256 id = _create(_oneRule());
        Attestation memory a = _binanceAtt(alice, "uid-1", 60);
        a.data = '{"spotPnlRate":"true"}';
        vm.prank(alice);
        vm.expectRevert(ProofGate.MissingSourceId.selector);
        gate.claim(id, 0, a);
    }

    // ── campaign state ───────────────────────────────────────

    function test_claim_revertsOnUnknownCampaignOrRule() public {
        vm.expectRevert(ProofGate.NoSuchCampaign.selector);
        gate.claim(99, 0, _binanceAtt(alice, "x", 1));
        uint256 id = _create(_oneRule());
        vm.prank(alice);
        vm.expectRevert(ProofGate.BadRuleIndex.selector);
        gate.claim(id, 5, _binanceAtt(alice, "x", 1));
    }

    function test_claim_respectsWindowAndClose() public {
        vm.prank(creator);
        uint256 id = gate.createCampaign("", uint64(block.timestamp + 1 days), uint64(block.timestamp + 2 days), 1 hours, _oneRule());
        vm.prank(alice);
        vm.expectRevert(ProofGate.CampaignNotActive.selector);
        gate.claim(id, 0, _binanceAtt(alice, "uid-1", 1));

        vm.warp(block.timestamp + 1 days + 1);
        vm.prank(alice);
        gate.claim(id, 0, _binanceAtt(alice, "uid-1", 1));

        vm.warp(block.timestamp + 2 days);
        vm.prank(bob);
        vm.expectRevert(ProofGate.CampaignNotActive.selector);
        gate.claim(id, 0, _binanceAtt(bob, "uid-2", 1));
    }

    function test_closeCampaign_onlyCreator_andBlocksClaims() public {
        uint256 id = _create(_oneRule());
        vm.prank(alice);
        vm.expectRevert(ProofGate.NotCreator.selector);
        gate.closeCampaign(id);

        vm.prank(creator);
        gate.closeCampaign(id);
        vm.prank(alice);
        vm.expectRevert(ProofGate.CampaignNotActive.selector);
        gate.claim(id, 0, _binanceAtt(alice, "uid-1", 1));
    }

    function test_setCampaignWindow_onlyCreator_andOpensEarly() public {
        ProofGate.Rule[] memory rules = _oneRule();
        vm.prank(creator);
        uint256 id = gate.createCampaign("", uint64(block.timestamp + 1 days), 0, 1 hours, rules);

        vm.prank(alice);
        vm.expectRevert(ProofGate.NotCreator.selector);
        gate.setCampaignWindow(id, 0, 0);

        vm.prank(alice);
        vm.expectRevert(ProofGate.CampaignNotActive.selector);
        gate.claim(id, 0, _binanceAtt(alice, "uid-1", 1));

        vm.prank(creator);
        gate.setCampaignWindow(id, 0, 0); // start now
        vm.prank(alice);
        gate.claim(id, 0, _binanceAtt(alice, "uid-1", 1));
    }

    function test_setCampaignWindow_endNowBlocksClaims() public {
        uint256 id = _create(_oneRule());
        vm.prank(creator);
        gate.setCampaignWindow(id, 0, uint64(block.timestamp));
        vm.warp(block.timestamp + 1);
        vm.prank(alice);
        vm.expectRevert(ProofGate.CampaignNotActive.selector);
        gate.claim(id, 0, _binanceAtt(alice, "uid-1", 1));
    }

    function test_setCampaignWindow_revertsOnClosedOrBadRange() public {
        uint256 id = _create(_oneRule());
        vm.prank(creator);
        vm.expectRevert(ProofGate.BadParams.selector);
        gate.setCampaignWindow(id, uint64(block.timestamp + 2 days), uint64(block.timestamp + 1 days));

        vm.prank(creator);
        gate.closeCampaign(id);
        vm.prank(creator);
        vm.expectRevert(ProofGate.CampaignNotActive.selector);
        gate.setCampaignWindow(id, 0, 0);
    }

    function test_publishMerkleRoot_onlyCreator() public {
        uint256 id = _create(_oneRule());
        vm.prank(alice);
        vm.expectRevert(ProofGate.NotCreator.selector);
        gate.publishMerkleRoot(id, bytes32(uint256(1)));
        vm.prank(creator);
        gate.publishMerkleRoot(id, bytes32(uint256(1)));
        assertEq(gate.getCampaign(id).merkleRoot, bytes32(uint256(1)));
    }

    // ── anti-Sybil ───────────────────────────────────────────

    function test_sybil_sameSourceAccountCannotServeTwoWallets() public {
        uint256 id = _create(_oneRule());
        vm.prank(alice);
        gate.claim(id, 0, _binanceAtt(alice, "uid-1", 60));

        // bob has a legit attestation (recipient = bob) but for the SAME Binance account
        vm.prank(bob);
        vm.expectRevert(ProofGate.SourceAlreadyClaimed.selector);
        gate.claim(id, 0, _binanceAtt(bob, "uid-1", 60));
        assertFalse(gate.isEligible(id, bob));
    }

    function test_sybil_walletCannotRebindToAnotherSourceAccount() public {
        uint256 id = _create(_oneRule());
        vm.startPrank(alice);
        gate.claim(id, 0, _binanceAtt(alice, "uid-1", 60));
        vm.expectRevert(ProofGate.WalletBoundToOtherSource.selector);
        gate.claim(id, 0, _binanceAtt(alice, "uid-2", 60));
        vm.stopPrank();
    }

    function test_sybil_bindingIsPerCampaign() public {
        uint256 id1 = _create(_oneRule());
        uint256 id2 = _create(_oneRule());
        vm.prank(alice);
        gate.claim(id1, 0, _binanceAtt(alice, "uid-1", 60));
        vm.prank(bob);
        gate.claim(id2, 0, _binanceAtt(bob, "uid-1", 60)); // same account, different campaign: fine
        assertTrue(gate.isEligible(id2, bob));
    }

    function test_sybil_differentSourceKindsDoNotCollide() public {
        // X handle "uid-1" must not collide with Binance userId "uid-1"
        uint256 id = _create(_twoRules());
        vm.prank(alice);
        gate.claim(id, 0, _binanceAtt(alice, "uid-1", 60));
        vm.prank(bob);
        gate.claim(id, 1, _xAtt(bob, "uid-1", 60));
        assertEq(gate.passedMask(id, bob), 2);
    }

    // ── fingerprint vector (mirrored in server tests) ────────

    function test_fingerprint_knownVector() public view {
        Attestation memory a = _binanceAtt(alice, "uid-1", 0);
        // TS (viem) and Solidity computed this independently and agree
        assertEq(_fp(a), 0x8c59655a37ea1517b84e6f564066efe26ab29864bbecc34369db6b5c5ca81c0b, "must equal server/test/fingerprint.test.ts");
    }

    // ── JsonLite ─────────────────────────────────────────────

    function test_json_get() public pure {
        (bool f, bytes memory v) = JsonLite.get('{"a":"1","b": "two" , "c":true,"d":12.5}', "b");
        assertTrue(f);
        assertEq(string(v), "two");
        (f, v) = JsonLite.get('{"a":"1","c":true,"d":12.5}', "c");
        assertEq(string(v), "true");
        (f, v) = JsonLite.get('{"a":"1","c":true,"d":12.5}', "d");
        assertEq(string(v), "12.5");
        (f, v) = JsonLite.get('{"a":""}', "a");
        assertTrue(f);
        assertEq(v.length, 0);
        (f,) = JsonLite.get('{"a":"1"}', "zzz");
        assertFalse(f);
        (f,) = JsonLite.get("", "a");
        assertFalse(f);
    }

    function test_json_ignoresKeyInsideEscapedStringValue() public pure {
        // value of "note" contains an escaped fake `"userId":"evil"`; the real userId comes later
        (bool f, bytes memory v) = JsonLite.get('{"note":"x\\"userId\\":\\"evil\\"","userId":"real"}', "userId");
        assertTrue(f);
        assertEq(string(v), "real");
    }

    function testFuzz_json_neverReverts(string memory json, string memory key) public pure {
        JsonLite.get(json, key);
    }
}
