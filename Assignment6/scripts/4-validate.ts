// Step 7: read-only validation after the upgrade (good for screenshots/logs).
import { network } from "hardhat";
import { load, addrLink, txLink, readImplementation } from "./lib.js";

const { ethers, networkName } = await network.getOrCreate();
const d = load(networkName);
const token = await ethers.getContractAt("MyTokenV2", d.proxy);
const impl = await readImplementation(ethers.provider, d.proxy);

console.log("=== MyToken upgrade validation ===");
console.log("Network:          ", networkName);
console.log("Proxy:            ", addrLink(networkName, d.proxy));
console.log("V1 implementation:", d.implementationV1);
console.log("V2 implementation:", d.implementationV2 ?? "(not upgraded yet)");
console.log("Current impl slot:", impl, impl.toLowerCase() === d.implementationV2?.toLowerCase() ? "== V2 ✔" : "");
console.log("Name / symbol:    ", await token.name(), "/", await token.symbol());
console.log("Owner:            ", await token.owner());
console.log("Total supply:     ", ethers.formatEther(await token.totalSupply()), "MTK");
for (const [label, a] of [["Deployer", d.deployer], ["Recipient", d.recipient]] as const) {
  if (a) console.log(`${label} balance:`.padEnd(19), a, ethers.formatEther(await token.balanceOf(a)), "MTK");
}
try {
  console.log("version():        ", await token.version());
} catch {
  console.log("version():         reverted — proxy still on V1");
}
console.log("\nTransactions:");
for (const [k, h] of Object.entries(d.txs)) console.log(" ", k.padEnd(12), txLink(networkName, h));
