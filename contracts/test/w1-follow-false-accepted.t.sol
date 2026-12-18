// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
// W1 regression: an X-follow rule as published on-chain (passKey "", sourceKey "", pinned conditions)
// must NOT accept a validly attestor-signed proof whose data says following="false".
// Fails on unmodified c6d94128 (claim accepted, wallet eligible). Passes once the follow rule carries
// passKey="following", passValueHash=keccak256("true") (publisher-side fix; see fixes/w1-follow-false-accepted.patch).
import {Test} from "forge-std/Test.sol";
import {PrimusZKTLSLite} from "../src/PrimusZKTLSLite.sol";
import {ProofGate} from "../src/ProofGate.sol";
import {IPrimusZKTLS, Attestation, AttNetworkRequest, AttNetworkResponseResolve, Attestor} from "../src/interfaces/IPrimusZKTLS.sol";

contract W1FollowFalseAcceptedTest is Test {
    uint256 constant PK = 0xA11CE;
    PrimusZKTLSLite lite;
    ProofGate gate;
    address alice = address(0xA1);

    function setUp() public {
        vm.warp(1_800_000_000);
        Attestor[] memory l = new Attestor[](1);
        l[0] = Attestor(vm.addr(PK), "u");
        lite = new PrimusZKTLSLite(l);
        gate = new ProofGate(IPrimusZKTLS(address(lite)));
    }

    function sign(Attestation memory a) internal returns (Attestation memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(PK, lite.encodeAttestation(a));
        a.signatures = new bytes[](1);
        a.signatures[0] = abi.encodePacked(r, s, v);
        return a;
    }

    function follow(address who, bool f) internal view returns (Attestation memory a) {
        a.recipient = who;
        a.request = AttNetworkRequest(
            "https://x.com/i/api/graphql/AMIBMjtxEEATh4z8V9GtRg/UserByScreenName?variables=%7B%22screen_name%22%3A%22target%22%7D",
            "{}", "GET", ""
        );
        a.reponseResolve = new AttNetworkResponseResolve[](3);
        a.reponseResolve[0] = AttNetworkResponseResolve("following", "", "$.data.user.result.relationship_perspectives.following");
        a.reponseResolve[1] = AttNetworkResponseResolve("rest_id", "", "$.data.user.result.rest_id");
        a.reponseResolve[2] = AttNetworkResponseResolve("screen_name", "", "$.data.user.result.core.screen_name");
        a.data = string.concat('{"following":"', f ? "true" : "false", '","rest_id":"0","screen_name":"target"}');
        a.attConditions = '[{"op":"REVEAL_STRING","field":"$.data.user.result.relationship_perspectives.following","reveal_id":"following"},{"op":"REVEAL_STRING","field":"$.data.user.result.rest_id","reveal_id":"rest_id"},{"op":"REVEAL_STRING","field":"$.data.user.result.core.screen_name","reveal_id":"screen_name"}]';
        a.timestamp = uint64(block.timestamp * 1000);
        a.additionParams = '{"algorithmType":"proxytls","targetHandle":"target"}';
        a.attestors = new Attestor[](0);
    }

    function xacct(address who) internal view returns (Attestation memory a) {
        a.recipient = who;
        a.request = AttNetworkRequest("https://api.x.com/1.1/account/settings.json", "{}", "GET", "");
        a.reponseResolve = new AttNetworkResponseResolve[](1);
        a.reponseResolve[0] = AttNetworkResponseResolve("screen_name", "", "$.screen_name");
        a.data = '{"screen_name":"alice_x"}';
        a.attConditions = "[]";
        a.timestamp = uint64(block.timestamp * 1000);
        a.additionParams = "{}";
        a.attestors = new Attestor[](0);
    }

    /// Rules as server/src/app.ts onchain-args emits them for [x_account anchor, x_follow] after the PG-02 fix
    /// (server/test/pg02-onchain-follow-pass.test.ts checks the server output itself).
    function rules() internal view returns (ProofGate.Rule[] memory rs) {
        rs = new ProofGate.Rule[](2);
        rs[0].fingerprint = gate.fingerprintOf(xacct(alice));
        rs[0].sourceKey = "screen_name";
        rs[0].passKey = "screen_name";
        rs[1].fingerprint = gate.fingerprintOf(follow(alice, true));
        rs[1].conditionsHash = keccak256(bytes(follow(alice, true).attConditions));
        // After the PG-02 publisher fix, /onchain-args emits passKey "following" with keccak256("true").
        rs[1].passKey = "following";
        rs[1].passValueHash = keccak256(bytes("true"));
        rs[1].sourceKey = "";
    }

    function test_followRule_rejectsSignedProofWithFollowingFalse() public {
        uint256 id = gate.createCampaign("", 0, 0, 1 hours, rules());
        vm.startPrank(alice);
        gate.claim(id, 0, sign(xacct(alice)));
        Attestation memory notFollowing = sign(follow(alice, false));
        lite.verifyAttestation(notFollowing); // genuinely signed by the attestor
        try gate.claim(id, 1, notFollowing) {
            // accepted
        } catch {}
        vm.stopPrank();
        assertFalse(gate.isEligible(id, alice), "wallet eligible on-chain with a signed following=false proof");
    }

    function test_followRule_acceptsSignedProofWithFollowingTrue() public {
        uint256 id = gate.createCampaign("", 0, 0, 1 hours, rules());
        vm.startPrank(alice);
        gate.claim(id, 0, sign(xacct(alice)));
        gate.claim(id, 1, sign(follow(alice, true)));
        vm.stopPrank();
        assertTrue(gate.isEligible(id, alice), "genuine follower must stay eligible");
    }
}
