// SERVER ONLY. Holds each agent's private key and its persisted brain state.
// Never import this from a client component.
//
// Agents are keyed by their own Sepolia address. They CANNOT share a wallet:
// SolvencyGuard's totalReserved is global per maker across every flow, so two
// agents on one address would consume each other's headroom and corrupt each
// other's scores. One agent, one wallet, one funding.

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { SEED_POLICY, type AgentState, type Policy } from "./types";

const ROOT = join(process.cwd(), ".agent");
const AGENTS = join(ROOT, "agents");
/** Pre-multi-agent layout, migrated on first read so a funded key is never orphaned. */
const LEGACY_KEY = join(ROOT, "key.json");
const LEGACY_STATE = join(ROOT, "state.json");

export interface StoredKey {
  privateKey: `0x${string}`;
  address: `0x${string}`;
  createdAt: string;
  name: string;
}

function ensureDir(path: string) {
  const d = dirname(path);
  if (!existsSync(d)) mkdirSync(d, { recursive: true, mode: 0o700 });
}

const keyFile = (id: string) => join(AGENTS, id, "key.json");
const stateFile = (id: string) => join(AGENTS, id, "state.json");

/** Moves a pre-multi-agent agent into the per-agent layout. Runs once; the
 *  wallet keeps its address, so any Sepolia ETH already sent to it survives. */
function migrateLegacy(): void {
  if (!existsSync(LEGACY_KEY)) return;
  const legacy = JSON.parse(readFileSync(LEGACY_KEY, "utf8")) as Omit<StoredKey, "name"> & { name?: string };
  const id = legacy.address;
  if (existsSync(keyFile(id))) return;

  ensureDir(keyFile(id));
  writeFileSync(keyFile(id), JSON.stringify({ ...legacy, name: legacy.name ?? "Agent 1" }, null, 2), { mode: 0o600 });
  if (existsSync(LEGACY_STATE)) renameSync(LEGACY_STATE, stateFile(id));
  renameSync(LEGACY_KEY, join(ROOT, "key.migrated.json"));
}

export function listAgentIds(): string[] {
  migrateLegacy();
  if (!existsSync(AGENTS)) return [];
  return readdirSync(AGENTS).filter((d) => existsSync(keyFile(d)));
}

export function getAgentKey(id: string): StoredKey {
  migrateLegacy();
  const path = keyFile(id);
  if (!existsSync(path)) throw new Error(`No agent ${id}. Create one first.`);
  return JSON.parse(readFileSync(path, "utf8")) as StoredKey;
}

/** Creates a brand-new agent with its own wallet. Each one needs its own
 *  Sepolia gas — that is a property of the protocol, not of this code. */
export function createAgent(name?: string, seed?: Partial<Policy>): AgentState {
  const privateKey = generatePrivateKey();
  const account = privateKeyToAccount(privateKey);
  const id = account.address;
  const createdAt = new Date().toISOString();
  const existing = listAgentIds().length;

  const stored: StoredKey = {
    privateKey,
    address: id,
    createdAt,
    name: name?.trim() || `Agent ${existing + 1}`,
  };
  ensureDir(keyFile(id));
  writeFileSync(keyFile(id), JSON.stringify(stored, null, 2), { mode: 0o600 });

  const state: AgentState = {
    createdAt,
    address: id,
    name: stored.name,
    bestPolicy: { ...SEED_POLICY, ...seed },
    bestScore: Number.NEGATIVE_INFINITY,
    episodes: [],
    lineage: [],
    status: "idle",
  };
  saveState(id, state);
  return state;
}

export function loadState(id: string): AgentState | null {
  migrateLegacy();
  const path = stateFile(id);
  if (!existsSync(path)) return null;
  const s = JSON.parse(readFileSync(path, "utf8")) as AgentState;
  // Older records predate `name`; fill it from the key file rather than
  // rendering "undefined" in the UI.
  if (!s.name) {
    try {
      s.name = getAgentKey(id).name;
    } catch {
      s.name = id.slice(0, 10);
    }
  }
  return s;
}

export function saveState(id: string, state: AgentState): void {
  ensureDir(stateFile(id));
  writeFileSync(stateFile(id), JSON.stringify(state, null, 2), { mode: 0o600 });
}

/** Redacted view safe to send to the browser — never includes the private key. */
export function publicState(state: AgentState) {
  return {
    createdAt: state.createdAt,
    address: state.address,
    name: state.name,
    bestPolicy: state.bestPolicy,
    bestScore: Number.isFinite(state.bestScore) ? state.bestScore : null,
    status: state.status,
    lastError: state.lastError ?? null,
    live: state.live ?? null,
    lineage: state.lineage,
    episodes: state.episodes.map((e) => ({
      index: e.index,
      startedAt: e.startedAt,
      finishedAt: e.finishedAt,
      policy: e.policy,
      mode: e.mode ?? null,
      actions: e.actions,
      outcome: e.outcome,
      score: e.score,
      accepted: e.accepted,
      rootHash: e.rootHash ?? null,
      storageError: e.storageError ?? null,
      compute: e.compute ?? null,
    })),
  };
}
