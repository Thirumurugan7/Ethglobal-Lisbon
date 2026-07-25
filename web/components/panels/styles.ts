import type { CSSProperties } from "react";

// Shared look for the six action panels — mirrors PositionDashboard's card
// styling so the page reads as one system.
export const panelStyles: Record<string, CSSProperties> = {
  card: {
    border: "1px solid #e2e2e2",
    borderRadius: "12px",
    padding: "1.25rem",
    fontFamily: "system-ui, sans-serif",
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
  },
  h3: {
    margin: 0,
    fontSize: "1rem",
  },
  hint: {
    margin: 0,
    fontSize: "0.8rem",
    color: "#666",
  },
  row: {
    display: "flex",
    gap: "0.5rem",
    flexWrap: "wrap",
    alignItems: "center",
  },
  field: {
    display: "flex",
    flexDirection: "column",
    gap: "0.25rem",
    fontSize: "0.8rem",
    color: "#444",
  },
  input: {
    padding: "0.4rem 0.5rem",
    borderRadius: "6px",
    border: "1px solid #ccc",
    fontSize: "0.85rem",
    width: "10rem",
  },
  button: {
    padding: "0.5rem 0.9rem",
    borderRadius: "8px",
    border: "1px solid #2563eb",
    background: "#2563eb",
    color: "#fff",
    fontSize: "0.85rem",
    fontWeight: 600,
    cursor: "pointer",
  },
  buttonSecondary: {
    padding: "0.5rem 0.9rem",
    borderRadius: "8px",
    border: "1px solid #999",
    background: "#fff",
    color: "#333",
    fontSize: "0.85rem",
    fontWeight: 600,
    cursor: "pointer",
  },
  buttonDisabled: {
    padding: "0.5rem 0.9rem",
    borderRadius: "8px",
    border: "1px solid #ccc",
    background: "#eee",
    color: "#999",
    fontSize: "0.85rem",
    fontWeight: 600,
    cursor: "not-allowed",
  },
  fact: {
    fontSize: "0.8rem",
    color: "#444",
  },
  errorBox: {
    fontSize: "0.82rem",
    color: "#b91c1c",
    background: "#fef2f2",
    border: "1px solid #fecaca",
    borderRadius: "8px",
    padding: "0.5rem 0.65rem",
  },
  successBox: {
    fontSize: "0.85rem",
    color: "#15803d",
    background: "#f0fdf4",
    border: "1px solid #bbf7d0",
    borderRadius: "8px",
    padding: "0.6rem 0.75rem",
  },
};
