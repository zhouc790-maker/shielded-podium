// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title PrivatePrizeBoard (Shielded Podium)
/// @notice Private prize leaderboard for games and AI-agent competitions.
/// @dev Two privacy halves:
///      1) Scores: commit–reveal. During a round only
///         keccak256(score, salt, player) is public; after the round the
///         player reveals and the contract verifies, so the ranking is
///         provable but nobody could copy or front-run a score.
///      2) Prizes: winners register only a HASH of their AnomaPay Pay
///         Address. The organizer pays prizes as shielded AnomaPay
///         transfers (amounts/recipients invisible on-chain) and anchors a
///         payout attestation hash here, so anyone can verify prizes were
///         paid according to the published tiers without seeing who got
///         what. This contract never custodies funds.
///      Suitable for BSC testnet (97) and opBNB testnet (5611).
contract PrivatePrizeBoard {
    struct Entry {
        bytes32 commitment;
        uint256 score;
        bool revealed;
        uint64 committedAt;
    }

    address public owner;
    uint256 public roundId;
    bool public revealOpen;

    // roundId => prize tiers in basis points of the pool, e.g. [5000,3000,2000]
    mapping(uint256 => uint16[]) public prizeTiersBps;
    // roundId => player => entry
    mapping(uint256 => mapping(address => Entry)) public entries;
    mapping(uint256 => address[]) private _players;
    // player => keccak256(payAddress) — the address itself stays off-chain
    mapping(address => bytes32) public payAddressHash;
    // roundId => attestation hash of the shielded payout batch
    mapping(uint256 => bytes32) public payoutAttestation;

    event RoundStarted(uint256 indexed roundId, uint16[] prizeTiersBps);
    event Committed(uint256 indexed roundId, address indexed player, bytes32 commitment);
    event RevealOpened(uint256 indexed roundId);
    event Revealed(uint256 indexed roundId, address indexed player, uint256 score);
    event PayAddressRegistered(address indexed player, bytes32 payAddressHash);
    event PayoutAttested(uint256 indexed roundId, bytes32 attestationHash);

    error NotOwner();
    error RevealNotOpen();
    error RevealAlreadyOpen();
    error AlreadyCommitted();
    error NoCommitment();
    error AlreadyRevealed();
    error BadReveal();
    error BadTiers();
    error AlreadyAttested();

    constructor(uint16[] memory tiersBps) {
        owner = msg.sender;
        roundId = 1;
        _setTiers(1, tiersBps);
        emit RoundStarted(1, tiersBps);
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    function _setTiers(uint256 round, uint16[] memory tiersBps) internal {
        uint256 sum;
        for (uint256 i = 0; i < tiersBps.length; i++) sum += tiersBps[i];
        if (tiersBps.length == 0 || sum != 10_000) revert BadTiers();
        prizeTiersBps[round] = tiersBps;
    }

    function tiersOf(uint256 round) external view returns (uint16[] memory) {
        return prizeTiersBps[round];
    }

    function commitmentFor(uint256 score, bytes32 salt, address player)
        public
        pure
        returns (bytes32)
    {
        return keccak256(abi.encodePacked(score, salt, player));
    }

    /// @notice Register (or rotate) the hash of your AnomaPay Pay Address.
    ///         Share the address itself with the organizer off-chain only.
    function registerPayAddressHash(bytes32 hash) external {
        payAddressHash[msg.sender] = hash;
        emit PayAddressRegistered(msg.sender, hash);
    }

    function commit(bytes32 commitment) external {
        Entry storage e = entries[roundId][msg.sender];
        if (e.commitment != bytes32(0)) revert AlreadyCommitted();
        e.commitment = commitment;
        e.committedAt = uint64(block.timestamp);
        _players[roundId].push(msg.sender);
        emit Committed(roundId, msg.sender, commitment);
    }

    function openReveal() external onlyOwner {
        if (revealOpen) revert RevealAlreadyOpen();
        revealOpen = true;
        emit RevealOpened(roundId);
    }

    function reveal(uint256 score, bytes32 salt) external {
        if (!revealOpen) revert RevealNotOpen();
        Entry storage e = entries[roundId][msg.sender];
        if (e.commitment == bytes32(0)) revert NoCommitment();
        if (e.revealed) revert AlreadyRevealed();
        if (commitmentFor(score, salt, msg.sender) != e.commitment) revert BadReveal();
        e.score = score;
        e.revealed = true;
        emit Revealed(roundId, msg.sender, score);
    }

    /// @notice Anchor proof that shielded prizes were paid for a round.
    /// @dev attestationHash = keccak256 over the payout batch details
    ///      (round, tier amounts, AnomaPay tx hash) kept by the organizer;
    ///      winners can recompute it from their own receipt to verify.
    function attestPayout(uint256 round, bytes32 attestationHash) external onlyOwner {
        if (payoutAttestation[round] != bytes32(0)) revert AlreadyAttested();
        payoutAttestation[round] = attestationHash;
        emit PayoutAttested(round, attestationHash);
    }

    function nextRound(uint16[] memory tiersBps) external onlyOwner {
        roundId += 1;
        revealOpen = false;
        _setTiers(roundId, tiersBps);
        emit RoundStarted(roundId, tiersBps);
    }

    function playersOf(uint256 round) external view returns (address[] memory) {
        return _players[round];
    }

    function verifiedScore(uint256 round, address player) external view returns (uint256) {
        Entry storage e = entries[round][player];
        return e.revealed ? e.score : 0;
    }
}
