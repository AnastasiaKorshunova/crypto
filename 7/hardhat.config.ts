import hardhatToolboxMochaEthersPlugin from "@nomicfoundation/hardhat-toolbox-mocha-ethers";
import { configVariable, defineConfig } from "hardhat/config";

export default defineConfig({
  plugins: [hardhatToolboxMochaEthersPlugin],
  solidity: {
    profiles: {
      default: {
        version: "0.8.34",
        settings: {
          evmVersion: "paris",
        },
      },
      production: {
        version: "0.8.34",
        settings: {
          evmVersion: "paris",
          optimizer: {
            enabled: true,
            runs: 200,
          },
        },
      },
    },
  },
  // Allure reporting (same approach as allure-pytest in the DWH tests).
  // SUITE=smoke|critical narrows the run by the @smoke / @critical tags in test titles.
  test: {
    mocha: {
      reporter: "allure-mocha",
      reporterOptions: {
        resultsDir: process.env.ALLURE_RESULTS ?? "allure-results",
        extraReporters: "spec",
      },
      ...(process.env.SUITE ? { grep: `@${process.env.SUITE}` } : {}),
    },
  },
  networks: {
    localhost: {
      type: "http",
      chainType: "l1",
      url: "http://127.0.0.1:8545",
    },
    cronosTestnet: {
      type: "http",
      chainType: "l1",
      url: "https://evm-t3.cronos.org",
      chainId: 338,
      accounts: [configVariable("CRONOS_TESTNET_PRIVATE_KEY")],
    },
  },
});
