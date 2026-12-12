import { describe, expect, test } from "bun:test";
import { extractPumpFeeTransfers } from "./pump-fee-evidence";

const pump = "Pump1111111111111111111111111111111111111";
const creator = "Creator11111111111111111111111111111111111";
const platform = "Platform111111111111111111111111111111111";

function transfer(destination: string, lamports: number) {
  return {
    program: "system",
    programId: "11111111111111111111111111111111",
    parsed: { type: "transfer", info: { source: "Payer1111111111111111111111111111111111", destination, lamports } },
  };
}

describe("extractPumpFeeTransfers", () => {
  test("counts only recipient transfers nested under a configured Pump instruction", () => {
    const result = extractPumpFeeTransfers(
      [{ programId: pump }],
      [{ index: 0, instructions: [transfer(creator, 700), transfer(platform, 300)] }],
      [pump], creator, platform,
    );
    expect(result).toEqual({ creatorLamports: 700n, platformLamports: 300n });
  });

  test("ignores direct transfers not nested under a Pump instruction", () => {
    const result = extractPumpFeeTransfers(
      [{ programId: "11111111111111111111111111111111" }],
      [{ index: 0, instructions: [transfer(creator, 700), transfer(platform, 300)] }],
      [pump], creator, platform,
    );
    expect(result).toBeNull();
  });

  test("rejects evidence missing either recipient", () => {
    const result = extractPumpFeeTransfers(
      [{ programId: pump }],
      [{ index: 0, instructions: [transfer(creator, 1_000)] }],
      [pump], creator, platform,
    );
    expect(result).toBeNull();
  });

  test("ignores malformed and non-positive transfer amounts", () => {
    const malformed = transfer(creator, 0);
    const result = extractPumpFeeTransfers(
      [{ programId: pump }],
      [{ index: 0, instructions: [malformed, transfer(platform, 500)] }],
      [pump], creator, platform,
    );
    expect(result).toBeNull();
  });

  test("does not attribute unrelated inner instructions from another program", () => {
    const result = extractPumpFeeTransfers(
      [{ programId: "Other111111111111111111111111111111111111" }],
      [{ index: 0, instructions: [transfer(creator, 700), transfer(platform, 300)] }],
      [pump], creator, platform,
    );
    expect(result).toBeNull();
  });
});
