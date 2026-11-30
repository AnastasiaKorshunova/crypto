// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import "@openzeppelin/contracts-upgradeable/token/ERC20/ERC20Upgradeable.sol";
import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";

/// @title MyToken V2 — upgraded logic contract
/// @notice Storage layout is identical to V1:
///         - same parent contracts in the same order
///           (Initializable, ERC20Upgradeable, OwnableUpgradeable, UUPSUpgradeable);
///         - no new state variables were added, and none were removed or reordered.
///         OpenZeppelin v5 keeps each parent's state in its own ERC-7201 namespaced slot,
///         so balances, allowances, totalSupply and owner stored in the proxy stay valid.
///         The only change is the new `version()` function.
contract MyTokenV2 is Initializable, ERC20Upgradeable, OwnableUpgradeable, UUPSUpgradeable {
    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    /// @notice Kept for layout/ABI compatibility. The proxy is already initialized,
    ///         so this can never run again through it.
    function initialize(address initialOwner, uint256 initialSupply) public initializer {
        __ERC20_init("MyToken", "MTK");
        __Ownable_init(initialOwner);
        _mint(initialOwner, initialSupply);
    }

    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }

    /// @notice NEW in V2.
    function version() public pure returns (string memory) {
        return "V2";
    }

    function _authorizeUpgrade(address newImplementation) internal override onlyOwner {}
}
