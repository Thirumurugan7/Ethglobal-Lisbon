import fork from "./fork-addresses.json";

export type TokenCfg = { address: `0x${string}`; symbol: string; decimals: number };

export type NetworkConfig = {
  key: "sepolia" | "fork";
  chainId: number;
  name: string;
  rpcUrl: string;
  explorer: string | null;
  isFork: boolean;
  collateral: TokenCfg;
  strike: TokenCfg;
  addresses: {
    aqua: `0x${string}`;
    solvencyGuard: `0x${string}`;
    coveredCall: `0x${string}`;
    guardedXyc: `0x${string}`;
    tokenizedCall: `0x${string}`;
    swapRouter: `0x${string}`;
    uiTaker: `0x${string}`;
  };
};

export const NETWORKS: Record<"sepolia" | "fork", NetworkConfig> = {
  sepolia: {
    key: "sepolia",
    chainId: 11155111,
    name: "Sepolia",
    rpcUrl: process.env.NEXT_PUBLIC_SEPOLIA_RPC ?? "https://ethereum-sepolia-rpc.publicnode.com",
    explorer: "https://sepolia.etherscan.io",
    isFork: false,
    collateral: { address: "0x9d398648BeCF671Dd84840408c8Ee5d8334F9caE", symbol: "sWETH", decimals: 18 },
    strike: { address: "0x77D087230ffbf4e3ca87DE31e244Cc4fff5Cfc5b", symbol: "sUSDC", decimals: 6 },
    addresses: {
      aqua: "0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a",
      solvencyGuard: "0x3444F269399601a4BAda8544583079f2703600d8",
      coveredCall: "0xa8f82120C602E6B1105e87F89FFD53F9e2fE0F7d",
      guardedXyc: "0x5b5A407885CA3B6AbF96f364AEafcD78B67158E7",
      tokenizedCall: "0x5175b09ef2AB212a29B2a84306056911E40d4135",
      swapRouter: "0x3aDdeB15B29d958c58013f1Fd5CB7aF9BE804E61",
      uiTaker: "0x4E846E317f1c4bA2AFe981fC3A73751B475B37a7",
    },
  },
  fork: {
    key: "fork",
    chainId: 31337,
    name: "Mainnet Fork",
    rpcUrl: process.env.NEXT_PUBLIC_FORK_RPC ?? "http://localhost:8545",
    explorer: null,
    isFork: true,
    collateral: { address: "0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8", symbol: "aEthWETH", decimals: 18 },
    strike: { address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", symbol: "USDC", decimals: 6 },
    addresses: {
      aqua: "0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a",
      solvencyGuard: fork.solvencyGuard as `0x${string}`,
      coveredCall: fork.coveredCall as `0x${string}`,
      guardedXyc: fork.guardedXyc as `0x${string}`,
      tokenizedCall: fork.tokenizedCall as `0x${string}`,
      swapRouter: "0x0000000000000000000000000000000000000000",
      uiTaker: fork.uiTaker as `0x${string}`,
    },
  },
};

/// The real Aave v3 Pool on the mainnet fork, used to seed aEthWETH collateral
/// via `supply()`. Not part of NetworkConfig.addresses because it is not an
/// Aqua-side contract and only exists on the fork.
export const FORK_AAVE_POOL: `0x${string}` = "0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2";

/// Real mainnet WETH, the underlying asset behind fork.collateral (aEthWETH).
/// Used by the fork faucet to mint aEthWETH via Aave's `supply()`.
export const FORK_WETH: `0x${string}` = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2";
