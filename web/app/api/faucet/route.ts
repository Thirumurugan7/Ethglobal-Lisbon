import { NextResponse } from "next/server";
import { createTestClient, http, parseUnits, publicActions, walletActions, type Address } from "viem";
import { FORK_AAVE_POOL, FORK_WETH, NETWORKS } from "@/config/networks";
import { aavePoolAbi, erc20Abi } from "@/lib/abis";
import { anvilFork } from "@/lib/fork-chain";

// Server-only route: talks to the local anvil fork's admin RPCs. Never used
// against Sepolia (no faucet there — see NetworkConfig.isFork guard below).
export const runtime = "nodejs";

// --- Whales, verified live against a running fork -------------------------
// Checked with `anvil --fork-url $ETH_RPC_URL --chain-id 31337` (ETH_RPC_URL
// from repo .env, an mainnet RPC) at block ~25,610,759, via
// `cast call <token> "balanceOf(address)(uint256)" <candidate> --rpc-url http://localhost:8545`.
//
// USDC whale (Binance-linked hot wallet): balance ~142.2M USDC at check time.
const WHALE_USDC: Address = "0xF977814e90dA44bFA03b6295A0616a897441aceC";
// WETH whale: balance ~14,733 WETH at check time. Rather than also hunting
// for a large *aEthWETH* holder, this whale's WETH is supplied to the real
// Aave v3 Pool (`FORK_AAVE_POOL`) with `onBehalfOf = <user>` — Aave mints the
// resulting aTokens directly to `onBehalfOf`, not to the caller, so this
// mints real aEthWETH straight to the faucet recipient. Verified live: supplying
// 1 WETH from this whale via `supply(WETH, 1e18, <test address>, 0)` minted
// ~1 aEthWETH to the test address.
const WHALE_WETH: Address = "0x8EB8a3b98659Cce290402893d0123abb75E3ab28";

const FAUCET_ETH_WEI = parseUnits("10", 18);
const FAUCET_USDC = parseUnits("5000", 6);
const FAUCET_WETH_FOR_SUPPLY = parseUnits("5", 18);

function client() {
  return createTestClient({ chain: anvilFork, mode: "anvil", transport: http(NETWORKS.fork.rpcUrl) })
    .extend(publicActions)
    .extend(walletActions);
}

export async function POST(req: Request) {
  let address: unknown;
  try {
    ({ address } = await req.json());
  } catch {
    return NextResponse.json({ ok: false, error: "invalid JSON body" }, { status: 400 });
  }
  if (typeof address !== "string" || !address.startsWith("0x")) {
    return NextResponse.json({ ok: false, error: "address required" }, { status: 400 });
  }
  const user = address as Address;

  const test = client();

  // Guard: this route only makes sense against the local anvil fork.
  const chainId = await test.getChainId();
  if (chainId !== NETWORKS.fork.chainId) {
    return NextResponse.json({ ok: false, error: "faucet is fork-only" }, { status: 400 });
  }

  await test.setBalance({ address: user, value: FAUCET_ETH_WEI });

  // USDC: straight whale -> user transfer.
  await test.impersonateAccount({ address: WHALE_USDC });
  const usdcHash = await test.writeContract({
    account: WHALE_USDC,
    chain: anvilFork,
    address: NETWORKS.fork.strike.address,
    abi: erc20Abi,
    functionName: "transfer",
    args: [user, FAUCET_USDC],
  });
  await test.waitForTransactionReceipt({ hash: usdcHash });
  await test.stopImpersonatingAccount({ address: WHALE_USDC });

  // aEthWETH: whale approves + supplies WETH to Aave on the user's behalf,
  // which mints aEthWETH directly to the user.
  await test.impersonateAccount({ address: WHALE_WETH });
  const approveHash = await test.writeContract({
    account: WHALE_WETH,
    chain: anvilFork,
    address: FORK_WETH,
    abi: erc20Abi,
    functionName: "approve",
    args: [FORK_AAVE_POOL, FAUCET_WETH_FOR_SUPPLY],
  });
  await test.waitForTransactionReceipt({ hash: approveHash });
  const supplyHash = await test.writeContract({
    account: WHALE_WETH,
    chain: anvilFork,
    address: FORK_AAVE_POOL,
    abi: aavePoolAbi,
    functionName: "supply",
    args: [FORK_WETH, FAUCET_WETH_FOR_SUPPLY, user, 0],
  });
  await test.waitForTransactionReceipt({ hash: supplyHash });
  await test.stopImpersonatingAccount({ address: WHALE_WETH });

  const [collateral, strike] = await Promise.all([
    test.readContract({ address: NETWORKS.fork.collateral.address, abi: erc20Abi, functionName: "balanceOf", args: [user] }),
    test.readContract({ address: NETWORKS.fork.strike.address, abi: erc20Abi, functionName: "balanceOf", args: [user] }),
  ]);

  return NextResponse.json({
    ok: true,
    balances: { collateral: collateral.toString(), strike: strike.toString() },
  });
}
