# Assignment 7 — Corporate Multi-Signature Treasury (Cronos Testnet)

A multi-signature wallet that encodes a company's payment policy: **no money moves on one person's
decision**. Employees prepare and check payments, a manager covers vacations and must sign large or
sensitive operations, and an external compliance (sanctions-screening) service must clear a payment
before anyone can sign it. Every step — documents, check, signatures, execution — is an on-chain event,
forming a tamper-proof audit trail. The logic sits behind a **UUPS proxy whose upgrades are governed by the
multi-sig itself** — there is no admin key.

Business documentation (report with screenshots): `REPORT_Assignment7_Anastasia_Korshunova_JA23LR.pdf`.
Screenshots of every step: `Screens/`.

## Deployed on Cronos Testnet (chainId 338)

| What | Address |
|---|---|
| Treasury (MultiSigProxy — permanent address, holds funds and state) | [0x5A1847A4185E7d854086BD933f37c6B62a8E93A3](https://explorer.cronos.org/testnet/address/0x5A1847A4185E7d854086BD933f37c6B62a8E93A3) |
| Logic v1 (MultiSigWallet implementation) | [0xD0fEe1710C19590A732f2c96D6D7a2a788a6C175](https://explorer.cronos.org/testnet/address/0xD0fEe1710C19590A732f2c96D6D7a2a788a6C175) |
| Company token MTK (from assignment 6), 10 000 MTK in the treasury | [0xaFF406f2ad0D014ff60981A5bA79F09Bb752513b](https://explorer.cronos.org/testnet/address/0xaFF406f2ad0D014ff60981A5bA79F09Bb752513b) |
| Director (manager, deployer) | `0x71f39e36951d4E28531E5b218c8ebf20Bd8B2801` |
| Employee 1 / Employee 2 | `0xB90919949f72DE7F620BEea839D3E65ddD356e1A` / `0x6B35c7692A78f22059fe3d71d92f964D3C2296a4` |
| Screening service (compliance bot) | `0x6Ba83a6Bfd509Cf1c6cE0f105319036344eB60d8` |

What was run on the testnet (all transactions are on the treasury's explorer page; hashes in
`deployments/cronosTestnet.json`):

| # | Proposal | Result |
|---|---|---|
| 0 | 1 TCRO, routine | screening PASS, signed by both employees; execution reverted with `ExecutionFailed` (treasury empty) and stayed pending — rollback works |
| 1 | 5 TCRO, above the 2 TCRO limit | screening PASS, two employees → still "needs manager"; director signed → **executed** |
| 2 | 0.1 TCRO, routine | screening PASS, two employees → **executed** |
| 3 | Bank (fiat) payment, invoice of a sanctioned party | screening **FAIL** → blocked, nobody can sign |
| 4 | 1 TCRO, no invoice attached | never screened → cannot be signed |

The UUPS upgrade to v2 is covered by tests (not run on the testnet).

## Layout

| Path | What |
|---|---|
| `contracts/MultiSigWallet.sol` | Treasury logic v1 (UUPS implementation, `initialize` instead of a constructor) |
| `contracts/MultiSigProxy.sol` | ERC-1967 proxy — the treasury's permanent address, holds all state and funds |
| `contracts/MultiSigWalletV2.sol` | Demo upgrade: `version() = 2.0.0` + `getPendingTransactionIds()`, same storage layout |
| `contracts/TestToken.sol` | ERC-20 (TTT) minted to the treasury, to demo token payouts |
| `contracts/mocks/*` | Test helpers: a receiver that rejects payments, a malicious re-entrant member |
| `test/MultiSigWallet.ts` | 48 unit tests through the proxy, Allure labels, `@smoke` / `@critical` tags |
| `scripts/1-deploy.ts` | Implementation + proxy (initialised in one tx), token, compliance service key, funding |
| `scripts/2-compliance.ts` | Connector for the external screening provider: finds the proposal by its invoice hash, records PASS/FAIL + report hash |
| `scripts/3-manager-sign.ts` | The manager (deployer key) signs: `TX=1,2` or every proposal that still needs the manager |
| `scripts/4-status.ts` | Implementation/version, members, balances, every proposal with signatures, check and documents |
| `scripts/5-try-execute.ts` | Sends a not-yet-allowed execution on-chain to record the refusal as evidence |
| `scripts/6-upgrade.ts` | Deploys V2, proposes `upgradeToAndCall(V2)`, attaches change request, records code review, manager signs |
| `documents/`, `compliance/` | Demo PDFs (invoices, payment order, change request, screening & review reports) + provider verdicts |
| `web/index.html` | Web UI (MetaMask): prepare, attach documents, sign, revoke, execute, audit trail, verify a file |
| `run-tests.sh` | smoke, critical, full suite → `allure-reports/<suite>/index.html` |

## Contract design

Roles: `Employee`, `Manager`, `Compliance` (`roleOf`). The compliance service can never sign or pay.
The deployer is simply a member (in the demo: the manager) — deploying gives no special rights.

Approval matrix, checked at execution (signatures counted from **current** members only):

| Operation | Required |
|---|---|
| Any payment | ≥ 2 signatures (`REQUIRED_APPROVALS`), ≥ 1 from an employee |
| Native payment above `largePaymentLimit`, any contract call (tokens, fiat release), any change to the wallet | + a manager signature |
| With a compliance service in the team | check `Passed` before any signature **and** at execution |

Lifecycle:

```
submitTransaction ─► attachDocument* ─► recordComplianceCheck (service) ─► confirmTransaction (signers)
                                                                              │   ▲
                                                                              ▼   │ revokeConfirmation
                                                                    executeTransaction (any signer)
```

- `submitTransaction` auto-signs for the proposer only when there is no compliance service.
- `attachDocument(txId, sha256, type)` stores the SHA-256 of a PDF (the file stays off-chain).
- `recordComplianceCheck(txId, reportHash, passed)` — only the `Compliance` role; a later FAILED re-check blocks execution.
- `releaseFiatPayment(orderHash)` — called through an approved transaction; emits `FiatPaymentReleased(orderHash)`
  for a bank integration (no coins move). Needs a manager like any contract call.
- `addOwner(account, role)`, `removeOwner`, `setLargePaymentLimit` — `onlyWallet`, i.e. only via an approved
  transaction (manager + employee). Removing the last employee or manager is refused (`PolicyViolation`).
- Upgrades (UUPS / ERC-1967): `MultiSigProxy` keeps state and funds; `upgradeToAndCall` lives in the
  implementation and `_authorizeUpgrade` is `onlyWallet`, so an upgrade is a normal proposal to the wallet itself
  (sensitive → employee + manager, plus a passed check when the compliance service is on). The implementation's
  constructor calls `_disableInitializers()`; `initialize` runs once inside the proxy deployment; a `__gap` reserves
  storage for future versions; upgrading to a non-UUPS contract fails and keeps v1.
- Security: custom errors, checks-effects-interactions (`executed = true` before the call), `nonReentrant`,
  failed calls revert the whole execution (`ExecutionFailed`) and keep the proposal pending.
- Views: `getApprovalStatus` (signatures by role, manager required, compliance ok, ready), `getDocuments`,
  `getComplianceCheck`, `getConfirmations`, `requiresManager`.
- Events: `Deposit`, `SubmitTransaction`, `DocumentAttached`, `ComplianceChecked`, `ConfirmTransaction`,
  `RevokeConfirmation`, `ExecuteTransaction`, `FiatPaymentReleased`, `OwnerAdded`, `OwnerRemoved`,
  `LargePaymentLimitChanged`.

## Tests

```bash
npm test                 # 48 tests
npm run test:allure      # smoke (5) / critical (16) / full suite (48) + Allure HTML reports
npm run coverage         # 100% lines and statements
npx hardhat test --gas-stats
```

## Deploy & demo (Cronos Testnet, chainId 338)

Deployer key: `CRONOS_TESTNET_PRIVATE_KEY` in the Hardhat keystore (as in Assignment 6).

Roles in the demo: **manager = deployer** (scripts), **employee 1 / employee 2 = MetaMask accounts** (Web UI),
**compliance = bot key** (connector script).

```bash
python3 documents/make-demo-pdfs.py      # demo PDFs (already generated; hashes are stable)
EMPLOYEES=0xEmployee1,0xEmployee2 LIMIT=2 FUND_OWNERS=2 npm run deploy
npm run web                              # http://localhost:8077
#  employee 1 (UI): prepare #0 1 TCRO, #1 0.5 TCRO, #2 3 TCRO, #3 bank payment PO-2026-0042, #4 sanctioned party;
#                   attach the matching invoice PDFs (+ payment order); try to sign #0 -> refused
npm run compliance                       # provider's verdicts: #0-#3 PASS, #4 FAIL
#  employee 1 (UI): sign #0-#3 ; employee 2 (UI): sign + execute #0 ; sign #2 -> execute refused (manager required)
TX=1 npm run manager-sign                # "vacation": manager replaces employee 2 on #1
npm run manager-sign                     # manager signs the sensitive ones (#2 large, #3 bank payment)
#  employee 1 (UI): execute #1, #2, #3
npm run upgrade                          # V2 deployed, upgrade proposal + change request + code review + manager signature
#  employee (UI): sign + execute the upgrade -> "Logic v2.0.0"
npm run status
npm run docs                             # rebuild the .docx with the testnet evidence
```

The UI reads `web/config.js` (written by the deploy script) or `?wallet=0x…&token=0x…`. It needs MetaMask and
an HTTP origin (not `file://`). Auditors need no wallet: **Audit trail** lists every event of a payment with
block time, and **Verify a document** hashes a dropped file in the browser and looks it up on-chain
(same value as `shasum -a 256 <file>`).

## Proof of control (are the signers different people?)

The contract can only guarantee different **keys**. The Web UI adds an off-chain procedure: each member signs an
ownership statement (`personal_sign`, no fee) naming their address; the auditor verifies it (`ethers.verifyMessage`
recovers the signer and checks it is a current member) and can issue a random challenge code to be signed live.
Statements can be downloaded as JSON, kept by HR (optionally with an eIDAS signature) and their hash attached to the
"add member" proposal.

## Privacy (public blockchain)

On-chain: SHA-256 hashes of files (invoice, screening report, payment order, change request), check results,
roles, signatures, timestamps, and — in the demo — TCRO test amounts. Never on-chain: EUR amounts, IBANs,
names, document or order numbers, the files themselves. Short identifiers are not stored even as hashes,
because their format is predictable and a hash can be brute-forced; long PDFs cannot. The bank integration finds
a released order in the ERP by its PDF hash.

## Security notes

Addressed: access control per role, double signing, single-person execution (incl. manager), manager bypass on
large/sensitive operations, signing before screening, re-entrancy, failed-call handling, unsafe team changes,
stale signatures of removed members, zero/duplicate members.

Upgrade safety: no admin key; upgrades follow the same approval matrix; storage layout must stay append-only
(checked for V2 by tests that run old pending proposals after the upgrade).

Not addressed (documented in the business doc): collusion of an employee and the manager, lost keys, no
time-lock or proposal expiry, the contract trusts the compliance service's verdict (it cannot verify the
screening itself), token amounts cannot be priced so every token payout needs the manager, and a re-added
member's old signatures would count again.
