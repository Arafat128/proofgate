// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPrimusZKTLS, Attestation} from "./interfaces/IPrimusZKTLS.sol";
import {JsonLite} from "./libraries/JsonLite.sol";

/// @title ProofGate
/// @notice Proof-based allowlists. A campaign is a set of rules; each rule is a Primus zkTLS
/// attestation "shape" the claimer must present from their own session. A wallet that proves
/// every rule is recorded as eligible. Only pass/fail-style fields ever land on-chain.
///
/// On-chain checks per claim (all in `claim`):
///  1. `IPrimusZKTLS.verifyAttestation` — attestor signatures valid (reverts otherwise).
///  2. `attestation.recipient == msg.sender` — the proof was requested for this wallet.
///  3. Freshness — attestation timestamp within `maxAge` (and not from the future).
///  4. Template allowlist — keccak "fingerprint" of (url, method, response resolves) must equal the
///     rule's fingerprint. (The Primus attestation carries no template id, so the request shape is
///     what identifies the template.)
///  5. Optional: `attConditions` string hash, and `data[passKey] == expected` (e.g. "true").
///  6. Anti-Sybil — a stable source-account identifier (`data[sourceKey]`, e.g. Binance userId or an
///     X user id, ideally SHA256-revealed) binds one source account to exactly one wallet per rule.
contract ProofGate {
    using JsonLite for string;

    /// @dev Primus attestation timestamps are Unix **milliseconds**; values below this are treated as seconds.
    uint256 private constant MS_THRESHOLD = 1e11;
    uint256 public constant MAX_RULES = 16;
    uint256 public constant MAX_AGE_LIMIT = 30 days;
    uint256 public constant FUTURE_SKEW = 5 minutes;

    struct Rule {
        bytes32 fingerprint; // see fingerprintOf
        bytes32 conditionsHash; // keccak256(bytes(attestation.attConditions)); 0 = not enforced
        string passKey; // key in attestation.data that must equal the expected value; "" = not enforced
        bytes32 passValueHash; // keccak256(bytes(expected)); 0 with a passKey set = key must merely exist
        string sourceKey; // key in attestation.data identifying the source account; "" = none
    }

    struct Campaign {
        address creator;
        uint64 startTime; // 0 = open immediately
        uint64 endTime; // 0 = no end
        uint32 maxAge; // seconds an attestation may be old
        bool closed;
        uint8 ruleCount;
        uint32 eligibleCount;
        bytes32 merkleRoot; // optional, published by creator for airdrop contracts
        string metadataURI;
    }

    IPrimusZKTLS public immutable verifier;
    uint256 public campaignCount;

    mapping(uint256 => Campaign) private _campaigns;
    mapping(uint256 => Rule[]) private _rules;
    mapping(uint256 => mapping(address => uint256)) public passedMask; // campaign => wallet => bitmask of proven rules
    mapping(uint256 => mapping(address => bool)) public isEligible;
    mapping(uint256 => address[]) private _eligible;
    /// sourceKey id => wallet that owns it. id = keccak256(campaignId, rule.fingerprint, value)
    mapping(bytes32 => address) public sourceOwner;
    /// campaign => wallet => ruleIndex => source id the wallet is bound to
    mapping(uint256 => mapping(address => mapping(uint8 => bytes32))) public walletSource;

    event CampaignCreated(uint256 indexed campaignId, address indexed creator, uint8 ruleCount, string metadataURI);
    event CampaignClosed(uint256 indexed campaignId);
    event CampaignWindowSet(uint256 indexed campaignId, uint64 startTime, uint64 endTime);
    event RuleProven(uint256 indexed campaignId, address indexed wallet, uint8 indexed ruleIndex, bytes32 sourceId);
    event Eligible(uint256 indexed campaignId, address indexed wallet);
    event MerkleRootPublished(uint256 indexed campaignId, bytes32 root);

    error NoSuchCampaign();
    error NotCreator();
    error BadRules();
    error BadParams();
    error NoSybilRule();
    error CampaignNotActive();
    error BadRuleIndex();
    error WrongRecipient();
    error StaleAttestation();
    error FutureAttestation();
    error TemplateNotAllowed();
    error ConditionsMismatch();
    error PassCheckFailed();
    error MissingSourceId();
    error SourceAlreadyClaimed();
    error WalletBoundToOtherSource();

    constructor(IPrimusZKTLS _verifier) {
        if (address(_verifier) == address(0)) revert BadParams();
        verifier = _verifier;
    }

    // ───────────────────────── campaigns ─────────────────────────

    function createCampaign(
        string calldata metadataURI,
        uint64 startTime,
        uint64 endTime,
        uint32 maxAge,
        Rule[] calldata rules
    ) external returns (uint256 id) {
        if (rules.length == 0 || rules.length > MAX_RULES) revert BadRules();
        if (maxAge == 0 || maxAge > MAX_AGE_LIMIT) revert BadParams();
        if (endTime != 0 && endTime <= startTime) revert BadParams();

        id = ++campaignCount;
        Campaign storage c = _campaigns[id];
        c.creator = msg.sender;
        c.startTime = startTime;
        c.endTime = endTime;
        c.maxAge = maxAge;
        c.ruleCount = uint8(rules.length);
        c.metadataURI = metadataURI;

        bool hasSybil;
        for (uint256 i = 0; i < rules.length; i++) {
            if (rules[i].fingerprint == bytes32(0)) revert BadRules();
            if (bytes(rules[i].sourceKey).length != 0) hasSybil = true;
            _rules[id].push(rules[i]);
        }
        if (!hasSybil) revert NoSybilRule();

        emit CampaignCreated(id, msg.sender, c.ruleCount, metadataURI);
    }

    function closeCampaign(uint256 campaignId) external {
        Campaign storage c = _mustCampaign(campaignId);
        if (msg.sender != c.creator) revert NotCreator();
        c.closed = true;
        emit CampaignClosed(campaignId);
    }

    /// @notice Creator can open a scheduled list early, change the window, or end it (endTime = now).
    ///         A closed campaign cannot be reopened this way.
    function setCampaignWindow(uint256 campaignId, uint64 startTime, uint64 endTime) external {
        Campaign storage c = _mustCampaign(campaignId);
        if (msg.sender != c.creator) revert NotCreator();
        if (c.closed) revert CampaignNotActive();
        if (endTime != 0 && endTime < (startTime == 0 ? uint64(block.timestamp) : startTime)) revert BadParams();
        if (endTime != 0 && startTime != 0 && endTime <= startTime) revert BadParams();
        c.startTime = startTime;
        c.endTime = endTime;
        emit CampaignWindowSet(campaignId, startTime, endTime);
    }

    /// @notice Creator publishes an off-chain Merkle root of the eligible set (OpenZeppelin StandardMerkleTree of ["address"]).
    function publishMerkleRoot(uint256 campaignId, bytes32 root) external {
        Campaign storage c = _mustCampaign(campaignId);
        if (msg.sender != c.creator) revert NotCreator();
        c.merkleRoot = root;
        emit MerkleRootPublished(campaignId, root);
    }

    // ───────────────────────── claiming ─────────────────────────

    function claim(uint256 campaignId, uint8 ruleIndex, Attestation calldata att) external {
        Campaign storage c = _mustCampaign(campaignId);
        if (c.closed || block.timestamp < c.startTime || (c.endTime != 0 && block.timestamp > c.endTime)) {
            revert CampaignNotActive();
        }
        if (ruleIndex >= c.ruleCount) revert BadRuleIndex();
        Rule storage r = _rules[campaignId][ruleIndex];

        if (att.recipient != msg.sender) revert WrongRecipient();

        uint256 ts = att.timestamp;
        if (ts > MS_THRESHOLD) ts /= 1000;
        if (ts > block.timestamp + FUTURE_SKEW) revert FutureAttestation();
        if (block.timestamp > ts + c.maxAge) revert StaleAttestation();

        if (fingerprintOf(att) != r.fingerprint) revert TemplateNotAllowed();
        if (r.conditionsHash != bytes32(0) && keccak256(bytes(att.attConditions)) != r.conditionsHash) {
            revert ConditionsMismatch();
        }

        // Primus signature check — reverts if invalid.
        verifier.verifyAttestation(att);

        if (bytes(r.passKey).length != 0) {
            (bool ok, bytes memory v) = att.data.get(r.passKey);
            if (!ok) revert PassCheckFailed();
            if (r.passValueHash != bytes32(0) && keccak256(v) != r.passValueHash) revert PassCheckFailed();
        }

        bytes32 sourceId;
        if (bytes(r.sourceKey).length != 0) {
            (bool ok, bytes memory sv) = att.data.get(r.sourceKey);
            if (!ok || sv.length == 0) revert MissingSourceId();
            sourceId = keccak256(abi.encode(campaignId, r.fingerprint, sv));

            address owner_ = sourceOwner[sourceId];
            if (owner_ != address(0) && owner_ != msg.sender) revert SourceAlreadyClaimed();
            bytes32 bound = walletSource[campaignId][msg.sender][ruleIndex];
            if (bound != bytes32(0) && bound != sourceId) revert WalletBoundToOtherSource();
            sourceOwner[sourceId] = msg.sender;
            walletSource[campaignId][msg.sender][ruleIndex] = sourceId;
        }

        uint256 mask = passedMask[campaignId][msg.sender] | (uint256(1) << ruleIndex);
        passedMask[campaignId][msg.sender] = mask;
        emit RuleProven(campaignId, msg.sender, ruleIndex, sourceId);

        if (!isEligible[campaignId][msg.sender] && mask == (uint256(1) << c.ruleCount) - 1) {
            isEligible[campaignId][msg.sender] = true;
            _eligible[campaignId].push(msg.sender);
            c.eligibleCount++;
            emit Eligible(campaignId, msg.sender);
        }
    }

    // ───────────────────────── views ─────────────────────────

    /// @notice Identifies the request/template shape of an attestation. Mirrored off-chain in server/src/fingerprint.ts.
    function fingerprintOf(Attestation calldata att) public pure returns (bytes32) {
        bytes32 h;
        for (uint256 i = 0; i < att.reponseResolve.length; i++) {
            h = keccak256(
                abi.encode(
                    h,
                    keccak256(bytes(att.reponseResolve[i].keyName)),
                    keccak256(bytes(att.reponseResolve[i].parseType)),
                    keccak256(bytes(att.reponseResolve[i].parsePath))
                )
            );
        }
        return keccak256(abi.encode(keccak256(bytes(att.request.url)), keccak256(bytes(att.request.method)), h));
    }

    function getCampaign(uint256 campaignId) external view returns (Campaign memory) {
        return _mustCampaign(campaignId);
    }

    function getRules(uint256 campaignId) external view returns (Rule[] memory) {
        _mustCampaign(campaignId);
        return _rules[campaignId];
    }

    function eligibleCount(uint256 campaignId) external view returns (uint256) {
        return _eligible[campaignId].length;
    }

    function eligibleSlice(uint256 campaignId, uint256 offset, uint256 limit) external view returns (address[] memory out) {
        address[] storage all = _eligible[campaignId];
        if (offset >= all.length) return new address[](0);
        uint256 end = offset + limit > all.length ? all.length : offset + limit;
        out = new address[](end - offset);
        for (uint256 i = offset; i < end; i++) {
            out[i - offset] = all[i];
        }
    }

    function _mustCampaign(uint256 campaignId) private view returns (Campaign storage c) {
        c = _campaigns[campaignId];
        if (c.creator == address(0)) revert NoSuchCampaign();
    }
}
