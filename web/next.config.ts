import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @rainbow-me/rainbowkit's Coinbase/base connector transitively pulls in
  // @coinbase/cdp-sdk, which dynamically imports optional @x402/* packages
  // we don't install (they're only needed for x402 payments). Webpack tries
  // to statically resolve those dynamic imports during the SSR build and
  // fails; keep the whole SDK external instead of installing dead weight.
  serverExternalPackages: ["@coinbase/cdp-sdk", "@base-org/account"],
  // Pin the workspace root to this app: a stray lockfile in a parent
  // directory otherwise makes Next.js guess (and warn about) the root.
  turbopack: {
    root: path.join(__dirname),
  },
};

export default nextConfig;
