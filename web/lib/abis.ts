// Minimal ABIs — only the functions the UI calls. Signatures copied verbatim
// from the Solidity sources (src/*.sol) so tuple field order matches on-chain
// encoding exactly. Do not add functions the UI does not use.

export const erc20Abi = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "value", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "mint",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "decimals",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint8" }],
  },
  {
    type: "function",
    name: "totalSupply",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "transfer",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

// Real Aave v3 Pool, used only on the mainnet fork (see
// config/networks.ts FORK_AAVE_POOL) so the fork faucet can mint real
// aEthWETH to a user by supplying WETH on their behalf.
export const aavePoolAbi = [
  {
    type: "function",
    name: "supply",
    stateMutability: "nonpayable",
    inputs: [
      { name: "asset", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "onBehalfOf", type: "address" },
      { name: "referralCode", type: "uint16" },
    ],
    outputs: [],
  },
] as const;

export const iAquaAbi = [
  {
    type: "function",
    name: "ship",
    stateMutability: "nonpayable",
    inputs: [
      { name: "app", type: "address" },
      { name: "strategy", type: "bytes" },
      { name: "tokens", type: "address[]" },
      { name: "amounts", type: "uint256[]" },
    ],
    outputs: [{ name: "strategyHash", type: "bytes32" }],
  },
  {
    type: "function",
    name: "rawBalances",
    stateMutability: "view",
    inputs: [
      { name: "maker", type: "address" },
      { name: "app", type: "address" },
      { name: "strategyHash", type: "bytes32" },
      { name: "token", type: "address" },
    ],
    outputs: [
      { name: "balance", type: "uint248" },
      { name: "tokensCount", type: "uint8" },
    ],
  },
] as const;

export const solvencyGuardAbi = [
  {
    type: "function",
    name: "headroom",
    stateMutability: "view",
    inputs: [
      { name: "maker", type: "address" },
      { name: "token", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "totalReserved",
    stateMutability: "view",
    inputs: [
      { name: "maker", type: "address" },
      { name: "token", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

// CoveredCallApp.Strategy: { maker, collateral, strikeAsset, notional, strike, premium, expiry, salt }
export const coveredCallStrategyComponents = [
  { name: "maker", type: "address" },
  { name: "collateral", type: "address" },
  { name: "strikeAsset", type: "address" },
  { name: "notional", type: "uint256" },
  { name: "strike", type: "uint256" },
  { name: "premium", type: "uint256" },
  { name: "expiry", type: "uint40" },
  { name: "salt", type: "bytes32" },
] as const;

export const coveredCallAppAbi = [
  {
    type: "function",
    name: "buy",
    stateMutability: "nonpayable",
    inputs: [{ name: "strategy", type: "tuple", components: coveredCallStrategyComponents }],
    outputs: [],
  },
  {
    type: "function",
    name: "exercise",
    stateMutability: "nonpayable",
    inputs: [
      { name: "strategy", type: "tuple", components: coveredCallStrategyComponents },
      { name: "collateralOut", type: "uint256" },
    ],
    outputs: [{ name: "amountIn", type: "uint256" }],
  },
  {
    type: "function",
    name: "expire",
    stateMutability: "nonpayable",
    inputs: [{ name: "strategy", type: "tuple", components: coveredCallStrategyComponents }],
    outputs: [],
  },
  {
    type: "function",
    name: "calls",
    stateMutability: "view",
    inputs: [{ name: "strategyHash", type: "bytes32" }],
    outputs: [
      { name: "holder", type: "address" },
      { name: "outstanding", type: "uint256" },
      { name: "settled", type: "bool" },
    ],
  },
] as const;

// GuardedXYCApp.Strategy: { maker, token0, token1, feeBps, salt }
export const guardedXycStrategyComponents = [
  { name: "maker", type: "address" },
  { name: "token0", type: "address" },
  { name: "token1", type: "address" },
  { name: "feeBps", type: "uint256" },
  { name: "salt", type: "bytes32" },
] as const;

export const guardedXycAppAbi = [
  {
    type: "function",
    name: "swapExactOut",
    stateMutability: "nonpayable",
    inputs: [
      { name: "strategy", type: "tuple", components: guardedXycStrategyComponents },
      { name: "zeroForOne", type: "bool" },
      { name: "amountOut", type: "uint256" },
      { name: "amountInMax", type: "uint256" },
      { name: "to", type: "address" },
      { name: "takerData", type: "bytes" },
    ],
    outputs: [{ name: "amountIn", type: "uint256" }],
  },
  {
    type: "function",
    name: "swapExactIn",
    stateMutability: "nonpayable",
    inputs: [
      { name: "strategy", type: "tuple", components: guardedXycStrategyComponents },
      { name: "zeroForOne", type: "bool" },
      { name: "amountIn", type: "uint256" },
      { name: "amountOutMin", type: "uint256" },
      { name: "to", type: "address" },
      { name: "takerData", type: "bytes" },
    ],
    outputs: [{ name: "amountOut", type: "uint256" }],
  },
] as const;

// TokenizedCoveredCallApp.Strategy: same shape as CoveredCallApp.Strategy
const tokenizedCallStrategyComponents = coveredCallStrategyComponents;

export const tokenizedCoveredCallAppAbi = [
  {
    type: "function",
    name: "buy",
    stateMutability: "nonpayable",
    inputs: [{ name: "s", type: "tuple", components: tokenizedCallStrategyComponents }],
    outputs: [{ name: "optionToken", type: "address" }],
  },
  {
    type: "function",
    name: "exercise",
    stateMutability: "nonpayable",
    inputs: [
      { name: "s", type: "tuple", components: tokenizedCallStrategyComponents },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "amountIn", type: "uint256" }],
  },
  {
    type: "function",
    name: "optionTokenOf",
    stateMutability: "view",
    inputs: [{ name: "", type: "bytes32" }],
    outputs: [{ name: "", type: "address" }],
  },
] as const;

// TakerHarness (deployed as the "uiTaker" address) — test-only taker that
// approves and pushes tokenIn back to Aqua inside the GuardedXYCApp callback.
export const takerHarnessAbi = [
  {
    type: "function",
    name: "swapOut",
    stateMutability: "nonpayable",
    inputs: [
      { name: "app", type: "address" },
      { name: "s", type: "tuple", components: guardedXycStrategyComponents },
      { name: "zeroForOne", type: "bool" },
      { name: "amountOut", type: "uint256" },
      { name: "amountInMax", type: "uint256" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "swapIn",
    stateMutability: "nonpayable",
    inputs: [
      { name: "app", type: "address" },
      { name: "s", type: "tuple", components: guardedXycStrategyComponents },
      { name: "zeroForOne", type: "bool" },
      { name: "amountIn", type: "uint256" },
      { name: "amountOutMin", type: "uint256" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;
