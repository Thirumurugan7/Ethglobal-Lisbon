// Fresh process, no local cache, no upload — just: does 0G still have it?
import { Indexer } from "@0gfoundation/0g-storage-ts-sdk";

const ROOT = "0xdfc6cf6a24cc5d3c7bb01dde33c745f537bfe3835eea7d1fa392c6d14448171a";

async function main() {
  const indexer = new Indexer("https://indexer-storage-testnet-turbo.0g.ai");
  const [blob, err] = await indexer.downloadToBlob(ROOT);
  if (err !== null) { console.log("FAILED:", err.message); process.exit(1); }
  console.log("FETCHED FROM 0G:", await blob.text());
}
main();
