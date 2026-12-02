// Deploys the corporate treasury behind a UUPS proxy, gives it an ERC-20 (TestToken or an existing TOKEN), funds everything.
//
//   EMPLOYEES=0xEmployee1,0xEmployee2 LIMIT=2 FUND_OWNERS=2 npm run deploy
//
//   EMPLOYEES     employee addresses (MetaMask accounts) — they prepare and check payments in the Web UI
//   MANAGERS      extra managers (the deployer is always a manager)
//   LIMIT         TCRO amount above which a manager must sign (default 2)
//   FUND_OWNERS   TCRO sent to every employee for gas (default 0 = don't send)
//   WALLET_FUND   TCRO deposited into the treasury (default 6)
//   NO_COMPLIANCE=1  deploy without the compliance (screening) service
//   TOKEN         existing ERC-20 (e.g. MyToken from assignment 6) — the deployer transfers TOKEN_FUND of it to the
//                 treasury instead of deploying TestToken (default: deploy TestToken, 10 000 TTT)
//   TOKEN_FUND    amount of TOKEN sent to the treasury (default 10000)
// The compliance service gets its own bot key (.compliance-service.json, git-ignored) and 1 TCRO for gas.
import fs from "node:fs";
import { network } from "hardhat";
import { save, txLink, addrLink, complianceServiceKey } from "./lib.js";

const { ethers, networkName } = await network.getOrCreate();
const [deployer] = await ethers.getSigners();

const parse = (v?: string) =>
  (v ?? "").split(",").map((s) => s.trim()).filter(Boolean).map((a) => {
    if (!ethers.isAddress(a)) throw new Error(`Not an address: ${a}`);
    return ethers.getAddress(a);
  });
const employees = parse(process.env.EMPLOYEES);
if (employees.length === 0) throw new Error("Set EMPLOYEES=0x...,0x... (MetaMask accounts of the employees)");
const managers = [deployer.address, ...parse(process.env.MANAGERS).filter((a) => a !== deployer.address)];
const limit = process.env.LIMIT ?? "2";
const fundOwners = process.env.FUND_OWNERS ?? "0";
const walletFund = process.env.WALLET_FUND ?? "6";
const service = process.env.NO_COMPLIANCE ? null : new ethers.Wallet(complianceServiceKey(true));
const compliance = service ? [service.address] : [];

console.log("Network:   ", networkName);
console.log("Managers:  ", managers.join(", "), "(deployer = manager, no admin rights)");
console.log("Employees: ", employees.join(", "));
console.log("Compliance:", compliance.join(", ") || "(none)");
console.log("Policy:     2 signatures, >=1 employee; manager above", limit, "TCRO, for token/fiat/contract calls, team changes and upgrades");

const txs: Record<string, string> = {};

// 1) Implementation (logic). Its own storage is never used; initializers are disabled in its constructor.
const impl = await ethers.deployContract("MultiSigWallet");
await impl.waitForDeployment();
const implAddr = await impl.getAddress();
txs.deployImplementation = impl.deploymentTransaction()!.hash;
console.log("\nMultiSigWallet implementation v1:", addrLink(networkName, implAddr));
console.log("  deploy tx:", txLink(networkName, txs.deployImplementation));

// 2) Proxy = the treasury, initialised in the same transaction.
const init = impl.interface.encodeFunctionData("initialize", [employees, managers, compliance, ethers.parseEther(limit)]);
const proxy = await ethers.deployContract("MultiSigProxy", [implAddr, init]);
await proxy.waitForDeployment();
const walletAddr = await proxy.getAddress();
txs.deployProxy = proxy.deploymentTransaction()!.hash;
console.log("\nTREASURY (MultiSigProxy) — use this address:", addrLink(networkName, walletAddr));
console.log("  deploy tx:", txLink(networkName, txs.deployProxy));

let tokenAddr: string;
let tokenSymbol: string;
if (process.env.TOKEN) {
  const ERC20 = ["function symbol() view returns (string)", "function decimals() view returns (uint8)",
    "function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"];
  tokenAddr = ethers.getAddress(process.env.TOKEN);
  const token = new ethers.Contract(tokenAddr, ERC20, deployer);
  tokenSymbol = await token.symbol();
  const amount = ethers.parseUnits(process.env.TOKEN_FUND ?? "10000", await token.decimals());
  if ((await token.balanceOf(deployer.address)) < amount) throw new Error(`Deployer has not enough ${tokenSymbol}`);
  const t = await token.transfer(walletAddr, amount);
  await t.wait();
  txs.fundTreasuryToken = t.hash;
  console.log(`\nExisting token ${tokenSymbol}:`, addrLink(networkName, tokenAddr));
  console.log(`Transferred ${process.env.TOKEN_FUND ?? "10000"} ${tokenSymbol} to the treasury:`, txLink(networkName, t.hash));
} else {
  const token = await ethers.deployContract("TestToken", [walletAddr, ethers.parseEther("10000")]);
  await token.waitForDeployment();
  tokenAddr = await token.getAddress();
  tokenSymbol = "TTT";
  txs.deployToken = token.deploymentTransaction()!.hash;
  console.log("\nTestToken (TTT, 10 000 minted to the treasury):", addrLink(networkName, tokenAddr));
}

const dep = await deployer.sendTransaction({ to: walletAddr, value: ethers.parseEther(walletFund) });
await dep.wait();
txs.depositToWallet = dep.hash;
console.log(`Deposited ${walletFund} TCRO into the treasury:`, txLink(networkName, dep.hash));

if (service) {
  const t = await deployer.sendTransaction({ to: service.address, value: ethers.parseEther("1") });
  await t.wait();
  txs.gasForComplianceService = t.hash;
  console.log("Sent 1 TCRO for gas to the compliance service:", txLink(networkName, t.hash));
}
if (Number(fundOwners) > 0) {
  for (const m of [...employees, ...managers.slice(1)]) {
    const t = await deployer.sendTransaction({ to: m, value: ethers.parseEther(fundOwners) });
    await t.wait();
    txs[`gasFor_${m}`] = t.hash;
    console.log(`Sent ${fundOwners} TCRO for gas to ${m}:`, txLink(networkName, t.hash));
  }
}

const w = await ethers.getContractAt("MultiSigWallet", walletAddr);
console.log("\nThrough the proxy: version", await w.version(), "| members", (await w.getOwners()).length, "| limit", ethers.formatEther(await w.largePaymentLimit()), "TCRO");

save({ network: networkName, deployer: deployer.address, wallet: walletAddr, implementation: implAddr, token: tokenAddr, tokenSymbol,
  employees, managers, compliance, largePaymentLimit: limit, txs });

const chainId = Number((await ethers.provider.getNetwork()).chainId);
const fromBlock = (await ethers.provider.getTransactionReceipt(txs.deployImplementation))!.blockNumber;
fs.writeFileSync("web/config.js", `window.MULTISIG_CONFIG = ${JSON.stringify({ chainId, wallet: walletAddr, token: tokenAddr, fromBlock }, null, 2)};\n`);
console.log("Wrote web/config.js\n\nNext: employee 1 prepares payments in the Web UI (npm run web), then npm run compliance");
