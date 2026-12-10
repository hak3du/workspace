import { describe, expect, test } from "bun:test";
import {
  K,
  curveProgress,
  fakeMint,
  fakeTxSig,
  solOut,
  spotPrice,
  tokensOut,
  type CurveState,
} from "../src/lib/bonding";

const initial: CurveState = {
  virtualSol: 30,
  virtualToken: 1_000_000_000,
};

describe("bonding curve arithmetic", () => {
  test("buy quote preserves the configured constant-product invariant", () => {
    const amountOut = tokensOut(initial, 1);
    expect(amountOut).toBeGreaterThan(0);
    expect(amountOut).toBeLessThan(initial.virtualToken);

    const afterBuy = {
      virtualSol: initial.virtualSol + 1,
      virtualToken: initial.virtualToken - amountOut,
    };
    expect(afterBuy.virtualSol * afterBuy.virtualToken).toBeCloseTo(K, 4);
  });

  test("sell quote returns a positive bounded SOL amount", () => {
    const amountOut = tokensOut(initial, 1);
    const afterBuy = {
      virtualSol: initial.virtualSol + 1,
      virtualToken: initial.virtualToken - amountOut,
    };
    const solReturned = solOut(afterBuy, amountOut / 2);
    expect(solReturned).toBeGreaterThan(0);
    expect(solReturned).toBeLessThan(afterBuy.virtualSol);
  });

  test("invalid and non-finite inputs fail closed", () => {
    expect(tokensOut(initial, 0)).toBe(0);
    expect(tokensOut(initial, -1)).toBe(0);
    expect(tokensOut(initial, Number.POSITIVE_INFINITY)).toBe(0);
    expect(solOut(initial, Number.NaN)).toBe(0);
    expect(solOut({ virtualSol: -1, virtualToken: 10 }, 1)).toBe(0);
    expect(spotPrice({ virtualSol: 10, virtualToken: 0 })).toBe(0);
  });

  test("spot price and progress remain within their expected domains", () => {
    expect(spotPrice(initial)).toBeGreaterThan(0);
    expect(curveProgress(initial)).toBe(0);
    expect(curveProgress({ virtualSol: 85, virtualToken: 1 })).toBe(100);
    expect(curveProgress({ virtualSol: 1000, virtualToken: 1 })).toBe(100);
    expect(curveProgress({ virtualSol: Number.NaN, virtualToken: 1 })).toBe(0);
    expect(curveProgress({ virtualSol: Number.POSITIVE_INFINITY, virtualToken: 1 })).toBe(0);
  });

  test("simulated mint and signature identifiers cannot be mistaken for chain data", () => {
    expect(fakeMint()).toMatch(/^SIMULATED:/);
    expect(fakeTxSig()).toMatch(/^SIMULATED:/);
  });
});
