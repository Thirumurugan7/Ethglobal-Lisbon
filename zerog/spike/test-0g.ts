/**
 * Simple end-to-end check of the two 0G products we care about.
 *
 *   1. 0G Compute  — send a prompt, get an answer back.
 *   2. 0G Storage  — upload a blob, get a root hash, download it back, compare.
 *
 * Run:  cd zerog && npx tsx spike/test-0g.ts
 */
import "dotenv/config";
import { ethers } from "ethers";
import { Indexer, MemData } from "@0gfoundation/0g-storage-ts-sdk";

const EVM_RPC = "https://evmrpc-testnet.0g.ai";
const INDEXER = "https://indexer-storage-testnet-turbo.0g.ai";
const ROUTER = "https://router-api-testnet.integratenetwork.work/v1";
const MODEL = "qwen2.5-omni";

const PRIVATE_KEY = process.env.ZG_PRIVATE_KEY!;
const API_KEY = process.env.ZG_ROUTER_API_KEY!;

function line(title: string) {
  console.log(`\n${"=".repeat(60)}\n${title}\n${"=".repeat(60)}`);
}

async function testCompute() {
  line("1. 0G COMPUTE  (decentralized inference)");

  const res = await fetch(`${ROUTER}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      messages: [{ role: "user", content: "In one sentence: what is a covered call?" }],
      max_tokens: 100,
      temperature: 0,
    }),
  });

  console.log(`http status     : ${res.status}`);
  console.log(`calls left today: ${res.headers.get("X-Ratelimit-Remaining-Day")} / ${res.headers.get("X-Ratelimit-Limit-Day")}`);

  const body: any = await res.json();
  if (res.status !== 200) {
    console.log("FAILED:", JSON.stringify(body).slice(0, 300));
    return false;
  }

  console.log(`model           : ${body.model}`);
  console.log(`provider        : ${body.x_0g_trace?.provider}`);
  console.log(`cost (wei of 0G): ${body.x_0g_trace?.billing?.total_cost}`);
  console.log(`TEE chat id     : ${res.headers.get("Zg-Res-Key")}`);
  console.log(`\nanswer          : ${body.choices?.[0]?.message?.content}`);
  return true;
}

async function testStorage() {
  line("2. 0G STORAGE  (decentralized storage)");

  const provider = new ethers.JsonRpcProvider(EVM_RPC);
  const signer = new ethers.Wallet(PRIVATE_KEY, provider);
  const indexer = new Indexer(INDEXER);

  console.log(`wallet          : ${signer.address}`);
  console.log(`balance         : ${ethers.formatEther(await provider.getBalance(signer.address))} 0G`);

  // The thing we store: a small JSON doc, like a strategy record would be.
  const original = JSON.stringify({
    hello: "0G",
    project: "aqua-shared-collateral",
    storedAt: new Date().toISOString(),
  });
  const bytes = new TextEncoder().encode(original);
  console.log(`\nuploading       : ${original}`);

  const file = new MemData(bytes);
  const [tree, treeErr] = await file.merkleTree();
  if (treeErr !== null) {
    console.log("merkle tree FAILED:", treeErr.message);
    return false;
  }
  console.log(`local root hash : ${tree?.rootHash()}`);

  const [result, uploadErr] = await indexer.upload(file, EVM_RPC, signer);
  if (uploadErr !== null) {
    console.log("upload FAILED:", uploadErr.message);
    return false;
  }

  const r: any = result;
  const rootHash = r.rootHash ?? r.rootHashes?.[0];
  const txHash = r.txHash ?? r.txHashes?.[0];
  console.log(`uploaded        : OK`);
  console.log(`root hash       : ${rootHash}`);
  console.log(`tx hash         : ${txHash}`);
  console.log(`explorer        : https://chainscan-galileo.0g.ai/tx/${txHash}`);

  // Read it back off the network.
  console.log(`\ndownloading back by root hash...`);
  let downloaded: string | null = null;
  for (let attempt = 1; attempt <= 5; attempt++) {
    const [blob, err] = await indexer.downloadToBlob(rootHash);
    if (err === null && blob) {
      downloaded = await blob.text();
      break;
    }
    console.log(`  attempt ${attempt} not ready yet (${err?.message ?? "no data"}), waiting...`);
    await new Promise((r) => setTimeout(r, 3000));
  }

  if (downloaded === null) {
    console.log("download FAILED after 5 attempts");
    return false;
  }

  console.log(`downloaded      : ${downloaded}`);
  console.log(`\nmatches original: ${downloaded === original ? "YES — round trip works" : "NO — MISMATCH"}`);
  return downloaded === original;
}

async function main() {
  const compute = await testCompute();
  const storage = await testStorage();

  line("RESULT");
  console.log(`0G Compute : ${compute ? "WORKING" : "FAILED"}`);
  console.log(`0G Storage : ${storage ? "WORKING" : "FAILED"}`);
  process.exit(compute && storage ? 0 : 1);
}

main().catch((e) => {
  console.error("\nCRASHED:", e);
  process.exit(1);
});
