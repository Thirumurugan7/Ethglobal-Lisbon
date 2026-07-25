// Read-config helpers for `useReadContract`. Each function returns a plain
// `{ address, abi, functionName, args }` object — callers spread it into
// `useReadContract({ ...readX(...), query: { refetchInterval: 4000 } })`.

import type { Address, Hex } from "viem";
import { encodeAbiParameters, keccak256, parseUnits, stringToHex } from "viem";
import type { NetworkConfig } from "@/config/networks";
import {
  coveredCallStrategyComponents,
  erc20Abi,
  guardedXycStrategyComponents,
  iAquaAbi,
  solvencyGuardAbi,
  tokenizedCoveredCallAppAbi,
} from "./abis";

export function readErc20Balance(token: Address, owner: Address) {
  return {
    address: token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [owner],
  } as const;
}

export function readErc20Decimals(token: Address) {
  return {
    address: token,
    abi: erc20Abi,
    functionName: "decimals",
    args: [],
  } as const;
}

export function readHeadroom(net: NetworkConfig, maker: Address) {
  return {
    address: net.addresses.solvencyGuard,
    abi: solvencyGuardAbi,
    functionName: "headroom",
    args: [maker, net.collateral.address],
  } as const;
}

export function readTotalReserved(net: NetworkConfig, maker: Address) {
  return {
    address: net.addresses.solvencyGuard,
    abi: solvencyGuardAbi,
    functionName: "totalReserved",
    args: [maker, net.collateral.address],
  } as const;
}

// AQUA.rawBalances(maker, app, strategyHash, token) -> (balance uint248, tokensCount uint8)
export function readRawBalances(net: NetworkConfig, app: Address, strategyHash: Hex, token: Address, maker: Address) {
  return {
    address: net.addresses.aqua,
    abi: iAquaAbi,
    functionName: "rawBalances",
    args: [maker, app, strategyHash, token],
  } as const;
}

export function readOptionSupply(optionToken: Address) {
  return {
    address: optionToken,
    abi: erc20Abi,
    functionName: "totalSupply",
    args: [],
  } as const;
}

export function readOptionTokenOf(net: NetworkConfig, strategyHash: Hex) {
  return {
    address: net.addresses.tokenizedCall,
    abi: tokenizedCoveredCallAppAbi,
    functionName: "optionTokenOf",
    args: [strategyHash],
  } as const;
}

// --- Demo strategy fixture -------------------------------------------------
//
// CoveredCallApp / TokenizedCoveredCallApp both hash their Strategy struct as
// `keccak256(abi.encode(strategy))`. All eight fields are static ABI types,
// so `abi.encode(struct)` is byte-identical to `abi.encode(field1, ..., fieldN)`
// — encoding them as a flat parameter list here reproduces the on-chain hash.
//
// This fixed "demo strategy" (1 collateral unit, round strike/premium, a far
// future expiry) is what the dashboard polls for after Task 5/6's buy flow
// ships it, so both sides must use the same constants.

const strategyAbiParams = [
  { type: "address" },
  { type: "address" },
  { type: "address" },
  { type: "uint256" },
  { type: "uint256" },
  { type: "uint256" },
  { type: "uint40" },
  { type: "bytes32" },
] as const;

// v2: v1 was shipped with only the collateral token registered, which makes
// exercise() revert (PushToNonActiveStrategyPrevented). The fixed Ship/Tokenize
// panels register both tokens; a fresh salt gives them a clean strategy to ship.
export const DEMO_STRATEGY_SALT: Hex = keccak256(stringToHex("aqua-studio-demo-v2"));
// 2030-01-01T00:00:00Z — fixed so the hash is stable across sessions.
export const DEMO_STRATEGY_EXPIRY = 1_893_456_000;

export function demoStrategy(net: NetworkConfig, maker: Address) {
  return {
    maker,
    collateral: net.collateral.address,
    strikeAsset: net.strike.address,
    notional: parseUnits("1", net.collateral.decimals),
    strike: parseUnits("2000", net.strike.decimals),
    premium: parseUnits("50", net.strike.decimals),
    expiry: DEMO_STRATEGY_EXPIRY,
    salt: DEMO_STRATEGY_SALT,
  };
}

export function demoStrategyHash(net: NetworkConfig, maker: Address): Hex {
  const s = demoStrategy(net, maker);
  return keccak256(
    encodeAbiParameters(strategyAbiParams, [
      s.maker,
      s.collateral,
      s.strikeAsset,
      s.notional,
      s.strike,
      s.premium,
      s.expiry,
      s.salt,
    ]),
  );
}

export type CallStrategy = ReturnType<typeof demoStrategy>;

// `ship` takes the Strategy as ABI-encoded `bytes`. Encoding it as a single
// tuple parameter is byte-identical to the flat encoding used for the hash
// above (all fields are static types), and reuses the exact component list
// abis.ts already defines for `buy`/`exercise`, so field order can't drift.
export function encodeCallStrategy(s: CallStrategy): Hex {
  return encodeAbiParameters([{ type: "tuple", components: coveredCallStrategyComponents }], [s]);
}

// --- Demo AMM (GuardedXYC) strategy fixture --------------------------------

const xycStrategyAbiParams = [
  { type: "address" },
  { type: "address" },
  { type: "address" },
  { type: "uint256" },
  { type: "bytes32" },
] as const;

export const DEMO_XYC_SALT: Hex = keccak256(stringToHex("aqua-studio-amm-v1"));
export const DEMO_XYC_FEE_BPS = BigInt(30);

export function demoXycStrategy(net: NetworkConfig, maker: Address) {
  const [token0, token1] =
    net.collateral.address.toLowerCase() < net.strike.address.toLowerCase()
      ? [net.collateral.address, net.strike.address]
      : [net.strike.address, net.collateral.address];
  return {
    maker,
    token0,
    token1,
    feeBps: DEMO_XYC_FEE_BPS,
    salt: DEMO_XYC_SALT,
  };
}

export type XycStrategy = ReturnType<typeof demoXycStrategy>;

export function demoXycStrategyHash(net: NetworkConfig, maker: Address): Hex {
  const s = demoXycStrategy(net, maker);
  return keccak256(encodeAbiParameters(xycStrategyAbiParams, [s.maker, s.token0, s.token1, s.feeBps, s.salt]));
}

export function encodeXycStrategy(s: XycStrategy): Hex {
  return encodeAbiParameters([{ type: "tuple", components: guardedXycStrategyComponents }], [s]);
}

// Default AMM seed liquidity for the ShipPanel's AMM leg: 1 collateral unit
// matched with a 2000:1 strike amount (mirrors the demo call's strike price),
// ordered to line up with demoXycStrategy's sorted token0/token1.
export function demoXycSeedAmounts(net: NetworkConfig): [bigint, bigint] {
  const collateralAmt = parseUnits("1", net.collateral.decimals);
  const strikeAmt = parseUnits("2000", net.strike.decimals);
  return net.collateral.address.toLowerCase() < net.strike.address.toLowerCase()
    ? [collateralAmt, strikeAmt]
    : [strikeAmt, collateralAmt];
}
