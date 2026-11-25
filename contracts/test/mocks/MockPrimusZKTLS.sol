// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPrimusZKTLS, Attestation} from "../../src/interfaces/IPrimusZKTLS.sol";

/// Test double for the Primus verifier: accepts attestations unless told otherwise.
contract MockPrimusZKTLS is IPrimusZKTLS {
    bool public shouldRevert;

    error InvalidAttestation();

    function setShouldRevert(bool v) external {
        shouldRevert = v;
    }

    function verifyAttestation(Attestation calldata) external view override {
        if (shouldRevert) revert InvalidAttestation();
    }
}
