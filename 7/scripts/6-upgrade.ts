// Upgrade of the treasury logic to V2 — through the multi-sig itself (UUPS, _authorizeUpgrade = onlyWallet).
//   1. deploy MultiSigWalletV2 (new logic, same storage layout)
//   2. the manager proposes "upgradeToAndCall(V2)" to the treasury and attaches the change request
//   3. the compliance/review connector records the independent code review (PASS)
//   4. the manager signs
//   -> an employee signs and executes in the Web UI (upgrade = sensitive: employee + manager)
import { network } from "hardhat";
import { load, save, txLink, addrLink, sha256File, complianceServiceKey } from "./lib.js";

const { ethers, networkName } = await network.getOrCreate();
const d = load(networkName);
const wallet = await ethers.getContractAt("MultiSigWallet", d.wallet);

const v2 = await ethers.deployContract("MultiSigWalletV2");
await v2.waitForDeployment();
const v2Addr = await v2.getAddress();
d.implementationV2 = v2Addr;
d.txs.deployImplementationV2 = v2.deploymentTransaction()!.hash;
console.log("MultiSigWalletV2 implementation:", addrLink(networkName, v2Addr));

const id = await wallet.getTransactionCount();
const sub = await wallet.submitTransaction(d.wallet, 0, wallet.interface.encodeFunctionData("upgradeToAndCall", [v2Addr, "0x"]));
await sub.wait();
d.txs.upgradeProposal = sub.hash;
console.log(`#${id} upgrade proposal: ${txLink(networkName, sub.hash)}`);

const cr = "documents/change-request-CR-7-v2.pdf";
const att = await wallet.attachDocument(id, sha256File(cr), "change-request");
await att.wait();
d.txs.upgradeChangeRequest = att.hash;
console.log(`    change request ${cr} attached: ${txLink(networkName, att.hash)}`);

if (d.compliance.length) {
  const service = new ethers.Wallet(complianceServiceKey(), ethers.provider);
  const rev = "compliance/reports/code-review-v2.pdf";
  const ck = await (wallet.connect(service) as any).recordComplianceCheck(id, sha256File(rev), true);
  await ck.wait();
  d.txs.upgradeReview = ck.hash;
  console.log(`    code review ${rev} recorded (PASS): ${txLink(networkName, ck.hash)}`);
}
const sig = await wallet.confirmTransaction(id);
await sig.wait();
d.txs.upgradeManagerSign = sig.hash;
console.log(`    signed by the manager: ${txLink(networkName, sig.hash)}`);
save(d);
console.log(`\nNext: an employee signs #${id} and clicks Execute in the Web UI. Current version: ${await wallet.version()}`);
