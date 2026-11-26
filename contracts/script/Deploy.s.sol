// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {ProofGate} from "../src/ProofGate.sol";
import {IPrimusZKTLS} from "../src/interfaces/IPrimusZKTLS.sol";

/// Deploy to BSC testnet (chainId 97):
///   DEPLOYER_PRIVATE_KEY=... forge script script/Deploy.s.sol --rpc-url $BSC_TESTNET_RPC --broadcast
/// Defaults to the official Primus verifier proxy on BSC testnet.
contract Deploy is Script {
    address constant PRIMUS_BSC_TESTNET = 0xBc074EbE6D39A97Fb35726832300a950e2D94324;

    function run() external returns (ProofGate gate) {
        address verifier = vm.envOr("PRIMUS_VERIFIER_ADDRESS", PRIMUS_BSC_TESTNET);
        require(block.chainid == 97 || vm.envOr("ALLOW_OTHER_CHAIN", false), "expected BSC testnet (97)");
        require(verifier.code.length > 0, "verifier has no code on this chain");
        uint256 key = vm.envUint("DEPLOYER_PRIVATE_KEY");
        vm.startBroadcast(key);
        gate = new ProofGate(IPrimusZKTLS(verifier));
        vm.stopBroadcast();
        console2.log("ProofGate deployed at", address(gate));
        console2.log("verifier", verifier);
    }
}
