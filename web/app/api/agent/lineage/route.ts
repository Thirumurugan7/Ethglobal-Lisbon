import { NextResponse } from "next/server";
import { fetchEpisode } from "@/lib/agent/lineage";

export const dynamic = "force-dynamic";

/**
 * Reads an archived episode back out of 0G Storage by root hash. This is the
 * endpoint that turns the lineage from a local log into a verifiable claim:
 * the data comes off the 0G network, not from this server's disk.
 */
export async function GET(req: Request) {
  const rootHash = new URL(req.url).searchParams.get("rootHash");
  if (!rootHash) {
    return NextResponse.json({ ok: false, error: "rootHash query parameter is required" }, { status: 400 });
  }
  try {
    const doc = await fetchEpisode(rootHash);
    return NextResponse.json({ ok: true, doc });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 502 });
  }
}
