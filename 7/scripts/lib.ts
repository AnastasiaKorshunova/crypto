import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export interface Deployment {
  network: string;
  deployer: string;
  wallet: string; // the proxy — the treasury's permanent address
  implementation: string;
  implementationV2?: string;
  token: string;
  tokenSymbol?: string;
  employees: string[];
  managers: string[];
  compliance: string[];
  largePaymentLimit: string; // in TCRO
  recipient?: string;
  txs: Record<string, string>;
}

const file = (networkName: string) => path.join(process.cwd(), "deployments", `${networkName}.json`);

export function load(networkName: string): Deployment {
  const f = file(networkName);
  if (!fs.existsSync(f)) throw new Error(`No ${f}. Run scripts/1-deploy.ts on this network first.`);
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

export const txLink = (net: string, hash: string) => (EXPLORERS[net] ? `${EXPLORERS[net]}/tx/${hash}` : hash);
export const addrLink = (net: string, a: string) => (EXPLORERS[net] ? `${EXPLORERS[net]}/address/${a}` : a);

/** SHA-256 of a file, as 0x-prefixed hex (same value as `shasum -a 256 <file>`). */
export function sha256File(file: string): string {
  return "0x" + crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

/**
 * Key of the automated compliance (sanctions screening) service. It is a bot key, not a person's:
 * generated once and kept in a git-ignored file next to the project.
 */
const SERVICE_KEY_FILE = path.join(process.cwd(), ".compliance-service.json");
export function complianceServiceKey(create = false): string {
  if (fs.existsSync(SERVICE_KEY_FILE)) return JSON.parse(fs.readFileSync(SERVICE_KEY_FILE, "utf8")).privateKey;
  if (!create) throw new Error("No .compliance-service.json — run scripts/1-deploy.ts first.");
  const pk = "0x" + crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(SERVICE_KEY_FILE, JSON.stringify({ note: "Testnet-only key of the demo compliance service", privateKey: pk }, null, 2) + "\n", { mode: 0o600 });
  return pk;
}
