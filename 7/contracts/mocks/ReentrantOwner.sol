// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IMultiSig {
    function executeTransaction(uint256 txId) external;
}

/// @dev Test helper: a malicious owner contract that tries to re-enter executeTransaction
///      when it receives a payout. Records whether the re-entry was blocked.
contract ReentrantOwner {
    IMultiSig public wallet;
    uint256 public targetTx;
    bool public reentryBlocked;

    function setUp(address wallet_, uint256 targetTx_) external {
        wallet = IMultiSig(wallet_);
        targetTx = targetTx_;
    }

    receive() external payable {
        try wallet.executeTransaction(targetTx) {} catch {
            reentryBlocked = true;
        }
    }
}
