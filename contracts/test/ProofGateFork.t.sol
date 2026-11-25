// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ProofGate} from "../src/ProofGate.sol";
import {IPrimusZKTLS, Attestation, AttNetworkRequest, AttNetworkResponseResolve, Attestor} from "../src/interfaces/IPrimusZKTLS.sol";

/// Runs only against a BSC-testnet fork:
///   forge test --match-contract ProofGateFork --fork-url $BSC_TESTNET_RPC
/// Confirms the real Primus verifier is live at the configured address and rejects a forged attestation
/// (so ProofGate really is gated by it). Skipped on a plain `forge test`.
contract ProofGateForkTest is Test {
    address constant PRIMUS = 0xBc074EbE6D39A97Fb35726832300a950e2D94324;

    function _forged(address who) internal view returns (Attestation memory a) {
        a.recipient = who;
        a.request = AttNetworkRequest("https://example.com", "{}", "GET", "");
        a.reponseResolve = new AttNetworkResponseResolve[](1);
        a.reponseResolve[0] = AttNetworkResponseResolve("k", "", "$.k");
        a.data = '{"k":"true","id":"1"}';
        a.attConditions = "[]";
        a.timestamp = uint64(block.timestamp * 1000);
        a.attestors = new Attestor[](1);
        a.attestors[0] = Attestor(address(0xBEEF), "https://x");
        a.signatures = new bytes[](1);
        a.signatures[0] = new bytes(65);
    }

    function test_fork_realVerifierRejectsForgedAttestation() public {
        if (block.chainid != 97) {
            vm.skip(true);
        }
        assertGt(PRIMUS.code.length, 0, "verifier missing");
        vm.expectRevert();
        IPrimusZKTLS(PRIMUS).verifyAttestation(_forged(address(this)));
    }

    function test_fork_claimWithForgedAttestationReverts() public {
        if (block.chainid != 97) {
            vm.skip(true);
        }
        ProofGate gate = new ProofGate(IPrimusZKTLS(PRIMUS));
        Attestation memory a = _forged(address(this));
        ProofGate.Rule[] memory rules = new ProofGate.Rule[](1);
        rules[0].fingerprint = this.fp(gate, a);
        rules[0].sourceKey = "id";
        uint256 id = gate.createCampaign("", 0, 0, 1 hours, rules);
        vm.expectRevert(); // fails inside the real verifier
        gate.claim(id, 0, a);
    }

    function fp(ProofGate g, Attestation calldata a) external pure returns (bytes32) {
        return g.fingerprintOf(a);
    }
}
