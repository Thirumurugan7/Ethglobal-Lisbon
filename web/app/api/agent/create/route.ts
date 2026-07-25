import { NextResponse } from "next/server";
import { initState, publicState } from "@/lib/agent/state";

export const dynamic = "force-dynamic";

/**
 * Creates the agent: generates its keypair once and persists it, so the Sepolia
 * address the user funds stays stable across restarts. Calling this again is a
 * no-op that returns the existing agent rather than orphaning funded keys.
 */
export async function POST() {
  try {
    const state = initState();
    return NextResponse.json({ ok: true, ...publicState(state) });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}
