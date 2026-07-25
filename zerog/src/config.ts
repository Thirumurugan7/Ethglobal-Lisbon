import { config as loadDotenv } from "dotenv";
import { ConfigError } from "./errors.js";

loadDotenv();

export const ENDPOINTS = {
  zgEvmRpc: "https://evmrpc-testnet.0g.ai",
  zgIndexer: "https://indexer-storage-testnet-turbo.0g.ai",
  routerBaseUrl: "https://router-api-testnet.integratenetwork.work/v1",
  sepoliaRpc: "https://ethereum-sepolia-rpc.publicnode.com",
  zgChainExplorer: "https://chainscan-galileo.0g.ai",
  zgStorageExplorer: "https://storagescan-galileo.0g.ai",
} as const;

export const ADDRESSES = {
  solvencyGuard: "0x3444F269399601a4BAda8544583079f2703600d8",
  aqua: "0x1111113CCf1426A8E30e2bfF5E005d929bF6a90a",
  coveredCall: "0xa8f82120C602E6B1105e87F89FFD53F9e2fE0F7d",
  tokenizedCall: "0x5175b09ef2AB212a29B2a84306056911E40d4135",
  collateral: "0x9d398648BeCF671Dd84840408c8Ee5d8334F9caE",
  strike: "0x77D087230ffbf4e3ca87DE31e244Cc4fff5Cfc5b",
} as const;

/** 0G Galileo. The compute SDK exports this as a bigint (16602n); we keep a number for viem. */
export const ZG_CHAIN_ID = 16602;
export const SEPOLIA_CHAIN_ID = 11155111;
export const ROUTER_MODEL = "qwen2.5-omni";

export interface ZgConfig {
  privateKey: `0x${string}`;
  routerApiKey: string;
  routerBaseUrl: string;
  routerModel: string;
  zgEvmRpc: string;
  zgIndexer: string;
  sepoliaRpc: string;
  chainId: number;
  mode: "replay" | "live";
  cassetteDir: string;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value || value.trim() === "") {
    throw new ConfigError(
      `Missing required environment variable ${name}. Copy .env.example to .env and fill it in.`,
    );
  }
  return value.trim();
}

function normalisePrivateKey(raw: string): `0x${string}` {
  const withPrefix = raw.startsWith("0x") ? raw : `0x${raw}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(withPrefix)) {
    throw new ConfigError(
      "ZG_PRIVATE_KEY must be 32 bytes of hex (64 hex characters, optional 0x prefix).",
    );
  }
  return withPrefix as `0x${string}`;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ZgConfig {
  return {
    privateKey: normalisePrivateKey(required(env, "ZG_PRIVATE_KEY")),
    routerApiKey: required(env, "ZG_ROUTER_API_KEY"),
    routerBaseUrl: env.ZG_ROUTER_BASE_URL?.trim() || ENDPOINTS.routerBaseUrl,
    routerModel: env.ZG_ROUTER_MODEL?.trim() || ROUTER_MODEL,
    zgEvmRpc: env.ZG_EVM_RPC?.trim() || ENDPOINTS.zgEvmRpc,
    zgIndexer: env.ZG_INDEXER?.trim() || ENDPOINTS.zgIndexer,
    sepoliaRpc: env.SEPOLIA_RPC?.trim() || ENDPOINTS.sepoliaRpc,
    chainId: ZG_CHAIN_ID,
    mode: env.ZG_LIVE === "1" ? "live" : "replay",
    cassetteDir: env.ZG_CASSETTE_DIR?.trim() || "cassettes",
  };
}
