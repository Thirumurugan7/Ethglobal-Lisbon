import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { ConfigError } from "../src/errors.js";

const FULL_ENV = {
  ZG_PRIVATE_KEY: "0x" + "a".repeat(64),
  ZG_ROUTER_API_KEY: "sk-test-key",
} as NodeJS.ProcessEnv;

describe("loadConfig", () => {
  it("throws ConfigError naming the missing variable", () => {
    expect(() => loadConfig({} as NodeJS.ProcessEnv)).toThrow(ConfigError);
    expect(() => loadConfig({} as NodeJS.ProcessEnv)).toThrow(/ZG_PRIVATE_KEY/);
  });

  it("rejects a private key that is not 0x + 64 hex chars", () => {
    expect(() => loadConfig({ ...FULL_ENV, ZG_PRIVATE_KEY: "nope" })).toThrow(ConfigError);
  });

  it("normalises a private key supplied without the 0x prefix", () => {
    const cfg = loadConfig({ ...FULL_ENV, ZG_PRIVATE_KEY: "a".repeat(64) });
    expect(cfg.privateKey).toBe("0x" + "a".repeat(64));
  });

  it("defaults to replay mode and flips to live when ZG_LIVE=1", () => {
    expect(loadConfig(FULL_ENV).mode).toBe("replay");
    expect(loadConfig({ ...FULL_ENV, ZG_LIVE: "1" }).mode).toBe("live");
  });

  it("pins the 0G chain id to 16602", () => {
    expect(loadConfig(FULL_ENV).chainId).toBe(16602);
  });
});
