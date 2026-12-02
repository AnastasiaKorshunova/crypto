// Connector for the EXTERNAL compliance (sanctions screening) provider.
// The provider delivers, per invoice, a PDF report and a verdict (compliance/results.json).
// This script does no screening itself: it finds the proposal that carries that invoice (by its SHA-256),
// hashes the report PDF and records PASS/FAIL on-chain with the service's own key.
import fs from "node:fs";
import { network } from "hardhat";
import { load, save, txLink, sha256File, complianceServiceKey } from "./lib.js";

const { ethers, networkName } = await network.getOrCreate();
const d = load(networkName);
const service = new ethers.Wallet(complianceServiceKey(), ethers.provider);
const wallet = (await ethers.getContractAt("MultiSigWallet", d.wallet)).connect(service) as any;
const { provider, results } = JSON.parse(fs.readFileSync("compliance/results.json", "utf8"));
const verdictByInvoice = new Map<string, any>(results.map((r: any) => [sha256File(r.invoice), r]));

console.log(`Compliance service ${service.address} | results from: ${provider}\n`);
const n = await wallet.getTransactionCount();
for (let id = 0n; id < n; id++) {
  const [, , , executed] = await wallet.getTransaction(id);
  if (executed || Number((await wallet.getComplianceCheck(id)).status) !== 0) continue;
  const docs = await wallet.getDocuments(id);
  const r = docs.map((x: any) => verdictByInvoice.get(x.sha256Hash)).find(Boolean);
  if (!r) { console.log(`#${id}: no screening result yet (no known invoice attached) — skipped`); continue; }
  const hash = sha256File(r.report);
  const tx = await wallet.recordComplianceCheck(id, hash, r.result === "PASS");
  await tx.wait();
  d.txs[`check_${id}_${r.result}`] = tx.hash;
  console.log(`#${id} ${r.result}  invoice ${r.invoice}\n    report ${r.report} sha256 ${hash}\n    recorded: ${txLink(networkName, tx.hash)}`);
}
save(d);
