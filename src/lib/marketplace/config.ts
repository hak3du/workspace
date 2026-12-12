/**
 * AHE Market deployment mode and integration readiness.
 *
 * Simulation is the safe default. Devnet and mainnet require explicit configuration.
 * Selecting "devnet" or "mainnet" does not enable real trading. The server-side
 * Pump.fun swap adapter remains disabled; client-side create_v2 token launches
 * are a separate, wallet-approved flow.
 */

export type MarketMode = "simulation" | "devnet" | "mainnet" | "invalid";

const VALID_MODES: readonly MarketMode[] = ["simulation", "devnet", "mainnet"];

export function getMarketMode(): MarketMode {
  const configured = process.env.AHE_MARKET_MODE;
  // Never default to a live network when configuration is missing.
  if (!configured) return "simulation";
  const value = configured.toLowerCase();
  return VALID_MODES.includes(value as Exclude<MarketMode, "invalid">)
    ? (value as Exclude<MarketMode, "invalid">)
    : "invalid";
}

/** True only for the legacy, explicitly simulated marketplace. */
export function isSimulationMode(): boolean {
  return getMarketMode() === "simulation";
}

/**
 * This stays false until the production-quality server-side swap/trading adapter exists.
 * Do not replace with an environment flag: configuration alone must never
 * assert that unimplemented transaction code is ready.
 */
export function isPumpFunAdapterReady(): boolean {
  return false;
}

export function getMarketplaceReadiness() {
  const mode = getMarketMode();
  const adapterReady = isPumpFunAdapterReady();
  const jupiterSwapReady = isJupiterSwapReady();

  return {
    mode,
    launchesEnabled: mode === "simulation" || adapterReady,
    realTransactionsEnabled: mode === "mainnet" && (adapterReady || jupiterSwapReady),
    productionReady: mode === "mainnet" && adapterReady,
    integrations: {
      wallet: "not-connected" as const,
      solanaRpc: process.env.SOLANA_RPC_URL ? "configured" as const : "not-configured" as const,
      pumpFun: adapterReady ? "connected" as const : "not-implemented" as const,
      jupiterSwap: jupiterSwapReady ? "connected" as const : "not-configured" as const,
      creatorFeeSharing: "limited" as const,
      aheVerification: "not-connected" as const,
    },
  };
}


/**
 * Jupiter Swap V2 is a separate integration from Pump SDK-specific trading.
 * It is enabled only by explicit mainnet deployment and operator verification flags.
 */
function isHttpsRpcEndpoint(value: string | undefined): boolean {
  if (!value) return false;
  try { return new URL(value).protocol === "https:"; } catch { return false; }
}

export function isJupiterSwapReady(): boolean {
  return process.env.AHE_MARKET_MODE?.toLowerCase() === "mainnet" &&
    process.env.NEXT_PUBLIC_SOLANA_CLUSTER === "mainnet-beta" &&
    process.env.NEXT_PUBLIC_ENABLE_REAL_PUMP_TRADING === "true" &&
    process.env.NEXT_PUBLIC_PUMP_TRADING_VERIFIED === "true" &&
    Boolean(process.env.JUPITER_API_KEY) &&
    isHttpsRpcEndpoint(process.env.SOLANA_RPC_URL) &&
    isHttpsRpcEndpoint(process.env.NEXT_PUBLIC_SOLANA_RPC_URL);
}
