// The manager (deployer key) signs proposals.
//   TX=1,2   sign these ids; without TX: every open proposal that passed screening and still needs the manager
import { network } from "hardhat";
import { load, save, txLink } from "./lib.js";

const { ethers, networkName } = await network.getOrCreate();
const [me] = await ethers.getSigners();
const d = load(networkName);
const wallet = await ethers.getContractAt("MultiSigWallet", d.wallet);
const n = await wallet.getTransactionCount();
const ids = process.env.TX ? process.env.TX.split(",").map((x) => BigInt(x.trim())) : [...Array(Number(n)).keys()].map(BigInt);

for (const id of ids) {
  const [, , , executed] = await wallet.getTransaction(id);
  const s = await wallet.getApprovalStatus(id);
  if (executed || (await wallet.isConfirmed(id, me.address))) continue;
  if (!process.env.TX && !(s.managerRequired && s.managers === 0n && s.complianceOk)) continue;
  try {
    const tx = await wallet.confirmTransaction(id, { gasLimit: 150_000 });
    await tx.wait();
    d.txs[`managerSign_${id}`] = tx.hash;
    console.log(`#${id} signed by the manager: ${txLink(networkName, tx.hash)}`);
  } catch (e: any) {
    const hash = e.receipt?.hash ?? e.transactionHash ?? e.transaction?.hash;
    if (hash) { d.txs[`managerSignRefused_${id}`] = hash; console.log(`#${id} manager signature refused on-chain (screening not passed): ${txLink(networkName, hash)}`); }
    else console.log(`#${id} refused: ${e.shortMessage ?? e.message}`);
  }
}
save(d);
