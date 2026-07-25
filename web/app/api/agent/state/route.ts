import { NextResponse } from "next/server";
import { formatEther } from "viem";
import { agentExists, initState, loadState, publicState } from "@/lib/agent/state";
import { MIN_GAS_WEI, publicClient } from "@/lib/agent/executor";

export const dynamic = "force-dynamic";

/** Everything the Agent Studio page needs to render, including whether the
 *  agent is funded well enough to actually run. */
export async function GET() {
  if (!agentExists()) {
    return NextResponse.json({ created: false });
  }

  const state = loadState() ?? initState();
  let gasWei = BigInt(0);
  let gasError: string | null = null;
  try {
    gasWei = await publicClient().getBalance({ address: state.address });
  } catch (err) {
    gasError = (err as Error).message;
  }

  return NextResponse.json({
    created: true,
    ...publicState(state),
    gas: {
      wei: gasWei.toString(),
      eth: formatEther(gasWei),
      funded: gasWei >= MIN_GAS_WEI,
      minEth: formatEther(MIN_GAS_WEI),
      error: gasError,
    },
  });
}
