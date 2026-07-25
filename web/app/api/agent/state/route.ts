import { NextResponse } from "next/server";
import { formatEther } from "viem";
import { listAgentIds, loadState, publicState } from "@/lib/agent/state";
import { MIN_GAS_WEI, publicClient } from "@/lib/agent/executor";

export const dynamic = "force-dynamic";

/**
 * Returns every agent with its live gas balance. The dashboard polls this
 * while a run is in flight, so it stays cheap: one balance read per agent,
 * and all of them fetched in parallel.
 */
export async function GET() {
  const ids = listAgentIds();
  if (ids.length === 0) return NextResponse.json({ agents: [] });

  const agents = await Promise.all(
    ids.map(async (id) => {
      const state = loadState(id);
      if (!state) return null;

      let gasWei = BigInt(0);
      let gasError: string | null = null;
      try {
        gasWei = await publicClient().getBalance({ address: state.address });
      } catch (err) {
        gasError = (err as Error).message;
      }

      return {
        id,
        ...publicState(state),
        gas: {
          wei: gasWei.toString(),
          eth: formatEther(gasWei),
          funded: gasWei >= MIN_GAS_WEI,
          minEth: formatEther(MIN_GAS_WEI),
          error: gasError,
        },
      };
    }),
  );

  return NextResponse.json({ agents: agents.filter(Boolean) });
}
