const live = process.env.ZG_LIVE === "1";

if (live) {
  // Asking for a live run without credentials is a FAILURE, not a quiet
  // fallback to replay. A silent downgrade would report green while
  // proving nothing about 0G.
  const missing = ["ZG_PRIVATE_KEY", "ZG_ROUTER_API_KEY"].filter((k) => !process.env[k]);
  if (missing.length > 0) {
    throw new Error(
      `ZG_LIVE=1 was set but ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} missing. ` +
        `Refusing to fall back to replay mode and report a false green.`,
    );
  }
  console.log("\n*** LIVE MODE — real 0G calls. Budget: 50 router requests/day, 10/min. ***\n");
} else {
  console.log(
    "\n*** REPLAY MODE — all 0G responses served from cassettes/. " +
      "Zero network calls, zero quota used. Run `ZG_LIVE=1 npm test` to exercise the real network. ***\n",
  );
}
