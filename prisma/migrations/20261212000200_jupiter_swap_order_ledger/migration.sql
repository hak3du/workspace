-- Persistent order ownership and execution lifecycle for Jupiter Swap V2.
CREATE TABLE "JupiterSwapOrder" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "requestId" TEXT NOT NULL,
  "messageHash" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "walletAddress" TEXT NOT NULL,
  "inputMint" TEXT NOT NULL,
  "outputMint" TEXT NOT NULL,
  "inputAmount" TEXT NOT NULL,
  "quotedOutputAmount" TEXT NOT NULL,
  "feeMint" TEXT,
  "feeBps" INTEGER,
  "referralAccount" TEXT,
  "referralFeeBps" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'ORDERED',
  "txSignature" TEXT,
  "executedInputAmount" TEXT,
  "executedOutputAmount" TEXT,
  "lastError" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "JupiterSwapOrder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "JupiterSwapOrder_requestId_key" ON "JupiterSwapOrder"("requestId");
CREATE UNIQUE INDEX "JupiterSwapOrder_txSignature_key" ON "JupiterSwapOrder"("txSignature");
CREATE INDEX "JupiterSwapOrder_userId_createdAt_idx" ON "JupiterSwapOrder"("userId", "createdAt");
CREATE INDEX "JupiterSwapOrder_walletAddress_createdAt_idx" ON "JupiterSwapOrder"("walletAddress", "createdAt");
CREATE INDEX "JupiterSwapOrder_status_createdAt_idx" ON "JupiterSwapOrder"("status", "createdAt");
