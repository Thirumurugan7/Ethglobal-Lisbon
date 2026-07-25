"use client";

import { panelStyles as styles } from "./styles";

// Shared write-action button: when the gate isn't ready (wallet disconnected
// or wrong chain), the button disables itself and swaps its label for the
// gate's reason ("Connect wallet" / "Switch to {net.name}").
export function ActionButton({
  ready,
  disabledReason,
  label,
  onClick,
  variant = "primary",
  busy = false,
}: {
  ready: boolean;
  disabledReason?: string;
  label: string;
  onClick: () => void;
  variant?: "primary" | "secondary";
  busy?: boolean;
}) {
  const style = !ready ? styles.buttonDisabled : variant === "primary" ? styles.button : styles.buttonSecondary;
  return (
    <button style={style} disabled={!ready || busy} onClick={onClick}>
      {ready ? (busy ? "confirm in wallet…" : label) : disabledReason}
    </button>
  );
}
