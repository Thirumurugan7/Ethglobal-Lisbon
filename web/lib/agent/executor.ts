// SERVER ONLY. The agent's hands: signs and sends real Sepolia transactions
// with the agent's own key. Every action is capped and gas-checked.

import {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  maxUint256,
  parseUnits,
  stringToHex,
  encodeAbiParameters,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import {
  coveredCallAppAbi,
  coveredCallStrategyComponents,
  erc20Abi,
  guardedXycStrategyComponents,
  iAquaAbi,
  takerHarnessAbi,
} from "@/lib/abis";
import { NETWORKS } from "@/config/networks";
import { getAgentKey } from "./state";
import type { ActionResult, Policy } from "./types";

const net = NETWORKS.sepolia;

/** Hard ceiling on transactions per episode. A runaway loop cannot drain the
 *  wallet past this even if the policy asks for more. */
export const MAX_TX_PER_EPISODE = 12;

/** Refuse to start an episode below this — enough for ~1 episode of gas. */
export const MIN_GAS_WEI = BigInt("3000000000000000"); // 0.003 ETH

export function agentAccount(agentId: string) {
  return privateKeyToAccount(getAgentKey(agentId).privateKey);
}

export function publicClient() {
  return createPublicClient({ chain: sepolia, transport: http(net.rpcUrl) });
}

export function walletClient(agentId: string) {
  return createWalletClient({ account: agentAccount(agentId), chain: sepolia, transport: http(net.rpcUrl) });
}

/** Each episode gets a unique salt so it ships a fresh strategy rather than
 *  colliding with a previous episode's (which reverts ReservationExists). */
export function episodeSalt(episodeIndex: number): Hex {
  return keccak256(stringToHex(`aqua-agent-ep-${episodeIndex}`));
}

const EXPIRY = 1_893_456_000; // 2030-01-01, far future: Sepolia cannot time-warp.

export interface CallStrategy {
  maker: Address;
  collateral: Address;
  strikeAsset: Address;
  notional: bigint;
  strike: bigint;
  premium: bigint;
  expiry: number;
  salt: Hex;
}

export interface XycStrategy {
  maker: Address;
  token0: Address;
  token1: Address;
  feeBps: bigint;
  salt: Hex;
}

/** Reference price used to turn the policy's strikeMultiple into a real strike.
 *  Fixed rather than oracle-fed: the agent is being scored on collateral
 *  management, not on price prediction, so a moving price would add noise the
 *  agent cannot control or learn from. */
export const REFERENCE_PRICE = 2000;

export function buildCallStrategy(policy: Policy, maker: Address, walletCollateral: bigint, salt: Hex): CallStrategy {
  const notional = (walletCollateral * BigInt(Math.round(policy.callFraction * 10_000))) / BigInt(10_000);
  const strike = parseUnits(String(Math.round(REFERENCE_PRICE * policy.strikeMultiple)), net.strike.decimals);
  // premium = premiumRate x notional value at the reference price
  const notionalValue = (Number(notional) / 10 ** net.collateral.decimals) * REFERENCE_PRICE;
  const premium = parseUnits(Math.max(1, Math.round(notionalValue * policy.premiumRate)).toString(), net.strike.decimals);
  return {
    maker,
    collateral: net.collateral.address,
    strikeAsset: net.strike.address,
    notional,
    strike,
    premium,
    expiry: EXPIRY,
    salt,
  };
}

export function buildXycStrategy(maker: Address, salt: Hex): XycStrategy {
  const [token0, token1] =
    net.collateral.address.toLowerCase() < net.strike.address.toLowerCase()
      ? [net.collateral.address, net.strike.address]
      : [net.strike.address, net.collateral.address];
  return { maker, token0, token1, feeBps: BigInt(30), salt };
}

export function encodeCall(s: CallStrategy): Hex {
  return encodeAbiParameters([{ type: "tuple", components: coveredCallStrategyComponents }], [s]);
}

export function encodeXyc(s: XycStrategy): Hex {
  return encodeAbiParameters([{ type: "tuple", components: guardedXycStrategyComponents }], [s]);
}

export function callStrategyHash(s: CallStrategy): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "address" }, { type: "address" }, { type: "address" }, { type: "uint256" },
        { type: "uint256" }, { type: "uint256" }, { type: "uint40" }, { type: "bytes32" },
      ],
      [s.maker, s.collateral, s.strikeAsset, s.notional, s.strike, s.premium, s.expiry, s.salt],
    ),
  );
}

/** Custom errors from every contract the agent touches. viem can only name a
 *  revert if the error is in the ABI it was given — without these the agent
 *  gets an opaque "reverted with signature 0x…" and learns nothing from it. */
export const agentErrorsAbi = [
  { type: "error", name: "InsufficientHeadroom", inputs: [{ type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }] },
  { type: "error", name: "ReservationExists", inputs: [{ type: "address" }, { type: "address" }, { type: "address" }, { type: "bytes32" }] },
  { type: "error", name: "ExceedsShippedBalance", inputs: [{ type: "address" }, { type: "address" }, { type: "uint256" }, { type: "uint256" }] },
  { type: "error", name: "NoReservation", inputs: [{ type: "address" }, { type: "address" }, { type: "address" }, { type: "bytes32" }] },
  { type: "error", name: "ZeroAmount", inputs: [] },
  { type: "error", name: "AlreadySold", inputs: [] },
  { type: "error", name: "Expired", inputs: [] },
  { type: "error", name: "InsufficientShippedCollateral", inputs: [{ type: "uint256" }, { type: "uint256" }] },
  { type: "error", name: "InsufficientOutputAmount", inputs: [{ type: "uint256" }, { type: "uint256" }] },
  { type: "error", name: "ExcessiveInputAmount", inputs: [{ type: "uint256" }, { type: "uint256" }] },
  { type: "error", name: "ERC20InsufficientAllowance", inputs: [{ type: "address" }, { type: "uint256" }, { type: "uint256" }] },
  { type: "error", name: "ERC20InsufficientBalance", inputs: [{ type: "address" }, { type: "uint256" }, { type: "uint256" }] },
] as const;

/** Pull the custom-error name out of a viem revert so the score can penalize
 *  the specific failure the guard produced, not just "it failed". */
function decodeRevert(err: unknown): string {
  const msg = (err as Error)?.message ?? String(err);
  const known = [
    "InsufficientHeadroom", "ReservationExists", "ExceedsShippedBalance", "NoReservation",
    "PushToNonActiveStrategyPrevented", "AlreadySold", "Expired", "InsufficientShippedCollateral",
    "ExcessiveInputAmount", "InsufficientOutputAmount",
    "ERC20InsufficientAllowance", "ERC20InsufficientBalance", "ZeroAmount",
  ];
  for (const name of known) if (msg.includes(name)) return name;
  if (/insufficient funds/i.test(msg)) return "OutOfGas";
  // Arithmetic underflow inside the AMM means the pool cannot source the
  // requested output — distinct from a guard block, and scored differently.
  if (/underflow|overflow|0x11/.test(msg)) return "PoolTooShallow";
  return msg.split("\n")[0].slice(0, 120);
}

export class Executor {
  private sent = 0;
  readonly results: ActionResult[] = [];

  /** `onTx` fires after every action so the caller can persist live progress —
   *  that callback is what makes the dashboard update during a run, not after. */
  constructor(private readonly agentId: string, private readonly onTx?: (r: ActionResult) => void) {}

  get txCount() {
    return this.sent;
  }

  /** Runs one write, records the outcome, and never throws — a revert is data
   *  the agent learns from, not an exception that aborts the episode. */
  private async send(
    kind: ActionResult["kind"],
    fn: () => Promise<Hex>,
    note?: string,
  ): Promise<ActionResult> {
    if (this.sent >= MAX_TX_PER_EPISODE) {
      const capped: ActionResult = { kind, ok: false, revert: "TxCapReached", note: `cap ${MAX_TX_PER_EPISODE}` };
      this.results.push(capped);
      this.onTx?.(capped);
      return capped;
    }
    this.sent += 1;
    try {
      const hash = await fn();
      const receipt = await publicClient().waitForTransactionReceipt({ hash, timeout: 120_000 });
      const r: ActionResult = {
        kind,
        ok: receipt.status === "success",
        txHash: hash,
        gasUsed: receipt.gasUsed.toString(),
        revert: receipt.status === "success" ? undefined : "Reverted",
        note,
      };
      this.results.push(r);
      this.onTx?.(r);
      return r;
    } catch (err) {
      const r: ActionResult = { kind, ok: false, revert: decodeRevert(err), note };
      this.results.push(r);
      this.onTx?.(r);
      return r;
    }
  }

  async mintTokens(to: Address, collateralAmt: bigint, strikeAmt: bigint) {
    const w = walletClient(this.agentId);
    await this.send("MINT_TOKENS", () =>
      w.writeContract({ address: net.collateral.address, abi: [...erc20Abi, ...agentErrorsAbi], functionName: "mint", args: [to, collateralAmt] }),
      `${collateralAmt} ${net.collateral.symbol}`);
    await this.send("MINT_TOKENS", () =>
      w.writeContract({ address: net.strike.address, abi: [...erc20Abi, ...agentErrorsAbi], functionName: "mint", args: [to, strikeAmt] }),
      `${strikeAmt} ${net.strike.symbol}`);
  }

  /**
   * Two distinct spenders, and missing either one breaks a different step:
   *  - Aqua pulls shipped collateral, so both tokens must be approved to it.
   *  - CoveredCallApp.buy() ends with safeTransferFrom(buyer -> maker) of the
   *    PREMIUM, so the strike asset must ALSO be approved to the app itself.
   *    Approving only Aqua makes every sell revert ERC20InsufficientAllowance.
   */
  async approveAll() {
    const w = walletClient(this.agentId);
    const pairs: [Address, Address][] = [
      [net.collateral.address, net.addresses.aqua],
      [net.strike.address, net.addresses.aqua],
      [net.strike.address, net.addresses.coveredCall],
    ];
    for (const [token, spender] of pairs) {
      const allowance = await publicClient().readContract({
        address: token, abi: erc20Abi, functionName: "allowance",
        args: [agentAccount(this.agentId).address, spender],
      });
      // Skip if already approved — pointless gas is a score penalty in disguise.
      if ((allowance as bigint) > maxUint256 / BigInt(2)) continue;
      await this.send("APPROVE", () =>
        w.writeContract({ address: token, abi: [...erc20Abi, ...agentErrorsAbi], functionName: "approve", args: [spender, maxUint256] }),
        `${token} -> ${spender}`);
    }
  }

  async shipCall(s: CallStrategy) {
    const w = walletClient(this.agentId);
    return this.send("SHIP_CALL", () =>
      w.writeContract({
        address: net.addresses.aqua, abi: [...iAquaAbi, ...agentErrorsAbi], functionName: "ship",
        args: [net.addresses.coveredCall, encodeCall(s), [net.collateral.address, net.strike.address], [s.notional, BigInt(0)]],
      }), `notional=${s.notional}`);
  }

  async shipAmm(s: XycStrategy, amt0: bigint, amt1: bigint) {
    const w = walletClient(this.agentId);
    return this.send("SHIP_AMM", () =>
      w.writeContract({
        address: net.addresses.aqua, abi: [...iAquaAbi, ...agentErrorsAbi], functionName: "ship",
        args: [net.addresses.guardedXyc, encodeXyc(s), [s.token0, s.token1], [amt0, amt1]],
      }), `amt0=${amt0} amt1=${amt1}`);
  }

  /** The agent is its own counterparty here — buy() reserves the collateral,
   *  which is the state change the guard is scored on. */
  async sellCall(s: CallStrategy) {
    const w = walletClient(this.agentId);
    return this.send("SELL_CALL", () =>
      w.writeContract({ address: net.addresses.coveredCall, abi: [...coveredCallAppAbi, ...agentErrorsAbi], functionName: "buy", args: [s] }),
      `premium=${s.premium} strike=${s.strike}`);
  }

  /** Settle a previous episode's call so its reservation is released. The agent
   *  is the holder (it bought its own option), so it is entitled to exercise.
   *  Without this every episode inherits the last one's locked collateral. */
  async settlePrevious(s: CallStrategy, collateralOut: bigint) {
    const w = walletClient(this.agentId);
    return this.send("SETTLE_PREVIOUS", () =>
      w.writeContract({
        address: net.addresses.coveredCall,
        abi: [...coveredCallAppAbi, ...agentErrorsAbi],
        functionName: "exercise",
        args: [s, collateralOut],
      }), `release ${collateralOut}`);
  }

  /** Pull collateral OUT through the AMM. This is the direction the guard blocks
   *  once it would breach a reservation. */
  async ammPull(s: XycStrategy, collateralOut: bigint, strikeInMax: bigint, capped: "none" | "headroom" | "pool" = "none") {
    const w = walletClient(this.agentId);
    const zeroForOne = s.token1.toLowerCase() === net.collateral.address.toLowerCase();
    return this.send("AMM_PULL", () =>
      w.writeContract({
        address: net.addresses.uiTaker, abi: [...takerHarnessAbi, ...agentErrorsAbi], functionName: "swapOut",
        args: [net.addresses.guardedXyc, s, zeroForOne, collateralOut, strikeInMax],
      }), capped === "none" ? `out=${collateralOut}` : `out=${collateralOut} (capped by ${capped})`);
  }

  /** Buy collateral BACK IN. Always permitted — this is the asymmetry that lets
   *  a blocked leg trade its way back into headroom. */
  async ammBuyBack(s: XycStrategy, strikeOut: bigint, collateralInMax: bigint) {
    const w = walletClient(this.agentId);
    const zeroForOne = s.token0.toLowerCase() === net.collateral.address.toLowerCase();
    return this.send("AMM_BUY_BACK", () =>
      w.writeContract({
        address: net.addresses.uiTaker, abi: [...takerHarnessAbi, ...agentErrorsAbi], functionName: "swapOut",
        args: [net.addresses.guardedXyc, s, zeroForOne, strikeOut, collateralInMax],
      }), `out=${strikeOut}`);
  }
}
