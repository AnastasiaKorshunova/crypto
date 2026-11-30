import { expect } from "chai";
import { network } from "hardhat";

const { ethers, networkHelpers } = await network.create();
const { loadFixture } = networkHelpers;

const INITIAL_SUPPLY = ethers.parseEther("1000000");
const IMPLEMENTATION_SLOT =
  "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

async function readImpl(proxy: string) {
  const raw = await ethers.provider.getStorage(proxy, IMPLEMENTATION_SLOT);
  return ethers.getAddress("0x" + raw.slice(-40));
}

/** V1 logic + proxy initialised with initialize(owner, supply). Token = proxy with V1 ABI. */
async function deployV1Proxy() {
  const [owner, alice, bob] = await ethers.getSigners();
  const v1 = await ethers.deployContract("MyTokenV1");
  const initData = v1.interface.encodeFunctionData("initialize", [owner.address, INITIAL_SUPPLY]);
  const proxy = await ethers.deployContract("MyTokenProxy", [await v1.getAddress(), initData]);
  const proxyAddr = await proxy.getAddress();
  const token = await ethers.getContractAt("MyTokenV1", proxyAddr);
  return { v1, proxy, proxyAddr, token, owner, alice, bob };
}

/** V1 proxy with some activity (mint, transfer, approve) – the state we must not lose. */
async function deployV1WithActivity() {
  const f = await deployV1Proxy();
  await f.token.mint(f.alice.address, ethers.parseEther("500"));
  await f.token.transfer(f.alice.address, ethers.parseEther("250"));
  await f.token.connect(f.alice).transfer(f.bob.address, ethers.parseEther("100"));
  await f.token.connect(f.alice).approve(f.bob.address, ethers.parseEther("42"));
  return f;
}

describe("MyToken upgradeable (UUPS)", function () {
  describe("V1 behind the proxy", function () {
    it("initializes name, symbol, owner and supply in the proxy's storage", async function () {
      const { token, owner, v1, proxyAddr } = await loadFixture(deployV1Proxy);
      expect(await token.name()).to.equal("MyToken");
      expect(await token.symbol()).to.equal("MTK");
      expect(await token.owner()).to.equal(owner.address);
      expect(await token.totalSupply()).to.equal(INITIAL_SUPPLY);
      expect(await token.balanceOf(owner.address)).to.equal(INITIAL_SUPPLY);
      expect(await readImpl(proxyAddr)).to.equal(await v1.getAddress());
      // the logic contract's own storage stays empty
      expect(await v1.totalSupply()).to.equal(0n);
    });

    it("owner can mint and holders can transfer through the proxy", async function () {
      const { token, owner, alice, bob } = await loadFixture(deployV1Proxy);
      await expect(token.mint(alice.address, 500n))
        .to.emit(token, "Transfer")
        .withArgs(ethers.ZeroAddress, alice.address, 500n);
      await expect(token.transfer(bob.address, 100n)).to.changeTokenBalances(
        ethers, token, [owner, bob], [-100n, 100n],
      );
    });

    it("non-owner cannot mint", async function () {
      const { token, alice } = await loadFixture(deployV1Proxy);
      await expect(token.connect(alice).mint(alice.address, 1n))
        .to.be.revertedWithCustomError(token, "OwnableUnauthorizedAccount")
        .withArgs(alice.address);
    });

    it("version() does not exist yet on V1", async function () {
      const { proxyAddr } = await loadFixture(deployV1Proxy);
      const asV2 = await ethers.getContractAt("MyTokenV2", proxyAddr);
      await expect(asV2.version()).to.be.revert(ethers);
    });
  });

  describe("Initialization security", function () {
    it("proxy cannot be initialized twice", async function () {
      const { token, alice } = await loadFixture(deployV1Proxy);
      await expect(
        token.connect(alice).initialize(alice.address, 1n),
      ).to.be.revertedWithCustomError(token, "InvalidInitialization");
    });

    it("implementation contract itself cannot be initialized (locked in constructor)", async function () {
      const { v1, alice } = await loadFixture(deployV1Proxy);
      await expect(
        v1.connect(alice).initialize(alice.address, 1n),
      ).to.be.revertedWithCustomError(v1, "InvalidInitialization");
    });
  });

  describe("Upgrade authorization", function () {
    it("non-owner cannot upgrade", async function () {
      const { token, alice, proxyAddr, v1 } = await loadFixture(deployV1WithActivity);
      const v2 = await ethers.deployContract("MyTokenV2");
      await expect(token.connect(alice).upgradeToAndCall(await v2.getAddress(), "0x"))
        .to.be.revertedWithCustomError(token, "OwnableUnauthorizedAccount")
        .withArgs(alice.address);
      expect(await readImpl(proxyAddr)).to.equal(await v1.getAddress());
    });

    it("rejects upgrading to an address that is not a UUPS implementation", async function () {
      const { token, alice, proxyAddr, v1 } = await loadFixture(deployV1WithActivity);
      // An EOA has no proxiableUUID() -> UUPSUpgradeable refuses, so the proxy can't be bricked.
      await expect(token.upgradeToAndCall(alice.address, "0x")).to.be.revert(ethers);
      expect(await readImpl(proxyAddr)).to.equal(await v1.getAddress());
    });

    it("upgrade must go through the proxy, not the implementation", async function () {
      const { v1 } = await loadFixture(deployV1WithActivity);
      const v2 = await ethers.deployContract("MyTokenV2");
      await expect(
        v1.upgradeToAndCall(await v2.getAddress(), "0x"),
      ).to.be.revertedWithCustomError(v1, "UUPSUnauthorizedCallContext");
    });
  });

  describe("Upgrade V1 -> V2", function () {
    async function upgraded() {
      const f = await deployV1WithActivity();
      const before = {
        owner: await f.token.balanceOf(f.owner.address),
        alice: await f.token.balanceOf(f.alice.address),
        bob: await f.token.balanceOf(f.bob.address),
        supply: await f.token.totalSupply(),
        allowance: await f.token.allowance(f.alice.address, f.bob.address),
      };
      const v2 = await ethers.deployContract("MyTokenV2");
      const tx = await f.token.upgradeToAndCall(await v2.getAddress(), "0x");
      const tokenV2 = await ethers.getContractAt("MyTokenV2", f.proxyAddr);
      return { ...f, v2, tx, tokenV2, before };
    }

    it("emits Upgraded and points the ERC-1967 slot to V2", async function () {
      const { tx, token, v2, proxyAddr, proxy } = await loadFixture(upgraded);
      await expect(tx).to.emit(token, "Upgraded").withArgs(await v2.getAddress());
      expect(await readImpl(proxyAddr)).to.equal(await v2.getAddress());
      expect(await proxy.proxyImplementation()).to.equal(await v2.getAddress());
    });

    it("keeps balances, totalSupply, allowances and owner unchanged", async function () {
      const { tokenV2, owner, alice, bob, before } = await loadFixture(upgraded);
      expect(await tokenV2.balanceOf(owner.address)).to.equal(before.owner);
      expect(await tokenV2.balanceOf(alice.address)).to.equal(before.alice);
      expect(await tokenV2.balanceOf(bob.address)).to.equal(before.bob);
      expect(await tokenV2.totalSupply()).to.equal(before.supply);
      expect(await tokenV2.allowance(alice.address, bob.address)).to.equal(before.allowance);
      expect(await tokenV2.owner()).to.equal(owner.address);
      // concrete numbers, so a "both zero" bug can't pass
      expect(before.alice).to.equal(ethers.parseEther("650"));
      expect(before.bob).to.equal(ethers.parseEther("100"));
      expect(before.supply).to.equal(INITIAL_SUPPLY + ethers.parseEther("500"));
    });

    it("version() returns \"V2\" through the proxy", async function () {
      const { tokenV2 } = await loadFixture(upgraded);
      expect(await tokenV2.version()).to.equal("V2");
    });

    it("old functionality still works after the upgrade", async function () {
      const { tokenV2, owner, alice, bob } = await loadFixture(upgraded);
      await expect(tokenV2.mint(bob.address, 1n)).to.changeTokenBalance(ethers, tokenV2, bob, 1n);
      await expect(
        tokenV2.connect(bob).transferFrom(alice.address, owner.address, ethers.parseEther("42")),
      ).to.changeTokenBalances(ethers, tokenV2, [alice, owner], [-ethers.parseEther("42"), ethers.parseEther("42")]);
      await expect(tokenV2.connect(alice).mint(alice.address, 1n))
        .to.be.revertedWithCustomError(tokenV2, "OwnableUnauthorizedAccount");
    });

    it("cannot be re-initialized after the upgrade", async function () {
      const { tokenV2, alice } = await loadFixture(upgraded);
      await expect(
        tokenV2.connect(alice).initialize(alice.address, 1n),
      ).to.be.revertedWithCustomError(tokenV2, "InvalidInitialization");
    });
  });
});
