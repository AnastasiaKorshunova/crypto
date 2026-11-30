// Step 1 + 3: deploy MyTokenV1 (logic) and MyTokenProxy pointing at it.
import { network } from "hardhat";
import { save, txLink, addrLink, readImplementation } from "./lib.js";

const { ethers, networkName } = await network.getOrCreate();
const [deployer] = await ethers.getSigners();
const INITIAL_SUPPLY = ethers.parseEther("1000000");

console.log("Network: ", networkName);
console.log("Deployer:", deployer.address);

// 1) Logic contract V1 (its own storage is never used; initializers are disabled).
const v1 = await ethers.deployContract("MyTokenV1");
await v1.waitForDeployment();
const v1Addr = await v1.getAddress();
const v1Tx = v1.deploymentTransaction()!.hash;
console.log("\nMyTokenV1 implementation:", addrLink(networkName, v1Addr));
console.log("  deploy tx:", txLink(networkName, v1Tx));

// 2) Proxy, initialised in the same transaction via initialize(owner, supply).
const initData = v1.interface.encodeFunctionData("initialize", [deployer.address, INITIAL_SUPPLY]);
const proxy = await ethers.deployContract("MyTokenProxy", [v1Addr, initData]);
await proxy.waitForDeployment();
const proxyAddr = await proxy.getAddress();
const proxyTx = proxy.deploymentTransaction()!.hash;
console.log("\nMyTokenProxy (USE THIS ADDRESS in MetaMask):", addrLink(networkName, proxyAddr));
console.log("  deploy tx:", txLink(networkName, proxyTx));

// Talk to the proxy using the V1 ABI.
const token = await ethers.getContractAt("MyTokenV1", proxyAddr);
console.log("\nThrough the proxy:");
console.log("  name/symbol:   ", await token.name(), "/", await token.symbol());
console.log("  owner:         ", await token.owner());
console.log("  totalSupply:   ", ethers.formatEther(await token.totalSupply()), "MTK");
console.log("  deployer bal.: ", ethers.formatEther(await token.balanceOf(deployer.address)), "MTK");
console.log("  implementation:", await readImplementation(ethers.provider, proxyAddr));

save({
  network: networkName,
  deployer: deployer.address,
  implementationV1: v1Addr,
  proxy: proxyAddr,
  txs: { deployV1: v1Tx, deployProxy: proxyTx },
});
