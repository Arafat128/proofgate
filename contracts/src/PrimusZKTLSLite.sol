// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPrimusZKTLS, Attestation, AttNetworkRequest, AttNetworkResponseResolve, Attestor} from "./interfaces/IPrimusZKTLS.sol";

/// @title PrimusZKTLSLite
/// @notice A non-upgradeable copy of Primus's `verifyAttestation` / `encodeAttestation`
///         logic (MIT, primus-labs/zktls-contracts). The official BSC testnet
///         verifier at 0xBc074EbE6D39A97Fb35726832300a950e2D94324 still lists
///         only the pre-0.3.15 attestor (0xDB736B13…8eF6). SDK 0.3.15 signs with
///         the production attestor 0x5Ed3176045F68617B0958a61ac1868875C98C14d,
///         so those proofs revert there with "Invalid signature" even though the
///         SDK accepts them. This contract is initialized with the current
///         production attestor so testnet claims can be checked on-chain.
contract PrimusZKTLSLite is IPrimusZKTLS {
    address public owner;
    mapping(address => Attestor) public attestorsMapping;
    Attestor[] public attestors;

    event AddAttestor(address indexed attestorAddr, string url);
    event DelAttestor(address indexed attestorAddr);

    error NotOwner();
    error NoAttestors();
    error ZeroAttestor();
    error UnknownAttestor();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(Attestor[] memory initialAttestors) {
        if (initialAttestors.length == 0) revert NoAttestors();
        owner = msg.sender;
        for (uint256 i = 0; i < initialAttestors.length; i++) {
            _setAttestor(initialAttestors[i]);
        }
    }

    function setAttestor(Attestor calldata attestor) external onlyOwner {
        _setAttestor(attestor);
    }

    function removeAttestor(address attestorAddr) external onlyOwner {
        if (attestorAddr == address(0)) revert ZeroAttestor();
        if (attestorsMapping[attestorAddr].attestorAddr == address(0)) revert UnknownAttestor();
        delete attestorsMapping[attestorAddr];
        for (uint256 i = 0; i < attestors.length; i++) {
            if (attestors[i].attestorAddr == attestorAddr) {
                attestors[i] = attestors[attestors.length - 1];
                attestors.pop();
                break;
            }
        }
        emit DelAttestor(attestorAddr);
    }

    function attestorCount() external view returns (uint256) {
        return attestors.length;
    }

    function _setAttestor(Attestor memory attestor) internal {
        if (attestor.attestorAddr == address(0)) revert ZeroAttestor();
        if (attestorsMapping[attestor.attestorAddr].attestorAddr == address(0)) {
            attestors.push(attestor);
        }
        attestorsMapping[attestor.attestorAddr] = attestor;
        emit AddAttestor(attestor.attestorAddr, attestor.url);
    }

    function verifyAttestation(Attestation calldata attestation) external view {
        require(attestation.signatures.length == 1, "Invalid signature length");
        bytes memory signature = attestation.signatures[0];
        require(signature.length == 65, "Invalid signature length");
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := mload(add(signature, 0x20))
            s := mload(add(signature, 0x40))
            v := byte(0, mload(add(signature, 0x60)))
        }
        require(v == 27 || v == 28, "Invalid signature v value");
        address attestorAddr = ecrecover(encodeAttestation(attestation), v, r, s);
        uint256 i;
        for (i = 0; i < attestors.length; i++) {
            if (attestorAddr == attestors[i].attestorAddr) break;
        }
        require(i < attestors.length, "Invalid signature");
    }

    function encodeAttestation(Attestation calldata attestation) public pure returns (bytes32) {
        bytes memory encodeData = abi.encodePacked(
            attestation.recipient,
            encodeRequest(attestation.request),
            encodeResponse(attestation.reponseResolve),
            attestation.data,
            attestation.attConditions,
            attestation.timestamp,
            attestation.additionParams
        );
        return keccak256(encodeData);
    }

    function encodeRequest(AttNetworkRequest calldata request) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(request.url, request.header, request.method, request.body));
    }

    function encodeResponse(AttNetworkResponseResolve[] calldata reponse) public pure returns (bytes32) {
        bytes memory encodeData;
        for (uint256 i = 0; i < reponse.length; i++) {
            encodeData = abi.encodePacked(encodeData, reponse[i].keyName, reponse[i].parseType, reponse[i].parsePath);
        }
        return keccak256(encodeData);
    }
}
