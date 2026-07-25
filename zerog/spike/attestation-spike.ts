/**
 * SPIKE — throwaway. Question: does broker.inference.processResponse() accept a
 * chatID issued by the Router gateway, or only one from a direct provider call?
 * Records the real answer in the findings doc. Delete after Task 10.
 */
import { ethers } from "ethers";
import { createRequire } from "node:module";
import { loadConfig } from "../src/config.js";

// NOTE: the package's published ESM bundle (lib.esm/index.mjs) fails to load under
// Node 23 — the sibling chunk it imports from is missing a "type": "module" marker
// and Node's module-type detection resolves it inconsistently, producing
// "SyntaxError: The requested module './index-28fb2bc1.js' does not provide an
// export named 'C'" before any of our code runs. The CommonJS build (lib.commonjs,
// which is what package.json's "main" points to) loads fine, so we require() it
// instead. This is an SDK packaging bug unrelated to the attestation question.
const require = createRequire(import.meta.url);
const { createZGComputeNetworkBroker } = require("@0gfoundation/0g-compute-ts-sdk");

const cfg = loadConfig();

async function main() {
  // 1. Call the Router and capture the provider + chat ID it reports.
  const res = await fetch(`${cfg.routerBaseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.routerApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: cfg.routerModel,
      messages: [{ role: "user", content: "Reply with exactly: SPIKE" }],
      max_tokens: 16,
      temperature: 0,
    }),
  });

  const zgResKey = res.headers.get("Zg-Res-Key");
  const xProvider = res.headers.get("X-Provider");
  const body = await res.json();
  const trace = body.x_0g_trace;

  console.log("status         :", res.status);
  console.log("Zg-Res-Key     :", zgResKey);
  console.log("X-Provider     :", xProvider);
  console.log("trace.provider :", trace?.provider);
  console.log("trace.request  :", trace?.request_id);
  console.log("body.id        :", body.id);

  // 2. Try to verify that chat ID through the broker SDK.
  const provider = new ethers.JsonRpcProvider(cfg.zgEvmRpc);
  const wallet = new ethers.Wallet(cfg.privateKey, provider);
  const broker = await createZGComputeNetworkBroker(wallet);

  const providerAddress = trace?.provider ?? xProvider;
  console.log("\n--- listService() ---");
  try {
    const services = await broker.inference.listService();
    console.log("service count:", services.length);
    for (const s of services) console.log(" provider:", s.provider, "model:", s.model);
    console.log(
      "router provider present in list:",
      services.some((s: { provider: string }) =>
        s.provider?.toLowerCase() === providerAddress?.toLowerCase()),
    );
  } catch (e) {
    console.log("listService FAILED:", (e as Error).message);
  }

  console.log("\n--- processResponse(routerChatId) ---");
  for (const candidate of [zgResKey, body.id, trace?.request_id]) {
    if (!candidate) continue;
    try {
      const ok = await broker.inference.processResponse(providerAddress, candidate);
      console.log(`processResponse("${candidate}") ->`, ok);
    } catch (e) {
      console.log(`processResponse("${candidate}") THREW:`, (e as Error).message);
    }
  }

  // 3. Wallet + ledger funding state (on-chain reads only, no router calls).
  console.log("\n--- wallet + ledger funding ---");
  const balanceWei = await provider.getBalance(wallet.address);
  console.log("wallet address :", wallet.address);
  console.log("wallet balance :", ethers.formatEther(balanceWei), "0G");
  try {
    const ledger = await broker.ledger.getLedger();
    console.log("ledger raw     :", ledger);
  } catch (e) {
    console.log("getLedger FAILED:", (e as Error).message);
  }
}

main().catch((e) => {
  console.error("SPIKE FAILED:", e);
  process.exit(1);
});
