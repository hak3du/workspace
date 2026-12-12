type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface PumpFeeTransferEvidence {
  creatorLamports: bigint;
  platformLamports: bigint;
}

/**
 * Extract only explicit System Program transfers emitted by CPI beneath a
 * configured Pump instruction. Net account balance changes alone are not
 * sufficient evidence: unrelated transfers, rent refunds, and fee-payer costs
 * can otherwise be misattributed as creator/platform revenue.
 */
export function extractPumpFeeTransfers(
  outerInstructions: unknown,
  innerInstructionGroups: unknown,
  supportedProgramIds: readonly string[],
  creatorWallet: string,
  platformWallet: string,
): PumpFeeTransferEvidence | null {
  if (!Array.isArray(outerInstructions) || !Array.isArray(innerInstructionGroups) ||
      !supportedProgramIds.length || creatorWallet === platformWallet) return null;

  let creatorLamports = 0n;
  let platformLamports = 0n;
  const systemProgram = "11111111111111111111111111111111";

  for (const group of innerInstructionGroups) {
    if (!isRecord(group) || !Number.isInteger(group.index) ||
        !Array.isArray(group.instructions)) continue;
    const parent = outerInstructions[group.index as number];
    if (!isRecord(parent) || typeof parent.programId !== "string" ||
        !supportedProgramIds.includes(parent.programId)) continue;

    for (const instruction of group.instructions) {
      if (!isRecord(instruction) || instruction.programId !== systemProgram ||
          instruction.program !== "system" || !isRecord(instruction.parsed) ||
          instruction.parsed.type !== "transfer" || !isRecord(instruction.parsed.info)) continue;

      const info = instruction.parsed.info;
      if (typeof info.source !== "string" || typeof info.destination !== "string" ||
          typeof info.lamports !== "number" || !Number.isSafeInteger(info.lamports) ||
          info.lamports <= 0) continue;

      if (info.destination === creatorWallet) creatorLamports += BigInt(info.lamports);
      if (info.destination === platformWallet) platformLamports += BigInt(info.lamports);
    }
  }

  if (creatorLamports <= 0n || platformLamports <= 0n) return null;
  return { creatorLamports, platformLamports };
}
