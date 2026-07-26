import { NextResponse } from "next/server";

export const runtime = "nodejs";

const BASE = process.env.ZG_ROUTER_BASE_URL ?? "https://router-api-testnet.integratenetwork.work/v1";
const KEY = process.env.ZG_ROUTER_API_KEY;
const MODEL = process.env.ZG_MODEL ?? "qwen2.5-omni";

const SYSTEM = `You are an on-chain risk manager for a shared-collateral DeFi position on 1inch Aqua.

Core rule: headroom = walletBalance - totalReserved, measured in the collateral token. It is SHARED across three strategies at once: a covered call, a guarded AMM leg, and a tokenized option. Selling a call or minting a tokenized option INCREASES totalReserved. Exercising or expiring DECREASES it. Any withdrawal (including an AMM pull) that would push headroom below zero is rejected on-chain by a SolvencyGuard. You advise only; you never move funds. AI proposes, the guard disposes.

Risk heuristics (apply to the numbers you are given):
- pctCommitted >= 85, or headroom close to 0 while the AMM leg is active: HIGH (the next AMM pull may be blocked).
- A sold call with daysToExpiry <= 3: raise risk at least to MEDIUM and flag settlement timing.
- pctCommitted between 50 and 85 with no imminent expiry: MEDIUM.
- Ample free headroom and no near expiry: LOW.
Always reason about the SHARED interaction, not one strategy in isolation.

Respond with ONLY a JSON object, no prose outside it, with exactly these keys:
{"riskLevel":"LOW"|"MEDIUM"|"HIGH","headline":"short string","summary":"1-2 sentences citing the actual numbers","findings":["short, specific, number-grounded"],"actions":["short advisory action"]}`;

function extractJson(text: string): unknown | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

export async function POST(req: Request) {
  if (!KEY) return NextResponse.json({ error: "0G router key not configured on the server (.env.local)." }, { status: 500 });

  let snapshot: unknown;
  try {
    snapshot = (await req.json()).snapshot;
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const user = `Assess this position snapshot and return the JSON only:\n${JSON.stringify(snapshot, null, 2)}`;

  let res: Response;
  try {
    res = await fetch(`${BASE}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: user },
        ],
        max_tokens: 700,
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(90_000),
    });
  } catch (e) {
    return NextResponse.json({ error: `0G Compute request failed: ${e instanceof Error ? e.message : String(e)}` }, { status: 502 });
  }

  const body = await res.json().catch(() => null);
  if (!res.ok || body?.error) {
    return NextResponse.json({ error: body?.error?.message ?? `0G returned ${res.status}` }, { status: 502 });
  }

  const content: string = body?.choices?.[0]?.message?.content ?? "";
  const parsed = extractJson(content) as
    | { riskLevel?: string; headline?: string; summary?: string; findings?: string[]; actions?: string[] }
    | null;

  const assessment = parsed ?? {
    riskLevel: "UNKNOWN",
    headline: "Model response",
    summary: content.slice(0, 400),
    findings: [] as string[],
    actions: [] as string[],
  };

  return NextResponse.json({
    assessment,
    model: body?.model ?? MODEL,
    usage: body?.usage ?? null,
    verifiability: "0G Compute (TEE-attested)",
  });
}
