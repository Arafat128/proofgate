// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PrimusZKTLSLite} from "../src/PrimusZKTLSLite.sol";
import {Attestation, AttNetworkRequest, AttNetworkResponseResolve, Attestor} from "../src/interfaces/IPrimusZKTLS.sol";

contract PrimusZKTLSLiteTest is Test {
    address constant PRODUCTION_ATTESTOR = 0x5Ed3176045F68617B0958a61ac1868875C98C14d;

    function _oneAttestor() internal pure returns (Attestor[] memory list) {
        list = new Attestor[](1);
        list[0] = Attestor(PRODUCTION_ATTESTOR, "https://primuslabs.xyz");
    }

    function test_constructorRequiresAnAttestor() public {
        Attestor[] memory none = new Attestor[](0);
        vm.expectRevert(PrimusZKTLSLite.NoAttestors.selector);
        new PrimusZKTLSLite(none);
    }

    function test_verifyAttestationRejectsForgedSignature() public {
        PrimusZKTLSLite lite = new PrimusZKTLSLite(_oneAttestor());
        Attestation memory a;
        a.recipient = address(this);
        a.request = AttNetworkRequest("https://example.com", "", "GET", "");
        a.reponseResolve = new AttNetworkResponseResolve[](0);
        a.data = "{}";
        a.attConditions = "[]";
        a.timestamp = uint64(block.timestamp * 1000);
        a.additionParams = "{}";
        a.attestors = _oneAttestor();
        a.signatures = new bytes[](1);
        bytes memory sig = new bytes(65);
        sig[64] = bytes1(uint8(27));
        a.signatures[0] = sig;
        vm.expectRevert(bytes("Invalid signature"));
        lite.verifyAttestation(a);
    }
}
