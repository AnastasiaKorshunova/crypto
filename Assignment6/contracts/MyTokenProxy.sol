// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";

/// @title MyToken proxy (UUPS / ERC-1967)
/// @notice This is the contract users and MetaMask talk to. It holds ALL the state
///         (balances, allowances, owner…) and forwards every call to the current
///         implementation with `delegatecall`, so the implementation's code runs
///         against the proxy's storage.
///
///         - The implementation address lives in the ERC-1967 slot
///           bytes32(uint256(keccak256("eip1967.proxy.implementation")) - 1).
///         - UUPS pattern: the upgrade function (`upgradeToAndCall`) is NOT in the proxy;
///           it is in the implementation (UUPSUpgradeable) and protected by
///           `_authorizeUpgrade` (onlyOwner). Calling it through the proxy rewrites the slot.
contract MyTokenProxy is ERC1967Proxy {
    /// @param implementation address of MyTokenV1 (logic contract)
    /// @param data           ABI-encoded `initialize(owner, initialSupply)` call, executed
    ///                       once in the proxy's context during deployment
    constructor(address implementation, bytes memory data) payable ERC1967Proxy(implementation, data) {}

    /// @notice Convenience getter for the current implementation (for screenshots / explorer).
    ///         Named so it can't clash with any token function.
    receive() external payable {
        revert("MyTokenProxy: no ETH");
    }

    function proxyImplementation() external view returns (address) {
        return _implementation();
    }
}
