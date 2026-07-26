import { NextResponse } from "next/server";
import { createAgent, publicState } from "@/lib/agent/state";

export const dynamic = "force-dynamic";

/**
 * Spawns a NEW agent with its own wallet every time it is called.
 *
 * Agents cannot share an address: SolvencyGuard's totalReserved is global per
 * maker, so two agents on one wallet would eat each other's headroom and make
 * both their scores meaningless. The cost of that isolation is that every agent
 * needs its own Sepolia gas.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const name = typeof body?.name === "string" ? body.name : undefined;
    // An optional seed lets you race agents from different starting policies.
    const seed = body?.seed && typeof body.seed === "object" ? body.seed : undefined;

    const state = createAgent(name, seed);
    return NextResponse.json({ ok: true, agent: { id: state.address, ...publicState(state) } });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}
