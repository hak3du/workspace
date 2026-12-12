-- Separate registry for verified real Pump.fun launches. Never mix these rows
-- with the legacy simulated Token/Trade tables.
CREATE TABLE "OnchainLaunch" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "mint" TEXT NOT NULL,
  "txSignature" TEXT NOT NULL,
  "creatorWallet" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "cluster" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "symbol" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "imageUrl" TEXT,
  "metadataUri" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OnchainLaunch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "OnchainLaunch_mint_key" ON "OnchainLaunch"("mint");
CREATE UNIQUE INDEX "OnchainLaunch_txSignature_key" ON "OnchainLaunch"("txSignature");
CREATE INDEX "OnchainLaunch_createdAt_idx" ON "OnchainLaunch"("createdAt");
CREATE INDEX "OnchainLaunch_creatorWallet_idx" ON "OnchainLaunch"("creatorWallet");
