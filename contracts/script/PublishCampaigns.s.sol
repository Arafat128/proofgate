// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {ProofGate} from "../src/ProofGate.sol";

/// Publish the calibrated test lists on BSC testnet.
contract PublishCampaigns is Script {
    function run() external {
        uint256 key = vm.envUint("DEPLOYER_PRIVATE_KEY");
        ProofGate gate = ProofGate(vm.envAddress("PROOFGATE_CONTRACT_ADDRESS"));
        uint32 maxAge = 30 days;

        ProofGate.Rule[] memory binanceRules = new ProofGate.Rule[](1);
        binanceRules[0] = ProofGate.Rule({
            fingerprint: 0x484f1d65843fa4331b9eb39ec090af8005f2025d17321620b4390e5b1bfa6270,
            conditionsHash: 0xf44bc19e41abd907b10d35b850392854514101ebee60c38d519833d92b1eea39,
            passKey: "userId",
            passValueHash: bytes32(0),
            sourceKey: "userId"
        });

        ProofGate.Rule[] memory xRules = new ProofGate.Rule[](1);
        xRules[0] = ProofGate.Rule({
            fingerprint: 0xcd408b39840f7b56ad6bd0bfc983b6f7722366fb91258561a577c1a5ea4a6040,
            conditionsHash: 0x578478078e9b0d90d42a84276c4a24bc9fb05a6db485f2cfca51e8ad18042695,
            passKey: "screen_name",
            passValueHash: bytes32(0),
            sourceKey: "screen_name"
        });

        ProofGate.Rule[] memory firstRules = new ProofGate.Rule[](2);
        firstRules[0] = ProofGate.Rule({
            fingerprint: 0x484f1d65843fa4331b9eb39ec090af8005f2025d17321620b4390e5b1bfa6270,
            conditionsHash: 0xf44bc19e41abd907b10d35b850392854514101ebee60c38d519833d92b1eea39,
            passKey: "userId",
            passValueHash: bytes32(0),
            sourceKey: "userId"
        });
        firstRules[1] = ProofGate.Rule({
            fingerprint: 0x081d3b7789034c02c9fc5e1101d7313dd7b545f8f7f47b7ce6fe830cbd1b2c15,
            conditionsHash: 0xa983f8777f1a6a849dc938e449a7b35f8c2b82e8811dbe5fbda31a1c82fd9a87,
            passKey: "spotVolume30d",
            passValueHash: bytes32(0),
            sourceKey: ""
        });

        vm.startBroadcast(key);
        uint256 binanceId = gate.createCampaign("proofgate:a0fa0cd4-9a53-4082-895d-99f0f0b2fb21", 0, 0, maxAge, binanceRules);
        uint256 xId = gate.createCampaign("proofgate:8036c3c9-47b1-4dc3-bf3b-80204ecf5c30", 0, 0, maxAge, xRules);
        uint256 firstId = gate.createCampaign("proofgate:2b75ed7a-1b03-46d2-9f28-51ae0845b6a9", 0, 0, maxAge, firstRules);
        vm.stopBroadcast();
        console2.log("binance offchain a0fa0cd4-9a53-4082-895d-99f0f0b2fb21 chainId", binanceId);
        console2.log("x offchain 8036c3c9-47b1-4dc3-bf3b-80204ecf5c30 chainId", xId);
        console2.log("first-binance offchain 2b75ed7a-1b03-46d2-9f28-51ae0845b6a9 chainId", firstId);
    }
}
