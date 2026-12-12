import { afterEach, describe, expect, test } from "bun:test";
import { getMarketMode, getMarketplaceReadiness, isJupiterSwapReady, isSimulationMode } from "./config";

const originalMode = process.env.AHE_MARKET_MODE;
const originalRpc = process.env.SOLANA_RPC_URL;
const originalPublicRpc = process.env.NEXT_PUBLIC_SOLANA_RPC_URL;
const originalCluster = process.env.NEXT_PUBLIC_SOLANA_CLUSTER;
const originalEnableTrading = process.env.NEXT_PUBLIC_ENABLE_REAL_PUMP_TRADING;
const originalTradingVerified = process.env.NEXT_PUBLIC_PUMP_TRADING_VERIFIED;
const originalJupiterApiKey = process.env.JUPITER_API_KEY;

afterEach(() => {
  if (originalMode === undefined) delete process.env.AHE_MARKET_MODE;
  else process.env.AHE_MARKET_MODE = originalMode;
  if (originalRpc === undefined) delete process.env.SOLANA_RPC_URL;
  else process.env.SOLANA_RPC_URL = originalRpc;
  if (originalPublicRpc === undefined) delete process.env.NEXT_PUBLIC_SOLANA_RPC_URL;
  else process.env.NEXT_PUBLIC_SOLANA_RPC_URL = originalPublicRpc;
  if (originalCluster === undefined) delete process.env.NEXT_PUBLIC_SOLANA_CLUSTER;
  else process.env.NEXT_PUBLIC_SOLANA_CLUSTER = originalCluster;
  if (originalEnableTrading === undefined) delete process.env.NEXT_PUBLIC_ENABLE_REAL_PUMP_TRADING;
  else process.env.NEXT_PUBLIC_ENABLE_REAL_PUMP_TRADING = originalEnableTrading;
  if (originalTradingVerified === undefined) delete process.env.NEXT_PUBLIC_PUMP_TRADING_VERIFIED;
  else process.env.NEXT_PUBLIC_PUMP_TRADING_VERIFIED = originalTradingVerified;
  if (originalJupiterApiKey === undefined) delete process.env.JUPITER_API_KEY;
  else process.env.JUPITER_API_KEY = originalJupiterApiKey;
});

describe("AHE Market runtime guard", () => {
  test("defaults to simulation", () => {
    delete process.env.AHE_MARKET_MODE;
    expect(getMarketMode()).toBe("simulation");
    expect(isSimulationMode()).toBe(true);
  });

  test("does not enable real transactions in devnet or mainnet mode", () => {
    process.env.NEXT_PUBLIC_SOLANA_CLUSTER = "mainnet-beta";
    process.env.NEXT_PUBLIC_ENABLE_REAL_PUMP_TRADING = "false";
    process.env.NEXT_PUBLIC_PUMP_TRADING_VERIFIED = "false";
    for (const mode of ["devnet", "mainnet"]) {
      process.env.AHE_MARKET_MODE = mode;
      const readiness = getMarketplaceReadiness();
      expect(readiness.launchesEnabled).toBe(false);
      expect(readiness.realTransactionsEnabled).toBe(false);
      expect(readiness.productionReady).toBe(false);
      expect(readiness.integrations.pumpFun).toBe("not-implemented");
    }
  });

  test("enables the Jupiter path only when every mainnet gate is explicitly satisfied", () => {
    process.env.AHE_MARKET_MODE = "mainnet";
    process.env.NEXT_PUBLIC_SOLANA_CLUSTER = "mainnet-beta";
    process.env.NEXT_PUBLIC_ENABLE_REAL_PUMP_TRADING = "true";
    process.env.NEXT_PUBLIC_PUMP_TRADING_VERIFIED = "true";
    process.env.JUPITER_API_KEY = "test-key";
    process.env.SOLANA_RPC_URL = "https://rpc.example.invalid";
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL = "https://rpc.example.invalid";
    expect(isJupiterSwapReady()).toBe(true);
    process.env.NEXT_PUBLIC_PUMP_TRADING_VERIFIED = "false";
    expect(isJupiterSwapReady()).toBe(false);
    process.env.NEXT_PUBLIC_PUMP_TRADING_VERIFIED = "true";
    process.env.SOLANA_RPC_URL = "http://rpc.example.invalid";
    expect(isJupiterSwapReady()).toBe(false);
    process.env.SOLANA_RPC_URL = "https://rpc.example.invalid";
    delete process.env.NEXT_PUBLIC_SOLANA_RPC_URL;
    expect(isJupiterSwapReady()).toBe(false);
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL = "https://rpc.example.invalid";
    delete process.env.SOLANA_RPC_URL;
    expect(isJupiterSwapReady()).toBe(false);
    process.env.SOLANA_RPC_URL = "https://rpc.example.invalid";
    delete process.env.JUPITER_API_KEY;
    expect(isJupiterSwapReady()).toBe(false);
  });

  test("fails closed for an unknown mode", () => {
    process.env.AHE_MARKET_MODE = "production-ish";
    const readiness = getMarketplaceReadiness();
    expect(readiness.mode).toBe("invalid");
    expect(readiness.launchesEnabled).toBe(false);
    expect(readiness.realTransactionsEnabled).toBe(false);
  });

  test("reports RPC configuration without claiming the Pump.fun adapter exists", () => {
    process.env.AHE_MARKET_MODE = "devnet";
    process.env.SOLANA_RPC_URL = "https://example.invalid";
    const readiness = getMarketplaceReadiness();
    expect(readiness.integrations.solanaRpc).toBe("configured");
    expect(readiness.integrations.pumpFun).toBe("not-implemented");
  });
  test("normalizes mode casing and keeps simulated transactions explicitly simulated", () => {
    process.env.AHE_MARKET_MODE = "SIMULATION";
    const readiness = getMarketplaceReadiness();
    expect(readiness.mode).toBe("simulation");
    expect(readiness.launchesEnabled).toBe(true);
    expect(readiness.realTransactionsEnabled).toBe(false);
    expect(readiness.productionReady).toBe(false);
  });

  test("does not infer RPC connectivity when no RPC URL is configured", () => {
    process.env.AHE_MARKET_MODE = "devnet";
    delete process.env.SOLANA_RPC_URL;
    expect(getMarketplaceReadiness().integrations.solanaRpc).toBe("not-configured");
  });

});
