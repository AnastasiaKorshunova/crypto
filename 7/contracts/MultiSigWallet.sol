// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";

/// @title MultiSigWallet — corporate treasury with a "four-eyes" approval matrix and an audit trail
/// @notice Company policy: no money leaves the treasury on a single person's decision.
///
///   Roles
///     - Employee:   prepares and checks payments (maker / checker);
///     - Manager:    stands in for an absent employee and must sign large or sensitive operations;
///     - Compliance: an automated screening service (e.g. sanctions check). It never signs or pays —
///                   it only records the result of its check (pass / fail + hash of its report).
///
///   Approval matrix, checked on execution (signatures counted from CURRENT members only):
///     1. At least REQUIRED_APPROVALS (2) different signatures;
///     2. at least one of them from an Employee -> a manager can never act alone;
///     3. a Manager signature for "sensitive" operations: native payments above `largePaymentLimit`,
///        any contract call (token payouts, fiat releases, DeFi), any change of the wallet itself.
///
///   Proof of process (active when the team has at least one Compliance member):
///     - documents (invoice, contract, screening report…) are attached as SHA-256 hashes;
///     - nobody can sign a transaction until Compliance has recorded a PASSED check for it;
///     - execution also requires the check to be PASSED (a later FAILED re-check blocks it).
///     The on-chain events form a tamper-proof, time-stamped trail: documents -> check -> signatures -> execution.
///
///   Typical flows:
///     routine payment      : employee A submits, employee B confirms                    -> execute
///     employee on vacation : employee A submits, manager confirms                       -> execute
///     large payment        : A submits, B confirms -> REFUSED; manager confirms          -> execute
///     fiat bank payment    : execute calls releaseFiatPayment(orderHash) -> event for the bank integration
///
///   Upgradeability (UUPS, ERC-1967): users talk to MultiSigProxy, which holds all state and delegates to
///   this implementation. The upgrade function lives here and `_authorizeUpgrade` is `onlyWallet`:
///   a new version can only be installed by an approved multi-sig transaction to the wallet itself
///   (treated as sensitive -> employee + manager, plus a passed compliance check when the service is on).
///   There is no admin key: neither the deployer nor any single member can swap the logic.
contract MultiSigWallet is Initializable, UUPSUpgradeable {
    // ------------------------------------------------------------------ types

    enum Role {
        None,
        Employee,
        Manager,
        Compliance
    }

    enum CheckStatus {
        None,
        Passed,
        Failed
    }

    struct Transaction {
        address to; // recipient or contract to call
        uint256 value; // native coin amount (wei)
        bytes data; // calldata (empty for a plain transfer)
        bool executed; // true once executed successfully
        address proposer; // member who submitted it
    }

    struct Document {
        bytes32 sha256Hash; // SHA-256 of the file (the file itself stays off-chain)
        string docType; // "invoice", "contract", "sanctions-report", ...
        address addedBy;
        uint64 addedAt; // block timestamp
    }

    struct ComplianceCheck {
        CheckStatus status;
        bytes32 reportHash; // SHA-256 of the screening report
        address checkedBy;
        uint64 checkedAt;
    }

    /// @notice Snapshot of where a transaction stands against the approval matrix.
    struct ApprovalStatus {
        uint256 total; // signatures from current employees/managers
        uint256 employees;
        uint256 managers;
        bool managerRequired; // large / sensitive operation?
        bool complianceOk; // check passed, or no compliance service in the team
        bool ready; // can it be executed now?
    }

    // ------------------------------------------------------------------ storage

    uint256 public constant REQUIRED_APPROVALS = 2;

    address[] private _members;
    mapping(address => Role) public roleOf;
    uint256 public employeeCount;
    uint256 public managerCount;
    uint256 public complianceCount;

    /// @notice Native-coin payments strictly above this amount need a manager's signature.
    uint256 public largePaymentLimit;

    Transaction[] private _transactions;
    mapping(uint256 => mapping(address => bool)) public isConfirmed;
    mapping(uint256 => Document[]) private _documents;
    mapping(uint256 => ComplianceCheck) private _checks;

    uint256 private _locked; // reentrancy lock for executeTransaction (0/1 = free, 2 = locked)

    /// @dev Reserved slots so future versions can add state variables safely.
    uint256[40] private __gap;

    // ------------------------------------------------------------------ events

    event Deposit(address indexed sender, uint256 amount, uint256 balance);
    event SubmitTransaction(address indexed owner, uint256 indexed txId, address indexed to, uint256 value, bytes data);
    event ConfirmTransaction(address indexed owner, uint256 indexed txId);
    event RevokeConfirmation(address indexed owner, uint256 indexed txId);
    event ExecuteTransaction(address indexed owner, uint256 indexed txId);
    event DocumentAttached(uint256 indexed txId, bytes32 indexed sha256Hash, string docType, address indexed addedBy);
    event ComplianceChecked(uint256 indexed txId, CheckStatus status, bytes32 reportHash, address indexed checkedBy);
    event FiatPaymentReleased(bytes32 indexed orderHash);
    event OwnerAdded(address indexed owner, Role role);
    event OwnerRemoved(address indexed owner, Role role);
    event LargePaymentLimitChanged(uint256 limit);

    // ------------------------------------------------------------------ errors

    error InvalidMember(address account);
    error InvalidRole();
    error DuplicateMember(address account);
    error PolicyViolation(string reason);
    error InvalidTarget();
    error InvalidHash();
    error NotOwner(address caller); // not a signer (employee / manager)
    error NotCompliance(address caller);
    error NotWallet(address caller);
    error TxDoesNotExist(uint256 txId);
    error TxAlreadyExecuted(uint256 txId);
    error TxAlreadyConfirmed(uint256 txId, address owner);
    error TxNotConfirmed(uint256 txId, address owner);
    error ComplianceCheckRequired(uint256 txId, CheckStatus status);
    error NotEnoughConfirmations(uint256 txId, uint256 have, uint256 need);
    error EmployeeApprovalRequired(uint256 txId);
    error ManagerApprovalRequired(uint256 txId);
    error ExecutionFailed(uint256 txId, bytes reason);
    error Reentrancy();

    // ------------------------------------------------------------------ modifiers

    /// @dev Signers are employees and managers. The compliance service can never sign or pay.
    modifier onlyOwner() {
        Role r = roleOf[msg.sender];
        if (r != Role.Employee && r != Role.Manager) revert NotOwner(msg.sender);
        _;
    }

    modifier onlyCompliance() {
        if (roleOf[msg.sender] != Role.Compliance) revert NotCompliance(msg.sender);
        _;
    }

    modifier onlyWallet() {
        if (msg.sender != address(this)) revert NotWallet(msg.sender);
        _;
    }

    modifier txExists(uint256 txId) {
        if (txId >= _transactions.length) revert TxDoesNotExist(txId);
        _;
    }

    modifier notExecuted(uint256 txId) {
        if (_transactions[txId].executed) revert TxAlreadyExecuted(txId);
        _;
    }

    modifier nonReentrant() {
        if (_locked == 2) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }

    // ------------------------------------------------------------------ initialization (proxy)

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers(); // the implementation itself can never be initialized or used
    }

    /// @notice Called once, by the proxy's constructor.
    /// @param employees_  initial employees (at least 1)
    /// @param managers_   initial managers (at least 1)
    /// @param compliance_ compliance services (may be empty: then no screening is required)
    /// @param limit_      native-coin amount above which a manager must sign
    function initialize(address[] calldata employees_, address[] calldata managers_, address[] calldata compliance_, uint256 limit_)
        external
        initializer
    {
        for (uint256 i = 0; i < employees_.length; i++) _addMember(employees_[i], Role.Employee);
        for (uint256 i = 0; i < managers_.length; i++) _addMember(managers_[i], Role.Manager);
        for (uint256 i = 0; i < compliance_.length; i++) _addMember(compliance_[i], Role.Compliance);
        _checkPolicy();
        largePaymentLimit = limit_;
        emit LargePaymentLimitChanged(limit_);
    }

    receive() external payable {
        emit Deposit(msg.sender, msg.value, address(this).balance);
    }

    // ------------------------------------------------------------------ transaction lifecycle

    /// @notice Propose a transaction. Without a compliance service the proposer's signature counts at once;
    ///         with one, the proposer signs later (after the check) via confirmTransaction.
    function submitTransaction(address to, uint256 value, bytes calldata data)
        external
        onlyOwner
        returns (uint256 txId)
    {
        if (to == address(0)) revert InvalidTarget();
        txId = _transactions.length;
        _transactions.push(Transaction({to: to, value: value, data: data, executed: false, proposer: msg.sender}));
        emit SubmitTransaction(msg.sender, txId, to, value, data);

        if (complianceCount == 0) {
            isConfirmed[txId][msg.sender] = true;
            emit ConfirmTransaction(msg.sender, txId);
        }
    }

    /// @notice Attach a supporting document (only its SHA-256 hash is stored).
    function attachDocument(uint256 txId, bytes32 sha256Hash, string calldata docType)
        external
        onlyOwner
        txExists(txId)
        notExecuted(txId)
    {
        if (sha256Hash == bytes32(0)) revert InvalidHash();
        _documents[txId].push(Document(sha256Hash, docType, msg.sender, uint64(block.timestamp)));
        emit DocumentAttached(txId, sha256Hash, docType, msg.sender);
    }

    /// @notice Compliance service records the result of its screening. A new result replaces the old one.
    function recordComplianceCheck(uint256 txId, bytes32 reportHash, bool passed)
        external
        onlyCompliance
        txExists(txId)
        notExecuted(txId)
    {
        if (reportHash == bytes32(0)) revert InvalidHash();
        CheckStatus s = passed ? CheckStatus.Passed : CheckStatus.Failed;
        _checks[txId] = ComplianceCheck(s, reportHash, msg.sender, uint64(block.timestamp));
        emit ComplianceChecked(txId, s, reportHash, msg.sender);
    }

    function confirmTransaction(uint256 txId) external onlyOwner txExists(txId) notExecuted(txId) {
        _requireCompliance(txId);
        if (isConfirmed[txId][msg.sender]) revert TxAlreadyConfirmed(txId, msg.sender);
        isConfirmed[txId][msg.sender] = true;
        emit ConfirmTransaction(msg.sender, txId);
    }

    function revokeConfirmation(uint256 txId) external onlyOwner txExists(txId) notExecuted(txId) {
        if (!isConfirmed[txId][msg.sender]) revert TxNotConfirmed(txId, msg.sender);
        isConfirmed[txId][msg.sender] = false;
        emit RevokeConfirmation(msg.sender, txId);
    }

    /// @notice Execute once the approval matrix (and the compliance check, if required) is satisfied.
    function executeTransaction(uint256 txId)
        external
        onlyOwner
        txExists(txId)
        notExecuted(txId)
        nonReentrant
    {
        _requireCompliance(txId);
        ApprovalStatus memory s = getApprovalStatus(txId);
        if (s.total < REQUIRED_APPROVALS) revert NotEnoughConfirmations(txId, s.total, REQUIRED_APPROVALS);
        if (s.employees == 0) revert EmployeeApprovalRequired(txId);
        if (s.managerRequired && s.managers == 0) revert ManagerApprovalRequired(txId);

        Transaction storage t = _transactions[txId];
        t.executed = true; // Checks-Effects-Interactions

        (bool ok, bytes memory reason) = t.to.call{value: t.value}(t.data);
        if (!ok) revert ExecutionFailed(txId, reason);

        emit ExecuteTransaction(msg.sender, txId);
    }

    // ------------------------------------------------------------------ actions only via approved tx

    /// @notice Off-chain (bank) payment released by the approval process. No coins move: the event is the
    ///         instruction for the bank integration, which finds the order in the ERP by its fingerprint.
    ///         `orderHash` = SHA-256 of the payment-order PDF. Deliberately no amount, IBAN or order number on-chain:
    ///         a public chain would leak them, and short numbers are easy to brute-force even if hashed.
    function releaseFiatPayment(bytes32 orderHash) external onlyWallet {
        if (orderHash == bytes32(0)) revert InvalidHash();
        emit FiatPaymentReleased(orderHash);
    }

    function addOwner(address account, Role role) external onlyWallet {
        _addMember(account, role);
    }

    function removeOwner(address account) external onlyWallet {
        Role role = roleOf[account];
        if (role == Role.None) revert InvalidMember(account);

        roleOf[account] = Role.None;
        if (role == Role.Employee) employeeCount--;
        else if (role == Role.Manager) managerCount--;
        else complianceCount--;

        uint256 last = _members.length - 1;
        for (uint256 i = 0; i <= last; i++) {
            if (_members[i] == account) {
                _members[i] = _members[last];
                _members.pop();
                break;
            }
        }
        _checkPolicy();
        emit OwnerRemoved(account, role);
    }

    function setLargePaymentLimit(uint256 limit) external onlyWallet {
        largePaymentLimit = limit;
        emit LargePaymentLimitChanged(limit);
    }

    /// @dev UUPS hook: only an approved multi-sig transaction (msg.sender == the proxy itself) may upgrade.
    function _authorizeUpgrade(address) internal override onlyWallet {}

    // ------------------------------------------------------------------ views

    /// @notice Version of the logic currently behind the proxy.
    function version() external pure virtual returns (string memory) {
        return "1.0.0";
    }

    function isOwner(address account) external view returns (bool) {
        return roleOf[account] != Role.None;
    }

    function getOwners() external view returns (address[] memory) {
        return _members;
    }

    function getTransactionCount() external view returns (uint256) {
        return _transactions.length;
    }

    function getTransaction(uint256 txId)
        external
        view
        txExists(txId)
        returns (address to, uint256 value, bytes memory data, bool executed, address proposer, uint256 numConfirmations)
    {
        Transaction storage t = _transactions[txId];
        return (t.to, t.value, t.data, t.executed, t.proposer, getApprovalStatus(txId).total);
    }

    function getDocuments(uint256 txId) external view txExists(txId) returns (Document[] memory) {
        return _documents[txId];
    }

    function getComplianceCheck(uint256 txId) external view txExists(txId) returns (ComplianceCheck memory) {
        return _checks[txId];
    }

    /// @notice Large or sensitive operations need a manager: payments above the limit,
    ///         any contract call (tokens, fiat releases, DeFi) and any change of the wallet itself.
    function requiresManager(uint256 txId) public view txExists(txId) returns (bool) {
        Transaction storage t = _transactions[txId];
        return t.to == address(this) || t.data.length > 0 || t.value > largePaymentLimit;
    }

    function getApprovalStatus(uint256 txId) public view txExists(txId) returns (ApprovalStatus memory s) {
        for (uint256 i = 0; i < _members.length; i++) {
            address m = _members[i];
            if (!isConfirmed[txId][m]) continue;
            Role r = roleOf[m];
            if (r == Role.Employee) s.employees++;
            else if (r == Role.Manager) s.managers++;
        }
        s.total = s.employees + s.managers;
        s.managerRequired = requiresManager(txId);
        s.complianceOk = complianceCount == 0 || _checks[txId].status == CheckStatus.Passed;
        s.ready = !_transactions[txId].executed && s.complianceOk && s.total >= REQUIRED_APPROVALS
            && s.employees > 0 && (!s.managerRequired || s.managers > 0);
    }

    function getConfirmations(uint256 txId) external view txExists(txId) returns (address[] memory result) {
        address[] memory tmp = new address[](_members.length);
        uint256 n;
        for (uint256 i = 0; i < _members.length; i++) {
            if (isConfirmed[txId][_members[i]]) tmp[n++] = _members[i];
        }
        result = new address[](n);
        for (uint256 i = 0; i < n; i++) result[i] = tmp[i];
    }

    // ------------------------------------------------------------------ internal

    function _requireCompliance(uint256 txId) private view {
        if (complianceCount == 0) return;
        CheckStatus s = _checks[txId].status;
        if (s != CheckStatus.Passed) revert ComplianceCheckRequired(txId, s);
    }

    function _addMember(address account, Role role) private {
        if (account == address(0) || account == address(this)) revert InvalidMember(account);
        if (role == Role.None) revert InvalidRole();
        if (roleOf[account] != Role.None) revert DuplicateMember(account);
        roleOf[account] = role;
        _members.push(account);
        if (role == Role.Employee) employeeCount++;
        else if (role == Role.Manager) managerCount++;
        else complianceCount++;
        emit OwnerAdded(account, role);
    }

    /// @dev The matrix must stay satisfiable: at least one employee and one manager
    ///      (which also guarantees two signers for REQUIRED_APPROVALS = 2).
    function _checkPolicy() private view {
        if (employeeCount == 0) revert PolicyViolation("at least one employee required");
        if (managerCount == 0) revert PolicyViolation("at least one manager required");
    }
}
