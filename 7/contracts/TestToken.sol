// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Simple ERC-20 used to show that the multi-sig wallet can also pay out tokens.
contract TestToken is ERC20 {
    constructor(address holder, uint256 supply) ERC20("Treasury Test Token", "TTT") {
        _mint(holder, supply);
    }
}
