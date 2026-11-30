// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import "@openzeppelin/contracts-upgradeable/token/ERC20/ERC20Upgradeable.sol";
import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";

/// @title MyToken V1 — logic (implementation) contract
/// @notice Same token as Assignment 5 (MyToken / MTK, owner-only mint), rewritten
///         for use behind a UUPS proxy:
///         - the constructor is replaced by `initialize()` (runs once, in the proxy's storage);
///         - `_authorizeUpgrade` restricts upgrades to the owner.
contract MyTokenV1 is Initializable, ERC20Upgradeable, OwnableUpgradeable, UUPSUpgradeable {
    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        // Lock the implementation itself so nobody can initialize/own it directly.
        _disableInitializers();
    }

    /// @notice Called once through the proxy, replacing the old constructor.
    function initialize(address initialOwner, uint256 initialSupply) public initializer {
        __ERC20_init("MyToken", "MTK");
        __Ownable_init(initialOwner);
        _mint(initialOwner, initialSupply);
    }

    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }

    /// @dev Only the owner may switch the proxy to a new implementation.
    function _authorizeUpgrade(address newImplementation) internal override onlyOwner {}
}
