import { NextResponse } from "next/server";
import { runEpisode } from "@/lib/agent/loop";
import { loadState, publicState } from "@/lib/agent/state";

export const dynamic = "force-dynamic";
/** An episode sends up to 12 Sepolia transactions at ~12s per block. */
export const maxDuration = 300;

/**
 * Runs exactly ONE episode for ONE agent. The loop lives in the browser calling
 * this repeatedly rather than in a long-lived server process, so every
 * iteration is resumable and the user can stop between experiments.
 */
export async function POST(req: Request) {
  const agentId = new URL(req.url).searchParams.get("agent");
  if (!agentId) {
    return NextResponse.json({ ok: false, error: "agent query parameter is required" }, { status: 400 });
  }
  try {
    const report = await runEpisode(agentId);
    const state = loadState(agentId);
    return NextResponse.json({
      ok: report.ok,
      error: report.error ?? null,
      episode: report.episode ?? null,
      state: state ? publicState(state) : null,
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}
