// Steps 5–6: deploy MyTokenV2 and point the proxy at it (UUPS upgradeToAndCall).
import { network } from "hardhat";
import { load, save, txLink, addrLink, readImplementation } from "./lib.js";

const { ethers, networkName } = await network.getOrCreate();
const [owner] = await ethers.getSigners();
const d = load(networkName);
const holders = [...new Set([d.deployer, ...(d.recipient ? [d.recipient] : [])])];

const asV1 = await ethers.getContractAt("MyTokenV1", d.proxy, owner);
const snapshot = async () => ({
  totalSupply: await asV1.totalSupply(),
  owner: await asV1.owner(),
  balances: Object.fromEntries(
    await Promise.all(holders.map(async (h) => [h, await asV1.balanceOf(h)] as const)),
  ) as Record<string, bigint>,
});

const before = await snapshot();
const implBefore = await readImplementation(ethers.provider, d.proxy);
console.log("Network:", networkName, "| proxy:", d.proxy);
console.log("Implementation before:", implBefore);

const v2 = await ethers.deployContract("MyTokenV2");
await v2.waitForDeployment();
const v2Addr = await v2.getAddress();
const v2Tx = v2.deploymentTransaction()!.hash;
console.log("\nMyTokenV2 implementation:", addrLink(networkName, v2Addr));
console.log("  deploy tx:", txLink(networkName, v2Tx));

// The upgrade function lives in the implementation (UUPS) and is called through the proxy.
const upgradeTx = await asV1.upgradeToAndCall(v2Addr, "0x");
const receipt = await upgradeTx.wait();
console.log("\nUPGRADE tx:", txLink(networkName, upgradeTx.hash), "| status:", receipt!.status);

const implAfter = await readImplementation(ethers.provider, d.proxy);
console.log("Implementation after: ", implAfter);
if (implAfter.toLowerCase() !== v2Addr.toLowerCase()) throw new Error("Upgrade failed: slot != V2");

const after = await snapshot();
console.log("\nState check (before -> after):");
let ok = before.totalSupply === after.totalSupply && before.owner === after.owner;
console.log("  totalSupply", ethers.formatEther(before.totalSupply), "->", ethers.formatEther(after.totalSupply));
console.log("  owner      ", before.owner, "->", after.owner);
for (const h of holders) {
  const same = before.balances[h] === after.balances[h];
  ok &&= same;
  console.log(`  ${h}`, ethers.formatEther(before.balances[h]), "->", ethers.formatEther(after.balances[h]), same ? "OK" : "CHANGED!");
}
if (!ok) throw new Error("State changed during upgrade!");
console.log("All balances unchanged ✔");

const asV2 = await ethers.getContractAt("MyTokenV2", d.proxy);
console.log("version() through proxy:", await asV2.version());

d.implementationV2 = v2Addr;
d.txs.deployV2 = v2Tx;
d.txs.upgrade = upgradeTx.hash;
save(d);
