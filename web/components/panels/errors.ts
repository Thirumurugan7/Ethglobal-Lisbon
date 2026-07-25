// wagmi/viem write errors are a deep union of Error subclasses nested via
// `.cause`. These helpers narrow with plain `instanceof Error` checks (no
// `any`) so every panel can show a readable message and — for the AMM
// panel — detect the SolvencyGuard's InsufficientHeadroom revert leniently
// (by name if viem decoded it, else by raw selector) without depending on
// exactly which layer of the union surfaced it.

// keccak256("InsufficientHeadroom(address,address,uint256,uint256)")[:4]
const INSUFFICIENT_HEADROOM_SELECTOR = "0x52ade467";

export function formatError(err: unknown): string {
  if (!err) return "";
  if (err instanceof Error) {
    if ("shortMessage" in err && typeof (err as { shortMessage?: unknown }).shortMessage === "string") {
      return (err as { shortMessage: string }).shortMessage;
    }
    return err.message;
  }
  return String(err);
}

export function isHeadroomRevert(err: unknown): boolean {
  let cause: unknown = err;
  let depth = 0;
  while (cause && depth < 10) {
    const msg = formatError(cause);
    if (msg.includes("InsufficientHeadroom") || msg.includes(INSUFFICIENT_HEADROOM_SELECTOR)) return true;
    cause = cause instanceof Error ? cause.cause : undefined;
    depth++;
  }
  return false;
}
