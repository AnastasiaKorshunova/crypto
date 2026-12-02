// Sends executeTransaction(TX) on-chain even if the policy is not met, to record the refusal as evidence.
//   TX=2 npm run try-execute
import { network } from "hardhat";
import { load, save, txLink } from "./lib.js";

const { ethers, networkName } = await network.getOrCreate();
const d = load(networkName);
const wallet = await ethers.getContractAt("MultiSigWallet", d.wallet);
const id = BigInt(process.env.TX ?? "2");
const s = await wallet.getApprovalStatus(id);
console.log(`#${id}: signatures=${s.total} (employees ${s.employees}, managers ${s.managers}), managerRequired=${s.managerRequired}, ready=${s.ready}`);
try {
  await wallet.executeTransaction.staticCall(id);
  console.log("Policy satisfied — execute it from the Web UI.");
} catch (e: any) {
  const err = wallet.interface.parseError(e.data ?? "0x");
  console.log("Contract says:", err ? `${err.name}(${err.args.join(", ")})` : e.shortMessage);
  try {
    const tx = await wallet.executeTransaction(id, { gasLimit: 200_000 });
    await tx.wait();
  } catch (e2: any) {
    const hash = e2.receipt?.hash ?? e2.transactionHash ?? e2.transaction?.hash;
    if (hash) { d.txs[`refused_${id}_${err?.name ?? "revert"}`] = hash; console.log("Reverted on-chain:", txLink(networkName, hash)); save(d); }
  }
}
