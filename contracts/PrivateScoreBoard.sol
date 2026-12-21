// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title PrivateScoreBoard
/// @notice Commit–reveal leaderboard for games and AI agents on BNB Chain.
/// @dev Players first publish only a hash commitment of (score, salt, player),
///      so nobody can copy or front-run a score while a round is live.
///      After the round ends they reveal score+salt; the contract verifies the
///      commitment and records the verified score. Scores stay private until
///      reveal, yet the final ranking is fully verifiable on-chain.
///      This is a minimal, dependency-free example suitable for opBNB testnet
///      (chain id 5611) and BSC testnet (chain id 97).
contract PrivateScoreBoard {
    struct Entry {
        bytes32 commitment; // keccak256(abi.encodePacked(score, salt, player))
        uint256 score;      // 0 until revealed
        bool revealed;
        uint64 committedAt;
    }

    address public owner;
    uint256 public roundId;
    bool public revealOpen;

    // roundId => player => entry
    mapping(uint256 => mapping(address => Entry)) public entries;
    // roundId => list of players who committed (for ranking reads)
    mapping(uint256 => address[]) private _players;

    event Committed(uint256 indexed roundId, address indexed player, bytes32 commitment);
    event Revealed(uint256 indexed roundId, address indexed player, uint256 score);
    event RevealOpened(uint256 indexed roundId);
    event RoundStarted(uint256 indexed roundId);

    error NotOwner();
    error RevealNotOpen();
    error RevealAlreadyOpen();
    error AlreadyCommitted();
    error NoCommitment();
    error AlreadyRevealed();
    error BadReveal();

    constructor() {
        owner = msg.sender;
        roundId = 1;
        emit RoundStarted(roundId);
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @notice Compute the commitment off-chain the same way:
    ///         keccak256(abi.encodePacked(uint256 score, bytes32 salt, address player))
    function commitmentFor(uint256 score, bytes32 salt, address player)
        public
        pure
        returns (bytes32)
    {
        return keccak256(abi.encodePacked(score, salt, player));
    }

    /// @notice Publish a score commitment for the current round.
    function commit(bytes32 commitment) external {
        Entry storage e = entries[roundId][msg.sender];
        if (e.commitment != bytes32(0)) revert AlreadyCommitted();
        e.commitment = commitment;
        e.committedAt = uint64(block.timestamp);
        _players[roundId].push(msg.sender);
        emit Committed(roundId, msg.sender, commitment);
    }

    /// @notice Owner opens the reveal phase (e.g. when the game round ends).
    function openReveal() external onlyOwner {
        if (revealOpen) revert RevealAlreadyOpen();
        revealOpen = true;
        emit RevealOpened(roundId);
    }

    /// @notice Reveal score+salt; verified against the earlier commitment.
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

    /// @notice Start a fresh round; previous rounds stay readable forever.
    function nextRound() external onlyOwner {
        roundId += 1;
        revealOpen = false;
        emit RoundStarted(roundId);
    }

    function playersOf(uint256 round) external view returns (address[] memory) {
        return _players[round];
    }

    /// @notice Verified score of a player in a round (0 if unrevealed).
    function verifiedScore(uint256 round, address player) external view returns (uint256) {
        Entry storage e = entries[round][player];
        return e.revealed ? e.score : 0;
    }
}
