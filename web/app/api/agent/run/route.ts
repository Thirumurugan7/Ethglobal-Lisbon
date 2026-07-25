import { NextResponse } from "next/server";
import { runEpisode } from "@/lib/agent/loop";
import { loadState, publicState } from "@/lib/agent/state";

export const dynamic = "force-dynamic";
/** An episode sends up to 12 Sepolia transactions at ~12s per block. */
export const maxDuration = 300;

/**
 * Runs exactly ONE episode per call. The loop lives in the browser (or a cron)
 * calling this repeatedly, rather than in a long-lived server process — that
 * keeps every iteration resumable and lets the user stop between experiments.
 */
export async function POST() {
  try {
    const report = await runEpisode();
    const state = loadState();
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
