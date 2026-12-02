// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";

/// @title MultiSigProxy (UUPS / ERC-1967)
/// @notice The permanent address of the treasury. It holds ALL the state (money, members, proposals,
///         signatures, documents) and forwards every call to the current implementation with
///         `delegatecall`. Native coins sent here are forwarded too, so the implementation's
///         `receive()` records the Deposit.
///         The upgrade function is in the implementation (UUPSUpgradeable) and is authorised only for
///         the wallet itself — i.e. only through an approved multi-sig transaction.
contract MultiSigProxy is ERC1967Proxy {
    /// @param implementation address of MultiSigWallet (logic contract)
    /// @param data           ABI-encoded `initialize(employees, managers, compliance, limit)`
    constructor(address implementation, bytes memory data) payable ERC1967Proxy(implementation, data) {}

    /// @notice Plain coin transfers are delegated too, so the implementation's receive() logs the Deposit.
    receive() external payable {
        _fallback();
    }

    /// @notice Current implementation (handy for the explorer and screenshots).
    function proxyImplementation() external view returns (address) {
        return _implementation();
    }
}
