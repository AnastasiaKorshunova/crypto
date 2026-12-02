// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MultiSigWallet} from "./MultiSigWallet.sol";

/// @title MultiSigWalletV2
/// @notice Demo upgrade installed through the multi-sig itself. No new storage (layout unchanged);
///         adds a "work queue" view for the team: which proposals are still open.
contract MultiSigWalletV2 is MultiSigWallet {
    function version() external pure override returns (string memory) {
        return "2.0.0";
    }

    /// @notice Ids of all proposals that are not executed yet.
    function getPendingTransactionIds() external view returns (uint256[] memory ids) {
        uint256 n = this.getTransactionCount();
        uint256[] memory tmp = new uint256[](n);
        uint256 k;
        for (uint256 i = 0; i < n; i++) {
            (,,, bool executed,,) = this.getTransaction(i);
            if (!executed) tmp[k++] = i;
        }
        ids = new uint256[](k);
        for (uint256 i = 0; i < k; i++) ids[i] = tmp[i];
    }
}
