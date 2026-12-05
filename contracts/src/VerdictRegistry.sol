// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

contract VerdictRegistry {
    uint8 public constant UNPROVEN = 0;
    uint8 public constant ALLOW = 1;
    uint8 public constant BLOCK = 2;

    address public immutable owner;

    struct Record {
        uint8 verdict;
        uint64 expiresAt;
    }

    mapping(bytes32 sellerKey => Record) public records;

    error NotOwner();

    constructor() {
        owner = msg.sender;
    }

    function setVerdict(bytes32 sellerKey, uint8 verdict, uint64 expiresAt) external {
        if (msg.sender != owner) revert NotOwner();
        records[sellerKey] = Record({verdict: verdict, expiresAt: expiresAt});
    }

    function isAllowed(bytes32 sellerKey) external view returns (bool) {
        Record memory record = records[sellerKey];
        return record.verdict == ALLOW && block.timestamp < record.expiresAt;
    }
}
