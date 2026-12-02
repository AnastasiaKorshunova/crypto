// Prints the full state of the multisig: owners, threshold, balances and every transaction.
import { network } from "hardhat";
import { load, addrLink } from "./lib.js";

const { ethers, networkName } = await network.getOrCreate();
const d = load(networkName);
const wallet = await ethers.getContractAt("MultiSigWallet", d.wallet);
const token = new ethers.Contract(d.token, ["function balanceOf(address) view returns (uint256)"], ethers.provider);
const SYM = d.tokenSymbol ?? "TTT";

const ROLES = ["-", "Employee", "Manager", "Compliance"];
const members = await wallet.getOwners();
console.log("Treasury (proxy):", addrLink(networkName, d.wallet));
const impl = "0x" + (await ethers.provider.getStorage(d.wallet, "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc")).slice(-40);
console.log("Implementation: ", impl, "| version", await wallet.version());
for (const m of members) console.log(`  ${ROLES[Number(await wallet.roleOf(m))].padEnd(8)} ${m}`);
console.log("Large-payment limit:", ethers.formatEther(await wallet.largePaymentLimit()), "TCRO");
console.log("Balance:       ", ethers.formatEther(await ethers.provider.getBalance(d.wallet)), "TCRO");
console.log("Token balance: ", ethers.formatEther(await token.balanceOf(d.wallet)), SYM);
if (d.recipient) {
  console.log(`Recipient ${d.recipient}:`, ethers.formatEther(await token.balanceOf(d.recipient)), SYM);
}

const n = await wallet.getTransactionCount();
console.log(`\nTransactions (${n}):`);
for (let i = 0n; i < n; i++) {
  const [to, value, data, executed, proposer, count] = await wallet.getTransaction(i);
  const who = await wallet.getConfirmations(i);
  const st = await wallet.getApprovalStatus(i);
  const ck = await wallet.getComplianceCheck(i);
  const docs = await wallet.getDocuments(i);
  console.log(`#${i} ${executed ? "EXECUTED" : "PENDING "} to=${to} value=${ethers.formatEther(value)} TCRO data=${data.length > 10 ? data.slice(0, 10) + "…" : data}`);
  console.log(`    proposer=${proposer} signatures=${count} (emp ${st.employees}, mgr ${st.managers}) managerRequired=${st.managerRequired}: ${who.join(", ")}`);
  console.log(`    compliance=${["none", "PASSED", "FAILED"][Number(ck.status)]} report=${ck.reportHash}`);
  for (const doc of docs) console.log(`    document ${doc.docType} sha256=${doc.sha256Hash} at ${new Date(Number(doc.addedAt) * 1000).toISOString()}`);
}

const ev = await wallet.queryFilter(wallet.filters.ExecuteTransaction(), -9000).catch(() => []);
for (const e of ev) console.log(`ExecuteTransaction #${e.args.txId} by ${e.args.owner}: ${e.transactionHash}`);
