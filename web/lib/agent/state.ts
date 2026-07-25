// SERVER ONLY. Holds the agent's private key and its persisted brain state.
// Never import this from a client component.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { SEED_POLICY, type AgentState } from "./types";

const DIR = join(process.cwd(), ".agent");
const KEY_FILE = join(DIR, "key.json");
const STATE_FILE = join(DIR, "state.json");

interface StoredKey {
  privateKey: `0x${string}`;
  address: `0x${string}`;
  createdAt: string;
}

function ensureDir(path: string) {
  const d = dirname(path);
  if (!existsSync(d)) mkdirSync(d, { recursive: true, mode: 0o700 });
}

/**
 * The agent's wallet. Generated once and reused, so the Sepolia address the
 * user funds stays stable across restarts — refunding on every reload would
 * make the product unusable.
 */
export function getAgentKey(): StoredKey {
  if (existsSync(KEY_FILE)) {
    return JSON.parse(readFileSync(KEY_FILE, "utf8")) as StoredKey;
  }
  const privateKey = generatePrivateKey();
  const account = privateKeyToAccount(privateKey);
  const stored: StoredKey = {
    privateKey,
    address: account.address,
    createdAt: new Date().toISOString(),
  };
  ensureDir(KEY_FILE);
  writeFileSync(KEY_FILE, JSON.stringify(stored, null, 2), { mode: 0o600 });
  return stored;
}

export function agentExists(): boolean {
  return existsSync(KEY_FILE);
}

export function loadState(): AgentState | null {
  if (!existsSync(STATE_FILE)) return null;
  return JSON.parse(readFileSync(STATE_FILE, "utf8")) as AgentState;
}

export function saveState(state: AgentState): void {
  ensureDir(STATE_FILE);
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), { mode: 0o600 });
}

export function initState(): AgentState {
  const key = getAgentKey();
  const existing = loadState();
  if (existing) return existing;

  const fresh: AgentState = {
    createdAt: key.createdAt,
    address: key.address,
    bestPolicy: SEED_POLICY,
    bestScore: Number.NEGATIVE_INFINITY,
    episodes: [],
    lineage: [],
    status: "idle",
  };
  saveState(fresh);
  return fresh;
}

/** Redacted view safe to send to the browser — never includes the private key. */
export function publicState(state: AgentState) {
  return {
    createdAt: state.createdAt,
    address: state.address,
    bestPolicy: state.bestPolicy,
    bestScore: Number.isFinite(state.bestScore) ? state.bestScore : null,
    status: state.status,
    lastError: state.lastError ?? null,
    lineage: state.lineage,
    episodes: state.episodes.map((e) => ({
      index: e.index,
      startedAt: e.startedAt,
      finishedAt: e.finishedAt,
      policy: e.policy,
      actions: e.actions,
      outcome: e.outcome,
      score: e.score,
      accepted: e.accepted,
      rootHash: e.rootHash ?? null,
      compute: e.compute ?? null,
    })),
  };
}
