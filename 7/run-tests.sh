#!/bin/bash
# Runs smoke, critical and full suite; each run produces its own Allure report
# (same structure as the DWH tests: allure-results/<suite> -> allure-reports/<suite>).
set -e
cd "$(dirname "$0")"
rm -rf allure-results allure-reports
for suite in smoke critical full_suite; do
  echo "=== $suite ==="
  if [ "$suite" = full_suite ]; then
    ALLURE_RESULTS=allure-results/$suite npx hardhat test mocha
  else
    SUITE=$suite ALLURE_RESULTS=allure-results/$suite npx hardhat test mocha
  fi
  HH=$(npx hardhat --version 2>/dev/null | tail -1)
  cat > allure-results/$suite/environment.properties <<PROPS
Project=Assignment 7 - Multi-Signature Wallet
Contract=MultiSigWallet.sol
Solidity=0.8.34 (evm: paris)
Framework=Hardhat $HH + Mocha + ethers v6 + chai
Network=Hardhat in-process EVM (EDR)
Wallet.policy=3 owners, 2-of-3 approvals
Suite=$suite
PROPS
  allure generate allure-results/$suite -o allure-reports/$suite --clean --single-file >/dev/null
done
echo "Reports: allure-reports/{smoke,critical,full_suite}/index.html"
