import { NextResponse } from "next/server";
import { createTestClient, http, publicActions } from "viem";
import { NETWORKS } from "@/config/networks";
import { anvilFork } from "@/lib/fork-chain";

// Server-only route: fork-only time travel so aEthWETH visibly accrues
// interest (and thus headroom grows) between faucet and demo actions.
export const runtime = "nodejs";

const SECONDS_PER_DAY = 86400;

function client() {
  return createTestClient({ chain: anvilFork, mode: "anvil", transport: http(NETWORKS.fork.rpcUrl) }).extend(publicActions);
}

export async function POST(req: Request) {
  let days: unknown;
  try {
    ({ days } = await req.json());
  } catch {
    return NextResponse.json({ ok: false, error: "invalid JSON body" }, { status: 400 });
  }
  if (typeof days !== "number" || !Number.isFinite(days) || days <= 0) {
    return NextResponse.json({ ok: false, error: "days must be a positive number" }, { status: 400 });
  }

  const test = client();

  const chainId = await test.getChainId();
  if (chainId !== NETWORKS.fork.chainId) {
    return NextResponse.json({ ok: false, error: "time-warp is fork-only" }, { status: 400 });
  }

  await test.increaseTime({ seconds: Math.round(days * SECONDS_PER_DAY) });
  await test.mine({ blocks: 1 });

  const block = await test.getBlock();

  return NextResponse.json({ ok: true, timestamp: block.timestamp.toString() });
}
