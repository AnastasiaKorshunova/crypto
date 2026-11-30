import fs from "node:fs";
import path from "node:path";

export const IMPLEMENTATION_SLOT =
  "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc"; // ERC-1967

export interface Deployment {
  network: string;
  deployer: string;
  implementationV1: string;
  proxy: string;
  implementationV2?: string;
  recipient?: string;
  txs: Record<string, string>;
}

const file = (networkName: string) =>
  path.join(process.cwd(), "deployments", `${networkName}.json`);

export function load(networkName: string): Deployment {
  const f = file(networkName);
  if (!fs.existsSync(f)) {
    throw new Error(`No ${f}. Run scripts/1-deploy-v1.ts on this network first.`);
  }
  return JSON.parse(fs.readFileSync(f, "utf8"));
}

export function save(d: Deployment) {
  const f = file(d.network);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(d, null, 2) + "\n");
  console.log(`\nSaved -> deployments/${d.network}.json`);
}

const EXPLORERS: Record<string, string> = {
  cronosTestnet: "https://explorer.cronos.org/testnet",
};

export const txLink = (net: string, hash: string) =>
  EXPLORERS[net] ? `${EXPLORERS[net]}/tx/${hash}` : hash;
export const addrLink = (net: string, a: string) =>
  EXPLORERS[net] ? `${EXPLORERS[net]}/address/${a}` : a;

/** Reads the implementation address straight from the proxy's ERC-1967 storage slot. */
export async function readImplementation(provider: any, proxy: string): Promise<string> {
  const raw: string = await provider.getStorage(proxy, IMPLEMENTATION_SLOT);
  return "0x" + raw.slice(-40);
}
