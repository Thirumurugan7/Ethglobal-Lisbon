// SERVER ONLY. The agent's memory, on 0G Storage.
//
// Every episode record is uploaded to 0G Storage and the returned root hash is
// appended to the agent's lineage. Because each upload is itself a transaction
// on 0G Galileo, the lineage is an on-chain, content-addressed history of the
// agent's learning — replayable by anyone holding a root hash.

import { ethers } from "ethers";
import { Indexer, MemData } from "@0gfoundation/0g-storage-ts-sdk";
import type { Episode } from "./types";

const EVM_RPC = process.env.ZG_EVM_RPC ?? "https://evmrpc-testnet.0g.ai";
const INDEXER = process.env.ZG_INDEXER ?? "https://indexer-storage-testnet-turbo.0g.ai";

export const ZG_CHAIN_EXPLORER = "https://chainscan-galileo.0g.ai";
export const ZG_STORAGE_EXPLORER = "https://storagescan-galileo.0g.ai";

export interface StoredRecord {
  rootHash: string;
  txHash: string;
}

function signer() {
  const key = process.env.ZG_PRIVATE_KEY;
  if (!key) throw new Error("ZG_PRIVATE_KEY is not set — the agent cannot write to 0G Storage.");
  const provider = new ethers.JsonRpcProvider(EVM_RPC);
  return new ethers.Wallet(key.startsWith("0x") ? key : `0x${key}`, provider);
}

/** `indexer.upload` returns EITHER {txHash, rootHash} or the batched
 *  {txHashes[], rootHashes[]}. Handling only one shape crashes on the other. */
function normalise(raw: unknown): StoredRecord {
  const r = raw as Partial<{ txHash: string; rootHash: string; txHashes: string[]; rootHashes: string[] }>;
  if (typeof r.rootHash === "string" && typeof r.txHash === "string") {
    return { rootHash: r.rootHash, txHash: r.txHash };
  }
  const rootHash = r.rootHashes?.[0];
  const txHash = r.txHashes?.[0];
  if (typeof rootHash === "string" && typeof txHash === "string") return { rootHash, txHash };
  throw new Error(`Unrecognised 0G upload result: ${JSON.stringify(raw).slice(0, 200)}`);
}

/** Self-describing envelope so a root hash is interpretable a week later by
 *  someone who has nothing but the hash. */
export interface LineageDoc {
  kind: "AquaAgentEpisode";
  schemaVersion: 1;
  createdAt: string;
  agent: string;
  episode: Episode;
  /** Root hash of the previous episode, forming a backward-linked chain. */
  previousRootHash: string | null;
}

export async function storeEpisode(
  agentAddress: string,
  episode: Episode,
  previousRootHash: string | null,
): Promise<StoredRecord> {
  const doc: LineageDoc = {
    kind: "AquaAgentEpisode",
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    agent: agentAddress,
    episode,
    previousRootHash,
  };

  const bytes = new TextEncoder().encode(JSON.stringify(doc));
  const file = new MemData(bytes);

  const [, treeErr] = await file.merkleTree();
  if (treeErr !== null) throw new Error(`0G merkle tree failed: ${treeErr.message}`);

  const [result, uploadErr] = await indexerClient().upload(file, EVM_RPC, signer());
  if (uploadErr !== null) throw new Error(`0G Storage upload failed: ${uploadErr.message}`);

  return normalise(result);
}

let cached: Indexer | null = null;
function indexerClient(): Indexer {
  if (!cached) cached = new Indexer(INDEXER);
  return cached;
}

/** Read any archived episode straight back off 0G by root hash. This is what
 *  makes the lineage a verifiable claim rather than a local log file. */
export async function fetchEpisode(rootHash: string): Promise<LineageDoc> {
  const [blob, err] = await indexerClient().downloadToBlob(rootHash);
  if (err !== null) throw new Error(`0G Storage download failed: ${err.message}`);
  return JSON.parse(await blob.text()) as LineageDoc;
}
