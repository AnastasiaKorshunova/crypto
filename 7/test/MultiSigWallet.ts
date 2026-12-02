import { expect } from "chai";
import { network } from "hardhat";
import * as allure from "allure-js-commons";

const { ethers, networkHelpers } = await network.create();
const { loadFixture } = networkHelpers;

const EMPLOYEE = 1n;
const MANAGER = 2n;
const ONE = ethers.parseEther("1");
const LIMIT = ethers.parseEther("2"); // payments above 2 ETH are "large"
const LARGE = ethers.parseEther("3");
const TOKENS = ethers.parseEther("10000");
const IMPLEMENTATION_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc"; // ERC-1967

/** Deploys implementation + MultiSigProxy(initialize(...)) and returns the proxy with the wallet ABI. */
async function deployMultiSig(employees: string[], managers: string[], compliance: string[], limit: bigint) {
  const impl = await ethers.deployContract("MultiSigWallet");
  const init = impl.interface.encodeFunctionData("initialize", [employees, managers, compliance, limit]);
  const proxy = await ethers.deployContract("MultiSigProxy", [await impl.getAddress(), init]);
  const wallet = await ethers.getContractAt("MultiSigWallet", await proxy.getAddress());
  return Object.assign(wallet, { deployTx: proxy.deploymentTransaction()!, impl, proxy });
}

/** Expect proxy deployment with these init args to revert with a custom error of MultiSigWallet. */
async function expectInitRevert(args: [string[], string[], string[], bigint], error: string, ...errorArgs: unknown[]) {
  const impl = await ethers.deployContract("MultiSigWallet");
  const init = impl.interface.encodeFunctionData("initialize", args);
  const factory = await ethers.getContractFactory("MultiSigProxy");
  await expect(factory.deploy(await impl.getAddress(), init)).to.be.revertedWithCustomError(impl, error).withArgs(...errorArgs);
}

/**
 * Company treasury: two employees (anna, boris) + one manager (maria), large-payment limit 2 ETH.
 * Wallet funded with 10 ETH and 10 000 TTT. `dave` is an external supplier, `outsider` has no role.
 */
async function deployWallet() {
  const [anna, boris, maria, dave, outsider] = await ethers.getSigners();
  const wallet = await deployMultiSig([anna.address, boris.address], [maria.address], [], LIMIT);
  const walletAddr = await wallet.getAddress();
  await anna.sendTransaction({ to: walletAddr, value: ethers.parseEther("10") });
  const token = await ethers.deployContract("TestToken", [walletAddr, TOKENS]);
  return { wallet, walletAddr, token, anna, boris, maria, dave, outsider };
}

/** tx #0 = routine payment "1 ETH to dave", prepared (and signed) by employee anna. */
async function withRoutinePayment() {
  const f = await deployWallet();
  await f.wallet.submitTransaction(f.dave.address, ONE, "0x");
  return f;
}

/** tx #0 = large payment "3 ETH to dave", prepared by anna. */
async function withLargePayment() {
  const f = await deployWallet();
  await f.wallet.submitTransaction(f.dave.address, LARGE, "0x");
  return f;
}

// Allure labels: epic = contract, feature = top-level describe block, severity by business impact.
const SEVERITY: Record<string, string> = {
  deployment: "blocker", deposits: "normal", submit: "critical", "confirm / revoke": "critical",
  "approval matrix": "blocker", execution: "blocker", "upgrades (UUPS, only through multi-sig)": "blocker", "proof of process (documents & compliance)": "critical", "governance (members & limit only through approval)": "critical",
};

describe("MultiSigWallet", function () {
  beforeEach(async function () {
    let block = this.currentTest!.parent!;
    while (block.parent && block.parent.title !== "MultiSigWallet") block = block.parent;
    await allure.epic("Corporate MultiSig Treasury");
    await allure.feature(block.title);
    await allure.severity(SEVERITY[block.title] ?? "normal");
  });

  describe("deployment", function () {
    it("stores members, roles and the large-payment limit @smoke", async function () {
      const { wallet, anna, boris, maria, outsider } = await loadFixture(deployWallet);
      expect(await wallet.getOwners()).to.deep.equal([anna.address, boris.address, maria.address]);
      expect(await wallet.roleOf(anna.address)).to.equal(EMPLOYEE);
      expect(await wallet.roleOf(boris.address)).to.equal(EMPLOYEE);
      expect(await wallet.roleOf(maria.address)).to.equal(MANAGER);
      expect(await wallet.isOwner(outsider.address)).to.equal(false);
      expect(await wallet.employeeCount()).to.equal(2n);
      expect(await wallet.managerCount()).to.equal(1n);
      expect(await wallet.largePaymentLimit()).to.equal(LIMIT);
      expect(await wallet.REQUIRED_APPROVALS()).to.equal(2n);
    });

    it("emits OwnerAdded with roles and LargePaymentLimitChanged", async function () {
      const [a, b, m] = await ethers.getSigners();
      const w = await deployMultiSig([a.address, b.address], [m.address], [], LIMIT);
      const tx = w.deployTx;
      await expect(tx).to.emit(w, "OwnerAdded").withArgs(a.address, EMPLOYEE);
      await expect(tx).to.emit(w, "OwnerAdded").withArgs(m.address, MANAGER);
      await expect(tx).to.emit(w, "LargePaymentLimitChanged").withArgs(LIMIT);
    });

    it("requires at least one employee and one manager", async function () {
      const [a, b] = await ethers.getSigners();
      await expectInitRevert([[], [a.address, b.address], [], LIMIT], "PolicyViolation", "at least one employee required");
      await expectInitRevert([[a.address, b.address], [], [], LIMIT], "PolicyViolation", "at least one manager required");
    });

    it("rejects the zero address and duplicate members", async function () {
      const [a, m] = await ethers.getSigners();
      await expectInitRevert([[a.address, ethers.ZeroAddress], [m.address], [], LIMIT], "InvalidMember", ethers.ZeroAddress);
      await expectInitRevert([[a.address], [a.address], [], LIMIT], "DuplicateMember", a.address);
    });
  });

  describe("deposits", function () {
    it("accepts native coins from anyone and emits Deposit @smoke", async function () {
      const { wallet, walletAddr, outsider } = await loadFixture(deployWallet);
      await expect(outsider.sendTransaction({ to: walletAddr, value: ONE }))
        .to.emit(wallet, "Deposit").withArgs(outsider.address, ONE, ethers.parseEther("11"));
    });
  });

  describe("submit", function () {
    it("lets a member propose a payment and counts the proposer's signature @smoke", async function () {
      const { wallet, anna, dave } = await loadFixture(deployWallet);
      await expect(wallet.submitTransaction(dave.address, ONE, "0x"))
        .to.emit(wallet, "SubmitTransaction").withArgs(anna.address, 0n, dave.address, ONE, "0x")
        .and.to.emit(wallet, "ConfirmTransaction").withArgs(anna.address, 0n);
      const [to, value, data, executed, proposer, confirmations] = await wallet.getTransaction(0);
      expect([to, value, data, executed, proposer, confirmations]).to.deep.equal([dave.address, ONE, "0x", false, anna.address, 1n]);
      expect(await wallet.requiresManager(0)).to.equal(false);
    });

    it("rejects proposals from outsiders @critical", async function () {
      const { wallet, outsider, dave } = await loadFixture(deployWallet);
      await expect(wallet.connect(outsider).submitTransaction(dave.address, ONE, "0x"))
        .to.be.revertedWithCustomError(wallet, "NotOwner").withArgs(outsider.address);
    });

    it("rejects the zero address as target", async function () {
      const { wallet } = await loadFixture(deployWallet);
      await expect(wallet.submitTransaction(ethers.ZeroAddress, ONE, "0x")).to.be.revertedWithCustomError(wallet, "InvalidTarget");
    });
  });

  describe("confirm / revoke", function () {
    it("does not allow signing twice @critical", async function () {
      const { wallet, anna } = await loadFixture(withRoutinePayment);
      await expect(wallet.confirmTransaction(0))
        .to.be.revertedWithCustomError(wallet, "TxAlreadyConfirmed").withArgs(0n, anna.address);
    });

    it("rejects outsiders and unknown transactions", async function () {
      const { wallet, outsider, boris } = await loadFixture(withRoutinePayment);
      await expect(wallet.connect(outsider).confirmTransaction(0)).to.be.revertedWithCustomError(wallet, "NotOwner");
      await expect(wallet.connect(boris).confirmTransaction(7)).to.be.revertedWithCustomError(wallet, "TxDoesNotExist").withArgs(7n);
      await expect(wallet.connect(outsider).revokeConfirmation(0)).to.be.revertedWithCustomError(wallet, "NotOwner");
    });

    it("lets a member withdraw their signature before execution @critical", async function () {
      const { wallet, anna, boris } = await loadFixture(withRoutinePayment);
      await wallet.connect(boris).confirmTransaction(0);
      await expect(wallet.connect(boris).revokeConfirmation(0))
        .to.emit(wallet, "RevokeConfirmation").withArgs(boris.address, 0n);
      expect(await wallet.getConfirmations(0)).to.deep.equal([anna.address]);
      await expect(wallet.executeTransaction(0)).to.be.revertedWithCustomError(wallet, "NotEnoughConfirmations");
    });

    it("cannot revoke a signature that was never given", async function () {
      const { wallet, maria } = await loadFixture(withRoutinePayment);
      await expect(wallet.connect(maria).revokeConfirmation(0))
        .to.be.revertedWithCustomError(wallet, "TxNotConfirmed").withArgs(0n, maria.address);
    });
  });

  describe("approval matrix", function () {
    it("one signature is never enough — not even the manager's @critical", async function () {
      const { wallet, maria, dave } = await loadFixture(deployWallet);
      await wallet.connect(maria).submitTransaction(dave.address, ONE, "0x");
      await expect(wallet.connect(maria).executeTransaction(0))
        .to.be.revertedWithCustomError(wallet, "NotEnoughConfirmations").withArgs(0n, 1n, 2n);
    });

    it("routine payment: two employees (maker + checker) are enough @critical", async function () {
      const { wallet, walletAddr, boris, dave } = await loadFixture(withRoutinePayment);
      await wallet.connect(boris).confirmTransaction(0);
      const s = await wallet.getApprovalStatus(0);
      expect([s.total, s.employees, s.managers, s.managerRequired, s.ready]).to.deep.equal([2n, 2n, 0n, false, true]);
      const tx = await wallet.connect(boris).executeTransaction(0);
      await expect(tx).to.emit(wallet, "ExecuteTransaction").withArgs(boris.address, 0n);
      await expect(tx).to.changeEtherBalances(ethers, [walletAddr, dave], [-ONE, ONE]);
    });

    it("employee on vacation: employee + manager can pay instead @critical", async function () {
      const { wallet, maria, dave } = await loadFixture(withRoutinePayment);
      await wallet.connect(maria).confirmTransaction(0);
      await expect(wallet.connect(maria).executeTransaction(0)).to.changeEtherBalance(ethers, dave, ONE);
    });

    it("a payment exactly at the limit is still routine", async function () {
      const { wallet, anna, boris, dave } = await loadFixture(deployWallet);
      await wallet.connect(anna).submitTransaction(dave.address, LIMIT, "0x");
      await wallet.connect(boris).confirmTransaction(0);
      expect(await wallet.requiresManager(0)).to.equal(false);
      await expect(wallet.executeTransaction(0)).to.changeEtherBalance(ethers, dave, LIMIT);
    });

    it("large payment: two employees are refused, manager signature unlocks it @critical", async function () {
      const { wallet, boris, maria, dave } = await loadFixture(withLargePayment);
      expect(await wallet.requiresManager(0)).to.equal(true);
      await wallet.connect(boris).confirmTransaction(0);
      await expect(wallet.executeTransaction(0)).to.be.revertedWithCustomError(wallet, "ManagerApprovalRequired").withArgs(0n);
      await wallet.connect(maria).confirmTransaction(0);
      await expect(wallet.executeTransaction(0)).to.changeEtherBalance(ethers, dave, LARGE);
    });

    it("two managers without an employee are refused (segregation of duties)", async function () {
      const signers = await ethers.getSigners();
      const [anna, dave, m1, m2] = [signers[0], signers[3], signers[5], signers[6]];
      const w = await deployMultiSig([anna.address], [m1.address, m2.address], [], LIMIT);
      await anna.sendTransaction({ to: await w.getAddress(), value: ethers.parseEther("5") });
      await w.connect(m1).submitTransaction(dave.address, ONE, "0x");
      await w.connect(m2).confirmTransaction(0);
      await expect(w.connect(m1).executeTransaction(0)).to.be.revertedWithCustomError(w, "EmployeeApprovalRequired").withArgs(0n);
    });

    it("token payouts count as sensitive and need the manager", async function () {
      const { wallet, walletAddr, token, boris, maria, dave } = await loadFixture(deployWallet);
      const amount = ethers.parseEther("500");
      await wallet.submitTransaction(await token.getAddress(), 0, token.interface.encodeFunctionData("transfer", [dave.address, amount]));
      await wallet.connect(boris).confirmTransaction(0);
      await expect(wallet.executeTransaction(0)).to.be.revertedWithCustomError(wallet, "ManagerApprovalRequired");
      await wallet.connect(maria).confirmTransaction(0);
      await expect(wallet.executeTransaction(0)).to.emit(token, "Transfer").withArgs(walletAddr, dave.address, amount);
    });
  });

  describe("execution", function () {
    it("cannot be executed, confirmed or revoked twice @critical", async function () {
      const { wallet, boris, maria } = await loadFixture(withRoutinePayment);
      await wallet.connect(boris).confirmTransaction(0);
      await wallet.executeTransaction(0);
      await expect(wallet.executeTransaction(0)).to.be.revertedWithCustomError(wallet, "TxAlreadyExecuted").withArgs(0n);
      await expect(wallet.connect(maria).confirmTransaction(0)).to.be.revertedWithCustomError(wallet, "TxAlreadyExecuted");
      await expect(wallet.connect(boris).revokeConfirmation(0)).to.be.revertedWithCustomError(wallet, "TxAlreadyExecuted");
      expect((await wallet.getApprovalStatus(0)).ready).to.equal(false);
    });

    it("rejects execution by outsiders and of unknown transactions", async function () {
      const { wallet, boris, outsider } = await loadFixture(withRoutinePayment);
      await wallet.connect(boris).confirmTransaction(0);
      await expect(wallet.connect(outsider).executeTransaction(0)).to.be.revertedWithCustomError(wallet, "NotOwner");
      await expect(wallet.executeTransaction(5)).to.be.revertedWithCustomError(wallet, "TxDoesNotExist");
    });

    it("rolls back and keeps the payment pending when the transfer fails", async function () {
      const { wallet, walletAddr, boris } = await loadFixture(deployWallet);
      const rejecter = await ethers.deployContract("RevertingReceiver");
      await wallet.submitTransaction(await rejecter.getAddress(), ONE, "0x");
      await wallet.connect(boris).confirmTransaction(0);
      await expect(wallet.executeTransaction(0)).to.be.revertedWithCustomError(wallet, "ExecutionFailed");
      const [, , , executed] = await wallet.getTransaction(0);
      expect(executed).to.equal(false);
      expect(await ethers.provider.getBalance(walletAddr)).to.equal(ethers.parseEther("10"));
    });

    it("fails when the treasury does not have enough funds", async function () {
      const { wallet, boris, maria, dave } = await loadFixture(deployWallet);
      await wallet.submitTransaction(dave.address, ethers.parseEther("100"), "0x");
      await wallet.connect(boris).confirmTransaction(0);
      await wallet.connect(maria).confirmTransaction(0);
      await expect(wallet.executeTransaction(0)).to.be.revertedWithCustomError(wallet, "ExecutionFailed");
    });

    it("blocks re-entrancy from a malicious member contract @critical", async function () {
      const [anna, , maria] = await ethers.getSigners();
      const attacker = await ethers.deployContract("ReentrantOwner");
      const attackerAddr = await attacker.getAddress();
      const w = await deployMultiSig([anna.address, attackerAddr], [maria.address], [], LIMIT);
      const wAddr = await w.getAddress();
      await anna.sendTransaction({ to: wAddr, value: ethers.parseEther("5") });
      for (let i = 0; i < 2; i++) {
        await w.submitTransaction(attackerAddr, ONE, "0x");
        await w.connect(maria).confirmTransaction(i);
      }
      await attacker.setUp(wAddr, 1);
      await w.executeTransaction(0); // attacker tries to run tx #1 from inside tx #0's payout
      expect(await attacker.reentryBlocked()).to.equal(true);
      const [, , , executed1] = await w.getTransaction(1);
      expect(executed1).to.equal(false);
      expect(await ethers.provider.getBalance(attackerAddr)).to.equal(ONE);
    });
  });

  describe("proof of process (documents & compliance)", function () {
    const sha = (text: string) => ethers.sha256(ethers.toUtf8Bytes(text));
    const INVOICE = sha("invoice-42.pdf contents");
    const REPORT = sha('{"beneficiary":"dave","sanctionsHit":false}');

    /** Same team + a compliance service `svc`; tx #0 = routine 1 ETH payment prepared by anna (not yet signed). */
    async function withCompliance() {
      const signers = await ethers.getSigners();
      const [anna, boris, maria, dave, outsider, svc] = signers;
      const wallet = await deployMultiSig([anna.address, boris.address], [maria.address], [svc.address], LIMIT);
      const walletAddr = await wallet.getAddress();
      await anna.sendTransaction({ to: walletAddr, value: ethers.parseEther("10") });
      await wallet.submitTransaction(dave.address, ONE, "0x");
      return { wallet, walletAddr, anna, boris, maria, dave, outsider, svc };
    }

    it("registers the compliance service as a non-signing role @smoke", async function () {
      const { wallet, svc } = await loadFixture(withCompliance);
      expect(await wallet.roleOf(svc.address)).to.equal(3n);
      expect(await wallet.complianceCount()).to.equal(1n);
      expect(await wallet.isConfirmed(0, (await ethers.getSigners())[0].address)).to.equal(false); // no auto-signature
    });

    it("stores document hashes with author and time, and emits DocumentAttached", async function () {
      const { wallet, anna } = await loadFixture(withCompliance);
      await expect(wallet.attachDocument(0, INVOICE, "invoice"))
        .to.emit(wallet, "DocumentAttached").withArgs(0n, INVOICE, "invoice", anna.address);
      const docs = await wallet.getDocuments(0);
      expect(docs.length).to.equal(1);
      expect(docs[0].sha256Hash).to.equal(INVOICE);
      expect(docs[0].docType).to.equal("invoice");
      expect(docs[0].addedBy).to.equal(anna.address);
      expect(docs[0].addedAt).to.be.greaterThan(0n);
    });

    it("rejects empty hashes and documents from outsiders or the compliance service", async function () {
      const { wallet, outsider, svc } = await loadFixture(withCompliance);
      await expect(wallet.attachDocument(0, ethers.ZeroHash, "invoice")).to.be.revertedWithCustomError(wallet, "InvalidHash");
      await expect(wallet.connect(outsider).attachDocument(0, INVOICE, "invoice")).to.be.revertedWithCustomError(wallet, "NotOwner");
      await expect(wallet.connect(svc).attachDocument(0, INVOICE, "invoice")).to.be.revertedWithCustomError(wallet, "NotOwner");
    });

    it("nobody can sign before the compliance check has passed @critical", async function () {
      const { wallet, boris } = await loadFixture(withCompliance);
      await expect(wallet.confirmTransaction(0)).to.be.revertedWithCustomError(wallet, "ComplianceCheckRequired").withArgs(0n, 0n);
      await expect(wallet.connect(boris).confirmTransaction(0)).to.be.revertedWithCustomError(wallet, "ComplianceCheckRequired");
    });

    it("only the compliance service records checks, and it cannot sign or pay @critical", async function () {
      const { wallet, anna, svc } = await loadFixture(withCompliance);
      await expect(wallet.recordComplianceCheck(0, REPORT, true)).to.be.revertedWithCustomError(wallet, "NotCompliance").withArgs(anna.address);
      await expect(wallet.connect(svc).recordComplianceCheck(0, ethers.ZeroHash, true)).to.be.revertedWithCustomError(wallet, "InvalidHash");
      await expect(wallet.connect(svc).recordComplianceCheck(0, REPORT, true))
        .to.emit(wallet, "ComplianceChecked").withArgs(0n, 1n, REPORT, svc.address);
      await expect(wallet.connect(svc).confirmTransaction(0)).to.be.revertedWithCustomError(wallet, "NotOwner");
      await expect(wallet.connect(svc).submitTransaction(svc.address, ONE, "0x")).to.be.revertedWithCustomError(wallet, "NotOwner");
      await expect(wallet.connect(svc).executeTransaction(0)).to.be.revertedWithCustomError(wallet, "NotOwner");
    });

    it("full trail: document -> check passed -> two signatures -> executed @critical", async function () {
      const { wallet, boris, svc, dave } = await loadFixture(withCompliance);
      await wallet.attachDocument(0, INVOICE, "invoice");
      await wallet.connect(svc).recordComplianceCheck(0, REPORT, true);
      const check = await wallet.getComplianceCheck(0);
      expect([check.status, check.reportHash, check.checkedBy]).to.deep.equal([1n, REPORT, svc.address]);
      await wallet.confirmTransaction(0); // preparer signs after the check
      await wallet.connect(boris).confirmTransaction(0);
      expect((await wallet.getApprovalStatus(0)).ready).to.equal(true);
      await expect(wallet.connect(boris).executeTransaction(0)).to.changeEtherBalance(ethers, dave, ONE);
    });

    it("a failed (re-)check blocks signatures and execution", async function () {
      const { wallet, boris, svc } = await loadFixture(withCompliance);
      await wallet.connect(svc).recordComplianceCheck(0, REPORT, true);
      await wallet.confirmTransaction(0);
      await wallet.connect(boris).confirmTransaction(0);
      // new information: beneficiary is now on a sanctions list
      await wallet.connect(svc).recordComplianceCheck(0, sha("hit"), false);
      const s = await wallet.getApprovalStatus(0);
      expect([s.complianceOk, s.ready]).to.deep.equal([false, false]);
      await expect(wallet.executeTransaction(0)).to.be.revertedWithCustomError(wallet, "ComplianceCheckRequired").withArgs(0n, 2n);
    });

    it("documents and checks are frozen after execution", async function () {
      const { wallet, boris, svc } = await loadFixture(withCompliance);
      await wallet.connect(svc).recordComplianceCheck(0, REPORT, true);
      await wallet.confirmTransaction(0);
      await wallet.connect(boris).confirmTransaction(0);
      await wallet.executeTransaction(0);
      await expect(wallet.attachDocument(0, INVOICE, "late invoice")).to.be.revertedWithCustomError(wallet, "TxAlreadyExecuted");
      await expect(wallet.connect(svc).recordComplianceCheck(0, REPORT, false)).to.be.revertedWithCustomError(wallet, "TxAlreadyExecuted");
    });

    it("releases a fiat bank payment only after check, employee and manager signatures", async function () {
      const { wallet, walletAddr, boris, maria, svc } = await loadFixture(withCompliance);
      const order = sha("ERP payment order PO-2026-0042: 12 500 EUR to LT12 1000 0111 0100 1000");
      const data = wallet.interface.encodeFunctionData("releaseFiatPayment", [order]);
      await wallet.submitTransaction(walletAddr, 0, data); // tx #1
      await wallet.connect(svc).recordComplianceCheck(1, REPORT, true);
      await wallet.confirmTransaction(1);
      await wallet.connect(boris).confirmTransaction(1);
      await expect(wallet.executeTransaction(1)).to.be.revertedWithCustomError(wallet, "ManagerApprovalRequired");
      await wallet.connect(maria).confirmTransaction(1);
      await expect(wallet.executeTransaction(1)).to.emit(wallet, "FiatPaymentReleased").withArgs(order);
    });

    it("releaseFiatPayment cannot be called directly or with an empty hash", async function () {
      const { wallet, walletAddr, maria, svc } = await loadFixture(withCompliance);
      await expect(wallet.releaseFiatPayment(sha("x"))).to.be.revertedWithCustomError(wallet, "NotWallet");
      await wallet.submitTransaction(walletAddr, 0, wallet.interface.encodeFunctionData("releaseFiatPayment", [ethers.ZeroHash]));
      await wallet.connect(svc).recordComplianceCheck(1, REPORT, true);
      await wallet.confirmTransaction(1);
      await wallet.connect(maria).confirmTransaction(1);
      await expect(wallet.executeTransaction(1)).to.be.revertedWithCustomError(wallet, "ExecutionFailed");
    });

    it("removing the compliance service (with manager approval) switches screening off", async function () {
      const { wallet, walletAddr, maria, svc } = await loadFixture(withCompliance);
      await wallet.submitTransaction(walletAddr, 0, wallet.interface.encodeFunctionData("removeOwner", [svc.address])); // tx #1
      await wallet.connect(svc).recordComplianceCheck(1, REPORT, true);
      await wallet.confirmTransaction(1);
      await wallet.connect(maria).confirmTransaction(1);
      await expect(wallet.executeTransaction(1)).to.emit(wallet, "OwnerRemoved").withArgs(svc.address, 3n);
      expect(await wallet.complianceCount()).to.equal(0n);
      expect((await wallet.getApprovalStatus(0)).complianceOk).to.equal(true);
    });
  });

  describe("upgrades (UUPS, only through multi-sig)", function () {
    async function readImpl(addr: string) {
      return ethers.getAddress("0x" + (await ethers.provider.getStorage(addr, IMPLEMENTATION_SLOT)).slice(-40));
    }
    /** anna proposes "upgrade to `newImpl`", `second` signs, anna executes. */
    async function proposeUpgrade(f: Awaited<ReturnType<typeof deployWallet>>, newImpl: string, second = f.maria) {
      const id = await f.wallet.getTransactionCount();
      await f.wallet.submitTransaction(f.walletAddr, 0, f.wallet.interface.encodeFunctionData("upgradeToAndCall", [newImpl, "0x"]));
      await f.wallet.connect(second).confirmTransaction(id);
      return f.wallet.executeTransaction(id);
    }

    it("runs behind an ERC-1967 proxy, version 1.0.0 @smoke", async function () {
      const { wallet, walletAddr } = await loadFixture(deployWallet);
      expect(await readImpl(walletAddr)).to.equal(await wallet.impl.getAddress());
      expect(await wallet.version()).to.equal("1.0.0");
      const proxy = await ethers.getContractAt("MultiSigProxy", walletAddr);
      expect(await proxy.proxyImplementation()).to.equal(await wallet.impl.getAddress());
    });

    it("cannot be initialized twice, and the implementation itself is locked", async function () {
      const { wallet, anna, maria } = await loadFixture(deployWallet);
      await expect(wallet.initialize([anna.address], [maria.address], [], LIMIT)).to.be.revertedWithCustomError(wallet, "InvalidInitialization");
      await expect(wallet.impl.initialize([anna.address], [maria.address], [], LIMIT)).to.be.revertedWithCustomError(wallet, "InvalidInitialization");
    });

    it("nobody can upgrade directly — not even the manager @critical", async function () {
      const { wallet, maria } = await loadFixture(deployWallet);
      const v2 = await ethers.deployContract("MultiSigWalletV2");
      await expect(wallet.connect(maria).upgradeToAndCall(await v2.getAddress(), "0x"))
        .to.be.revertedWithCustomError(wallet, "NotWallet").withArgs(maria.address);
    });

    it("an upgrade is sensitive: two employees are refused @critical", async function () {
      const f = await loadFixture(deployWallet);
      const v2 = await ethers.deployContract("MultiSigWalletV2");
      await expect(proposeUpgrade(f, await v2.getAddress(), f.boris)).to.be.revertedWithCustomError(f.wallet, "ManagerApprovalRequired");
    });

    it("upgrades to V2 with employee + manager approval and keeps all state @critical", async function () {
      const f = await loadFixture(deployWallet);
      await f.wallet.submitTransaction(f.dave.address, ONE, "0x"); // tx #0 stays pending across the upgrade
      const v2 = await ethers.deployContract("MultiSigWalletV2");
      const v2Addr = await v2.getAddress();
      await expect(proposeUpgrade(f, v2Addr)).to.emit(f.wallet, "Upgraded").withArgs(v2Addr);

      const w2 = await ethers.getContractAt("MultiSigWalletV2", f.walletAddr);
      expect(await readImpl(f.walletAddr)).to.equal(v2Addr);
      expect(await w2.version()).to.equal("2.0.0");
      expect(await w2.getOwners()).to.deep.equal([f.anna.address, f.boris.address, f.maria.address]);
      expect(await w2.largePaymentLimit()).to.equal(LIMIT);
      expect(await ethers.provider.getBalance(f.walletAddr)).to.equal(ethers.parseEther("10"));
      expect(await w2.getPendingTransactionIds()).to.deep.equal([0n]); // new V2 feature; tx #1 (upgrade) executed
      // the old pending payment still works under V2
      await w2.connect(f.boris).confirmTransaction(0);
      await expect(w2.executeTransaction(0)).to.changeEtherBalance(ethers, f.dave, ONE);
      expect(await w2.getPendingTransactionIds()).to.deep.equal([]);
    });

    it("refuses to upgrade to a contract that is not UUPS-compatible", async function () {
      const f = await loadFixture(deployWallet);
      await expect(proposeUpgrade(f, await f.token.getAddress())).to.be.revertedWithCustomError(f.wallet, "ExecutionFailed");
      expect(await f.wallet.version()).to.equal("1.0.0");
    });
  });

  describe("governance (members & limit only through approval)", function () {
    type F = Awaited<ReturnType<typeof deployWallet>>;
    /** anna proposes a change to the wallet itself; `signer2` adds the second signature; anna executes. */
    async function approveAndRun(f: F, data: string, signer2 = f.maria) {
      const id = await f.wallet.getTransactionCount();
      await f.wallet.submitTransaction(f.walletAddr, 0, data);
      await f.wallet.connect(signer2).confirmTransaction(id);
      return f.wallet.executeTransaction(id);
    }

    it("blocks direct calls to addOwner / removeOwner / setLargePaymentLimit @critical", async function () {
      const { wallet, anna, maria, dave } = await loadFixture(deployWallet);
      await expect(wallet.addOwner(dave.address, EMPLOYEE)).to.be.revertedWithCustomError(wallet, "NotWallet").withArgs(anna.address);
      await expect(wallet.connect(maria).removeOwner(anna.address)).to.be.revertedWithCustomError(wallet, "NotWallet");
      await expect(wallet.connect(maria).setLargePaymentLimit(0)).to.be.revertedWithCustomError(wallet, "NotWallet");
    });

    it("HR changes need the manager: two employees cannot hire a third", async function () {
      const f = await loadFixture(deployWallet);
      const data = f.wallet.interface.encodeFunctionData("addOwner", [f.dave.address, EMPLOYEE]);
      await expect(approveAndRun(f, data, f.boris)).to.be.revertedWithCustomError(f.wallet, "ManagerApprovalRequired");
    });

    it("hires a new employee with manager + employee approval", async function () {
      const f = await loadFixture(deployWallet);
      const data = f.wallet.interface.encodeFunctionData("addOwner", [f.dave.address, EMPLOYEE]);
      await expect(approveAndRun(f, data)).to.emit(f.wallet, "OwnerAdded").withArgs(f.dave.address, EMPLOYEE);
      expect(await f.wallet.employeeCount()).to.equal(3n);
    });

    it("rejects adding a member with no role", async function () {
      const f = await loadFixture(deployWallet);
      const data = f.wallet.interface.encodeFunctionData("addOwner", [f.dave.address, 0]);
      await expect(approveAndRun(f, data)).to.be.revertedWithCustomError(f.wallet, "ExecutionFailed");
    });

    it("changes the large-payment limit", async function () {
      const f = await loadFixture(deployWallet);
      const newLimit = ethers.parseEther("5");
      await expect(approveAndRun(f, f.wallet.interface.encodeFunctionData("setLargePaymentLimit", [newLimit])))
        .to.emit(f.wallet, "LargePaymentLimitChanged").withArgs(newLimit);
      // 3 ETH is now routine: two employees are enough
      await f.wallet.submitTransaction(f.dave.address, LARGE, "0x");
      await f.wallet.connect(f.boris).confirmTransaction(1);
      await expect(f.wallet.executeTransaction(1)).to.changeEtherBalance(ethers, f.dave, LARGE);
    });

    it("removes a leaving employee; their pending signature stops counting", async function () {
      const f = await loadFixture(deployWallet);
      await f.wallet.connect(f.boris).submitTransaction(f.dave.address, ONE, "0x"); // tx 0 signed by boris
      await expect(approveAndRun(f, f.wallet.interface.encodeFunctionData("removeOwner", [f.boris.address])))
        .to.emit(f.wallet, "OwnerRemoved").withArgs(f.boris.address, EMPLOYEE);
      expect(await f.wallet.roleOf(f.boris.address)).to.equal(0n);
      expect((await f.wallet.getApprovalStatus(0)).total).to.equal(0n);
      await expect(f.wallet.connect(f.boris).confirmTransaction(0)).to.be.revertedWithCustomError(f.wallet, "NotOwner");
    });

    it("refuses removals that would break the policy (last manager / non-member)", async function () {
      const f = await loadFixture(deployWallet);
      await expect(approveAndRun(f, f.wallet.interface.encodeFunctionData("removeOwner", [f.maria.address])))
        .to.be.revertedWithCustomError(f.wallet, "ExecutionFailed");
      await expect(approveAndRun(f, f.wallet.interface.encodeFunctionData("removeOwner", [f.dave.address])))
        .to.be.revertedWithCustomError(f.wallet, "ExecutionFailed");
      expect((await f.wallet.getOwners()).length).to.equal(3);
    });
  });
});
