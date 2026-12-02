// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev Test helper: refuses payments, so a multi-sig payout to it must fail.
contract RevertingReceiver {
    receive() external payable {
        revert("no thanks");
    }
}
