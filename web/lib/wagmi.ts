import { getDefaultConfig } from "@rainbow-me/rainbowkit";
import { sepolia } from "wagmi/chains";
import { anvilFork } from "./fork-chain";

export { anvilFork };

export const config = getDefaultConfig({
  appName: "Aqua Shared-Collateral Studio",
  // NOTE: placeholder WalletConnect Cloud project id for this studio demo —
  // swap for a real one before any production deployment.
  projectId: "studio-demo",
  chains: [sepolia, anvilFork],
  ssr: true,
});
