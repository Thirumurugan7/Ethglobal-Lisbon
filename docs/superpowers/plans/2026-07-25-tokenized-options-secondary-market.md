# Tokenized Options + SwapVM Secondary Market Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the covered-call position a fungible ERC20 (`OptionToken`) issued by a new `TokenizedCoveredCallApp`, and prove it resells on a real SwapVM Aqua-mode AMM — buy → list on SwapVM → a second party buys the option → that party exercises.

**Architecture:** A per-series `OptionToken` ERC20 (issuer-gated mint/burn) minted on `buy` and burned on `exercise` (permissionless — any holder), maintaining the invariant `guard reservation == outstanding option supply`. The certified base is untouched. The secondary market reuses the swapvm sub-project's `GuardedAquaSwapVMRouter` as a plain `[XYCSwap]` Aqua-mode AMM for `optionToken/USDC`.

**Tech Stack:** Solidity 0.8.30, Foundry mainnet fork, OpenZeppelin ERC20, existing `AquaAppBase`/`SolvencyGuard`/`IAqua`, the swapvm sub-project's SwapVM machinery.

## Global Constraints

- Solidity exactly `0.8.30`; `evm_version = "cancun"`.
- **No modification to any certified contract** (`CoveredCallApp`, `SolvencyGuard`, `GuardedXYCApp`, `AquaAppBase`, swapvm `src/`). C is additive: new `src/OptionToken.sol` + `src/TokenizedCoveredCallApp.sol` and new tests.
- `OptionToken` and `TokenizedCoveredCallApp` are MIT.
- Core invariant: **the guard reservation for a series equals that series' outstanding `OptionToken.totalSupply()`.** `buy` reserves+mints `notional`; `exercise(amount)` decrements+burns `amount`; `expire` releases the remainder.
- `exercise` is permissionless — the right to exercise is holding the `OptionToken`. No `holder` field.
- Exercise ordering is load-bearing (mirrors `CoveredCallApp`): drop the guard claim BEFORE pulling collateral; collect the strike (push) before delivering (pull).
- Strike math: `amountIn = ceilDiv(amount * strike, 1e18)` — rounds up, maker-favoring.
- Mainnet-fork tests (real deployed Aqua at `0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a`). Sepolia broadcast is a documented stretch, not required.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/OptionToken.sol` | per-series ERC20; `mint`/`burn` gated to the issuer app |
| `src/TokenizedCoveredCallApp.sol` | issue / exercise / expire tokenized covered calls |
| `test/tokenized/OptionToken.t.sol` | token access-control unit tests (no fork) |
| `test/tokenized/TokenizedCoveredCall.t.sol` | app lifecycle, mainnet fork |
| `swapvm/test/OptionSecondaryMarket.t.sol` | resale via SwapVM Aqua-mode AMM, fork |
| `test/tokenized/TokenizedDemo.t.sol` | narrated resale demo |
| `README.md` | "Tradeable options on SwapVM" section |

---

### Task 1: OptionToken (issuer-gated ERC20)

**Files:**
- Create: `src/OptionToken.sol`
- Test: `test/tokenized/OptionToken.t.sol`

**Interfaces:**
- Consumes: OpenZeppelin `ERC20`
- Produces: `contract OptionToken is ERC20` — `constructor(string name_, string symbol_)` sets `address public immutable issuer = msg.sender`; `function mint(address to, uint256 amount) external` and `function burn(address from, uint256 amount) external`, both gated `onlyIssuer` reverting `OnlyIssuer()`; decimals default 18

- [ ] **Step 1: Write the failing test**

`test/tokenized/OptionToken.t.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {OptionToken} from "../../src/OptionToken.sol";

contract OptionTokenTest is Test {
    OptionToken token;
    address issuer = address(this);
    address alice = makeAddr("alice");

    function setUp() public {
        token = new OptionToken("Aqua Covered Call Option", "aCALL");
    }

    function test_issuerIsDeployer_decimals18() public view {
        assertEq(token.issuer(), issuer);
        assertEq(token.decimals(), 18);
    }

    function test_issuerCanMintAndBurn() public {
        token.mint(alice, 6 ether);
        assertEq(token.balanceOf(alice), 6 ether);
        token.burn(alice, 2 ether);
        assertEq(token.balanceOf(alice), 4 ether);
        assertEq(token.totalSupply(), 4 ether);
    }

    function test_nonIssuerCannotMint() public {
        vm.prank(alice);
        vm.expectRevert(OptionToken.OnlyIssuer.selector);
        token.mint(alice, 1 ether);
    }

    function test_nonIssuerCannotBurn() public {
        token.mint(alice, 1 ether);
        vm.prank(alice);
        vm.expectRevert(OptionToken.OnlyIssuer.selector);
        token.burn(alice, 1 ether);
    }

    function test_transfersLikeNormalErc20() public {
        token.mint(alice, 5 ether);
        vm.prank(alice);
        token.transfer(makeAddr("bob"), 2 ether);
        assertEq(token.balanceOf(alice), 3 ether);
        assertEq(token.balanceOf(makeAddr("bob")), 2 ether);
    }
}
```

- [ ] **Step 2: Run — expect failure**

```bash
forge test --match-contract OptionTokenTest
```
Expected: FAIL — `src/OptionToken.sol` does not exist.

- [ ] **Step 3: Implement**

`src/OptionToken.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title OptionToken
/// @notice One fungible ERC20 per covered-call series. 1 token = the right to 1
///         collateral unit at the strike. Mint/burn are gated to the issuing app.
contract OptionToken is ERC20 {
    error OnlyIssuer();

    address public immutable issuer;

    constructor(string memory name_, string memory symbol_) ERC20(name_, symbol_) {
        issuer = msg.sender;
    }

    modifier onlyIssuer() {
        if (msg.sender != issuer) revert OnlyIssuer();
        _;
    }

    function mint(address to, uint256 amount) external onlyIssuer {
        _mint(to, amount);
    }

    function burn(address from, uint256 amount) external onlyIssuer {
        _burn(from, amount);
    }
}
```

- [ ] **Step 4: Run — expect pass**

```bash
forge test --match-contract OptionTokenTest -vv
```
Expected: 5 PASS.

- [ ] **Step 5: Commit**

```bash
git add src/OptionToken.sol test/tokenized/OptionToken.t.sol
git commit -m "feat: OptionToken - per-series ERC20 with issuer-gated mint/burn"
```

---

### Task 2: TokenizedCoveredCallApp

**Files:**
- Create: `src/TokenizedCoveredCallApp.sol`
- Test: `test/tokenized/TokenizedCoveredCall.t.sol`

**Interfaces:**
- Consumes: `IAqua`, `AquaAppBase`, `ISolvencyGuard` (`reserve`/`decrease`/`release`/`reservationOf`), `OptionToken` (Task 1); the deployed Aqua; `SolvencyGuard(IAqua)`; the base project's `test/ForkBase.sol` pattern
- Produces: `contract TokenizedCoveredCallApp is AquaAppBase` — `constructor(IAqua aqua, ISolvencyGuard guard)`; `Strategy{address maker;address collateral;address strikeAsset;uint256 notional;uint256 strike;uint256 premium;uint40 expiry;bytes32 salt}`; `mapping(bytes32 => address) public optionTokenOf`; `buy(Strategy) returns (address optionToken)`; `exercise(Strategy, uint256 amount) returns (uint256 amountIn)`; `expire(Strategy)`; errors `AlreadyIssued/Expired/NotYetExpired/ZeroAmount/NotIssued/InsufficientShippedCollateral`

- [ ] **Step 1: Read the reference**

Read `src/CoveredCallApp.sol` fully. `TokenizedCoveredCallApp` mirrors its guard integration, exercise ordering (drop-claim-before-pull; push-before-pull), and strike math — but replaces the single `holder`/`outstanding` state with an `OptionToken` whose `totalSupply()` IS the outstanding, and makes `exercise` permissionless.

- [ ] **Step 2: Write the failing lifecycle test**

`test/tokenized/TokenizedCoveredCall.t.sol`. Mainnet fork; real WETH/USDC (`deal`ed). Covers: buy mints notional + reserves; a NON-buyer who received tokens can exercise (permissionless); partial exercise decrements the reservation by exactly the amount and keeps `reservation == totalSupply`; double-buy reverts; expire releases; post-expiry exercise reverts.

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IAqua} from "../../src/vendor/IAqua.sol";
import {ISolvencyGuard} from "../../src/interfaces/ISolvencyGuard.sol";
import {SolvencyGuard} from "../../src/SolvencyGuard.sol";
import {TokenizedCoveredCallApp} from "../../src/TokenizedCoveredCallApp.sol";
import {OptionToken} from "../../src/OptionToken.sol";

contract TokenizedCoveredCallTest is Test {
    IAqua constant AQUA = IAqua(0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a);
    IERC20 constant WETH = IERC20(0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2);
    IERC20 constant USDC = IERC20(0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48);

    SolvencyGuard guard;
    TokenizedCoveredCallApp app;
    TokenizedCoveredCallApp.Strategy s;

    address maker = makeAddr("maker");
    address buyer = makeAddr("buyer");
    address secondary = makeAddr("secondary");

    function setUp() public {
        vm.createSelectFork(vm.rpcUrl("mainnet"));
        guard = new SolvencyGuard(AQUA);
        app = new TokenizedCoveredCallApp(AQUA, ISolvencyGuard(address(guard)));

        deal(address(WETH), maker, 10 ether);
        deal(address(USDC), buyer, 200_000e6);
        deal(address(USDC), secondary, 200_000e6);

        vm.startPrank(maker);
        WETH.approve(address(AQUA), type(uint256).max);
        USDC.approve(address(AQUA), type(uint256).max);
        vm.stopPrank();

        s = TokenizedCoveredCallApp.Strategy({
            maker: maker, collateral: address(WETH), strikeAsset: address(USDC),
            notional: 6 ether, strike: 4_400e6, premium: 300e6,
            expiry: uint40(block.timestamp + 30 days), salt: bytes32(uint256(1))
        });

        address[] memory t = new address[](2); t[0] = address(WETH); t[1] = address(USDC);
        uint256[] memory a = new uint256[](2); a[0] = 6 ether; a[1] = 0;
        vm.prank(maker);
        AQUA.ship(address(app), abi.encode(s), t, a);

        vm.prank(buyer);
        USDC.approve(address(app), type(uint256).max);
        vm.prank(secondary);
        USDC.approve(address(app), type(uint256).max);
    }

    function _hash() internal view returns (bytes32) { return keccak256(abi.encode(s)); }

    function test_buyMintsAndReserves() public {
        vm.prank(buyer);
        address ot = app.buy(s);
        assertEq(OptionToken(ot).balanceOf(buyer), 6 ether, "buyer holds 6 option tokens");
        assertEq(OptionToken(ot).totalSupply(), 6 ether);
        assertEq(guard.totalReserved(maker, address(WETH)), 6 ether, "reservation == supply");
        assertEq(USDC.balanceOf(maker), 300e6, "premium to maker");
    }

    function test_anyHolderCanExercise_permissionless() public {
        vm.prank(buyer);
        address ot = app.buy(s);
        // buyer transfers the option to a secondary holder (simulating a resale)
        vm.prank(buyer);
        OptionToken(ot).transfer(secondary, 6 ether);

        uint256 secWethBefore = WETH.balanceOf(secondary);
        vm.prank(secondary);
        uint256 amountIn = app.exercise(s, 6 ether);

        assertEq(amountIn, 26_400e6, "6 * 4400 strike");
        assertEq(WETH.balanceOf(secondary), secWethBefore + 6 ether, "secondary got collateral");
        assertEq(OptionToken(ot).totalSupply(), 0, "all burned");
        assertEq(guard.totalReserved(maker, address(WETH)), 0, "reservation released");
    }

    function test_partialExercise_reservationTracksSupply() public {
        vm.prank(buyer);
        address ot = app.buy(s);
        vm.prank(buyer);
        app.exercise(s, 2 ether);
        assertEq(OptionToken(ot).totalSupply(), 4 ether);
        assertEq(guard.totalReserved(maker, address(WETH)), 4 ether, "reservation == supply after partial");
    }

    function test_doubleBuyReverts() public {
        vm.prank(buyer);
        app.buy(s);
        vm.prank(secondary);
        vm.expectRevert(TokenizedCoveredCallApp.AlreadyIssued.selector);
        app.buy(s);
    }

    function test_expireReleasesRemainder_thenExerciseReverts() public {
        vm.prank(buyer);
        app.buy(s);
        vm.warp(uint256(s.expiry));
        app.expire(s);
        assertEq(guard.totalReserved(maker, address(WETH)), 0, "expire released");
        vm.prank(buyer);
        vm.expectRevert(TokenizedCoveredCallApp.Expired.selector);
        app.exercise(s, 1 ether);
    }
}
```

- [ ] **Step 3: Run — expect failure**

```bash
source .env && forge test --match-contract TokenizedCoveredCallTest
```
Expected: FAIL — `src/TokenizedCoveredCallApp.sol` does not exist.

- [ ] **Step 4: Implement**

`src/TokenizedCoveredCallApp.sol`:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IAqua} from "./vendor/IAqua.sol";
import {AquaAppBase} from "./vendor/AquaAppBase.sol";
import {ISolvencyGuard} from "./interfaces/ISolvencyGuard.sol";
import {OptionToken} from "./OptionToken.sol";

/// @title TokenizedCoveredCallApp
/// @notice A covered call whose position is a fungible per-series OptionToken.
///         Any token holder can exercise. Invariant: the SolvencyGuard
///         reservation for a series equals that series' outstanding OptionToken
///         supply. No taker callback / reentrancy lock needed — like
///         CoveredCallApp, payment is collected before collateral is delivered.
contract TokenizedCoveredCallApp is AquaAppBase {
    using SafeERC20 for IERC20;
    using Math for uint256;

    error AlreadyIssued();
    error Expired();
    error NotYetExpired();
    error ZeroAmount();
    error NotIssued();
    error InsufficientShippedCollateral(uint256 shipped, uint256 notional);

    event Issued(bytes32 indexed strategyHash, address indexed buyer, address optionToken, uint256 notional, uint256 premium);
    event Exercised(bytes32 indexed strategyHash, address indexed holder, uint256 amount, uint256 amountIn);
    event Settled(bytes32 indexed strategyHash, uint256 released);

    struct Strategy {
        address maker;
        address collateral;
        address strikeAsset;
        uint256 notional;
        uint256 strike;      // strikeAsset units per 1e18 collateral units
        uint256 premium;     // strikeAsset units, total, for the full notional
        uint40 expiry;
        bytes32 salt;
    }

    uint256 private constant _ONE = 1e18;

    ISolvencyGuard public immutable GUARD;
    mapping(bytes32 strategyHash => address optionToken) public optionTokenOf;

    constructor(IAqua aqua, ISolvencyGuard guard) AquaAppBase(aqua) {
        GUARD = guard;
    }

    /// @notice Buy the whole series once: deploy its OptionToken, reserve the
    ///         collateral, take the premium, and mint `notional` option tokens.
    function buy(Strategy calldata s) external returns (address optionToken) {
        bytes32 h = keccak256(abi.encode(s));
        require(block.timestamp < s.expiry, Expired());
        require(s.notional > 0, ZeroAmount());
        require(optionTokenOf[h] == address(0), AlreadyIssued());

        (uint248 shipped,) = AQUA.rawBalances(s.maker, address(this), h, s.collateral);
        require(shipped >= s.notional, InsufficientShippedCollateral(shipped, s.notional));

        optionToken = address(new OptionToken("Aqua Covered Call Option", "aCALL"));
        optionTokenOf[h] = optionToken;

        GUARD.reserve(s.maker, h, s.collateral, s.notional);
        IERC20(s.strikeAsset).safeTransferFrom(msg.sender, s.maker, s.premium);
        OptionToken(optionToken).mint(msg.sender, s.notional);

        emit Issued(h, msg.sender, optionToken, s.notional, s.premium);
    }

    /// @notice Exercise `amount` — permissionless: caller must hold `amount`
    ///         option tokens. Drops the guard claim BEFORE pulling collateral.
    function exercise(Strategy calldata s, uint256 amount) external returns (uint256 amountIn) {
        bytes32 h = keccak256(abi.encode(s));
        address optionToken = optionTokenOf[h];
        require(optionToken != address(0), NotIssued());
        require(block.timestamp < s.expiry, Expired());
        require(amount > 0, ZeroAmount());

        amountIn = (amount * s.strike).ceilDiv(_ONE);

        // reverts if amount > supply; supply IS the outstanding notional
        uint256 remaining = IERC20(optionToken).totalSupply() - amount;

        // 1. give up the collateral claim before taking it
        if (remaining == 0) GUARD.release(s.maker, h, s.collateral);
        else GUARD.decrease(s.maker, h, s.collateral, amount);

        // 2. burn the exercised claim (reverts if caller lacks `amount`)
        OptionToken(optionToken).burn(msg.sender, amount);

        // 3. collect the strike, push it to the maker's Aqua balance
        IERC20(s.strikeAsset).safeTransferFrom(msg.sender, address(this), amountIn);
        IERC20(s.strikeAsset).forceApprove(address(AQUA), amountIn);
        AQUA.push(s.maker, address(this), h, s.strikeAsset, amountIn);

        // 4. deliver the collateral
        AQUA.pull(s.maker, h, s.collateral, amount, msg.sender);

        emit Exercised(h, msg.sender, amount, amountIn);
    }

    /// @notice After expiry, release whatever reservation remains. Unexercised
    ///         option tokens can no longer be exercised (see `exercise` expiry check).
    function expire(Strategy calldata s) external {
        bytes32 h = keccak256(abi.encode(s));
        require(optionTokenOf[h] != address(0), NotIssued());
        require(block.timestamp >= s.expiry, NotYetExpired());

        uint256 released = GUARD.reservationOf(s.maker, s.collateral, address(this), h);
        if (released > 0) GUARD.release(s.maker, h, s.collateral);

        emit Settled(h, released);
    }
}
```

- [ ] **Step 5: Run — expect pass**

```bash
source .env && forge test --match-contract TokenizedCoveredCallTest -vvv
```
Expected: all 5 PASS. If a WETH-transfer wei-rounding trips an exact assertion, note it — real WETH is not rebasing, so amounts should be exact; investigate rather than loosen.

- [ ] **Step 6: Commit**

```bash
git add src/TokenizedCoveredCallApp.sol test/tokenized/TokenizedCoveredCall.t.sol
git commit -m "feat: TokenizedCoveredCallApp - ERC20 option, permissionless exercise"
```

---

### Task 3: Resale on a SwapVM Aqua-mode AMM (the market layer)

The hardest task — it constructs an Aqua-mode SwapVM AMM for `optionToken/USDC` and runs a full resale. Reuse the proven manual order-construction from the swapvm sub-project rather than re-deriving it.

**Files:**
- Create: `swapvm/test/OptionSecondaryMarket.t.sol`

**Interfaces:**
- Consumes: `TokenizedCoveredCallApp`/`OptionToken` (via the swapvm `ryukendo/` remap → `../src`); the swapvm `GuardedAquaSwapVMRouter`, `MockTaker`, `ProgramBuilder`, `Opcode`, `MakerTraitsLib`, `TakerTraitsLib` (all already vendored/built in `swapvm/`); real Aqua on a fork
- Produces: nothing downstream

- [ ] **Step 1: Read the two references**

Read `swapvm/script/sepolia/SwapVMOnchainDemo.sol` (the proven manual Aqua-mode order construction: build `[XYCSwap, Salt]` program, `MakerTraitsLib.build`, `aqua.ship(router, abi.encode(order), tokens, amounts)`, and swap via `MockTaker` with `TakerTraitsLib`-built taker data) and `swapvm/test/SwapVMSolvency.t.sol` (assertion style). Your pool program is **plain `[XYCSwap, Salt]` — NO `SolvencyGuard` opcode** (option tokens aren't reserved collateral).

- [ ] **Step 2: Write the resale test**

`swapvm/test/OptionSecondaryMarket.t.sol`, mainnet fork. Flow:
1. Deploy `SolvencyGuard`, `TokenizedCoveredCallApp`; the collateral maker ships WETH; `buyer1` buys → holds `optionToken`.
2. `buyer1` becomes the AMM LP: approves Aqua for `optionToken`+USDC, ships them to `GuardedAquaSwapVMRouter` under a plain `[XYCSwap, Salt]` Aqua-mode order (buyer1 is the order's maker). Fund `buyer1` with USDC via `deal`.
3. `buyer2` (via a `MockTaker`) swaps USDC → `optionToken` on that pool.
4. Assert `buyer2` now holds `optionToken` and `buyer1`'s USDC balance rose (sold the option).
5. `buyer2` exercises the bought options → burns them, pays strike, receives WETH collateral. Assert collateral delivered and the guard reservation dropped by the exercised amount.

Because the exact Aqua-mode order/taker construction is intricate, **adapt `SwapVMOnchainDemo.sol`'s helper logic** (it is proven to work on a fork and on Sepolia) — do not invent a new construction. If the pool swap or ship fights you after genuine effort, report BLOCKED with the exact revert and where; do not fake the resale.

- [ ] **Step 3: Run against the fork**

```bash
cd swapvm && source .env && forge test --match-contract OptionSecondaryMarket -vvv
```
Expected: PASS — the option was minted, resold on SwapVM, and exercised by the secondary buyer. If `swapOut`/`swapIn` reverts on token funding rather than logic, raise the relevant `deal`.

- [ ] **Step 4: Commit**

```bash
git add swapvm/test/OptionSecondaryMarket.t.sol
git commit -m "test: covered-call option resold on a SwapVM AMM, then exercised"
```

---

### Task 4: Narrated demo + README

**Files:**
- Create: `test/tokenized/TokenizedDemo.t.sol`
- Modify: `README.md`

**Interfaces:**
- Consumes: everything above
- Produces: nothing

- [ ] **Step 1: Narrated demo (fork test)**

`test/tokenized/TokenizedDemo.t.sol` — a mainnet-fork test that `console2.log`s the resale story, every number read from live state: (1) maker ships collateral; (2) buyer1 buys → mints N option tokens, premium to maker, N collateral reserved; (3) buyer1 transfers/sells the option to a secondary holder (a plain transfer stands in for the SwapVM trade, which the Task-3 test proves end-to-end — keep this demo self-contained and fast); (4) the secondary holder exercises → burns tokens, pays strike, receives collateral; (5) reservation released. Keep real assertions (supply, reservation==supply, exercise payout `26_400e6`, collateral delivered). End with a line: the option was issued, changed hands, and was exercised by a party that never bought it from the writer.

- [ ] **Step 2: Run it**

```bash
source .env && forge test --match-contract TokenizedDemo -vv
```
Expected: the five stages print with live numbers.

- [ ] **Step 3: README section**

Add "Tradeable options on SwapVM" to `README.md`: the thesis (the covered call is a fungible `OptionToken`, so it resells on a real SwapVM AMM and any holder can exercise; the guard reservation always equals outstanding supply); that the base `CoveredCallApp` is unchanged (this is an additive tokenized variant); the resale is proven end-to-end on a mainnet fork in `swapvm/test/OptionSecondaryMarket.t.sol`; the run commands. No overstatement, no audit claims.

- [ ] **Step 4: Verify and commit**

```bash
source .env && forge test --match-path 'test/tokenized/*' -vv
cd swapvm && source .env && forge test --match-contract OptionSecondaryMarket -vv && cd ..
git add test/tokenized/TokenizedDemo.t.sol README.md
git commit -m "feat: tokenized-option resale demo and README section"
```

---

## Self-Review

**Spec coverage.** `OptionToken` issuer-gated ERC20 → Task 1; `TokenizedCoveredCallApp` buy/exercise/expire with the reservation==supply invariant and permissionless exercise → Task 2; secondary market on a SwapVM Aqua-mode AMM → Task 3; narrated demo + README → Task 4; base-untouched → honored (only new `src/` files + new tests); mainnet-fork primary, Sepolia stretch → Task 3/4 are fork; every error-handling row of the spec maps to a Task-2 test (`AlreadyIssued`, `Expired`, `NotYetExpired`, `OnlyIssuer`, insufficient balance).

**Deliberate deferral (not a placeholder).** Task 3 instructs the implementer to *read and adapt* `SwapVMOnchainDemo.sol`'s proven Aqua-mode construction rather than transcribing a fresh 200-line order-building block — that construction is already certified in the swapvm sub-project and must be reused, not reinvented; the file to read and the exact program shape (`[XYCSwap, Salt]`, no guard opcode) are named.

**Type consistency.** `Strategy` field list is identical in Task 2's code, test, and the spec. `OptionToken(name_, symbol_)` ctor + `mint(to,amount)`/`burn(from,amount)`/`issuer` match across Tasks 1–3. `guard.reserve/decrease/release/reservationOf/totalReserved` match the base `SolvencyGuard`/`ISolvencyGuard` signatures. `optionTokenOf(bytes32)→address`, `buy(Strategy)→address`, `exercise(Strategy,uint256)→uint256`, `expire(Strategy)` are consistent between Task 2 and Tasks 3–4. Exercise ordering (release/decrease → burn → push → pull) matches `CoveredCallApp`'s load-bearing sequence.
