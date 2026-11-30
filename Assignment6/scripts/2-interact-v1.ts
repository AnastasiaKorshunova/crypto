// Step 4: mint + transfer through the proxy while it points at V1.
// Recipient = RECIPIENT env var (e.g. your second MetaMask account), else the 2nd signer.
import { network } from "hardhat";
import { load, save, txLink } from "./lib.js";

const { ethers, networkName } = await network.getOrCreate();
const signers = await ethers.getSigners();
const owner = signers[0];
const d = load(networkName);

const recipient = process.env.RECIPIENT ?? signers[1]?.address;
if (!recipient || !ethers.isAddress(recipient)) {
  throw new Error("Set RECIPIENT=0x... (your second MetaMask account)");
}

const token = await ethers.getContractAt("MyTokenV1", d.proxy, owner);
const fmt = (x: bigint) => ethers.formatEther(x) + " MTK";
const show = async (label: string) => {
  console.log(`\n${label}`);
  console.log("  owner     ", owner.address, fmt(await token.balanceOf(owner.address)));
  console.log("  recipient ", recipient, fmt(await token.balanceOf(recipient)));
  console.log("  totalSupply", fmt(await token.totalSupply()));
};

console.log("Network:", networkName, "| proxy:", d.proxy);
await show("Before:");

const mintTx = await token.mint(recipient, ethers.parseEther("500"));
await mintTx.wait();
console.log("\nmint(recipient, 500 MTK):", txLink(networkName, mintTx.hash));

const transferTx = await token.transfer(recipient, ethers.parseEther("250"));
await transferTx.wait();
console.log("transfer(recipient, 250 MTK):", txLink(networkName, transferTx.hash));

await show("After:");

d.recipient = recipient;
d.txs.mintV1 = mintTx.hash;
d.txs.transferV1 = transferTx.hash;
save(d);
