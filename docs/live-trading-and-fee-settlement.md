# Live swap execution and creator-fee distribution

## Jupiter Swap V2 execution

The live swap panel uses Jupiter Swap V2 `/order` and `/execute` on mainnet. The user connects through Reown AppKit, verifies wallet ownership with the application's expiring single-use Ed25519 challenge, receives a live order, reviews it, and signs the transaction in the connected wallet. The server persists each order before returning a transaction to the browser. Execution is bound to that stored request ID, account, wallet, and SHA-256 hash of the exact serialized transaction message. The server verifies the signed message matches the stored order before submission, and a conditional status transition prevents duplicate submissions. The authenticated status endpoint exposes the order lifecycle and transaction signature to its owner, and can reconcile uncertain outcomes directly against Solana RPC using the deterministic transaction signature. The server accepts execution only when:

- Mainnet mode, the mainnet-beta cluster, the two explicit trading verification flags, a Jupiter API key, and matching HTTPS browser/server Solana RPC endpoints are configured.
- The user has an authenticated session.
- The taker address is linked to that user and verified.
- The transaction is valid base64, deserializes as a versioned transaction, and includes a non-zero signature from the verified taker in the fee-payer slot.
- The Jupiter request ID is supplied for managed execution.

JupiterZ may require a later market-maker signature during execution; the server permits those protocol-managed slots to remain unsigned while still requiring the taker signature. The UI simulates the transaction before requesting wallet approval and warns against retrying when execution outcome is unknown.

Jupiter's current Swap V2 order/execute contract is documented at [Jupiter Order & Execute](https://developers.jup.ag/docs/swap/order-and-execute). The implementation does not send user private keys to the server.

## Optional Quantum Launchpad referral revenue

Jupiter's referral program is separate from Pump creator fees. It can be enabled by setting:

- `JUPITER_REFERRAL_ACCOUNT`: the initialized Jupiter referral account.
- `JUPITER_REFERRAL_FEE_BPS`: an explicit integer between 50 and 255 basis points.

Before enabling it, initialize a Jupiter referral token account for every fee mint that the app expects to collect. Jupiter may return a valid swap order without integrator fees when the referral token account for the selected fee mint is missing. The order route therefore rejects an order unless Jupiter reports the configured referral account and at least the configured fee rate. The UI discloses the configured referral rate and fee mint before the user signs.

Jupiter retains 20% of the integrator referral fee; the configured rate is gross, not the net amount received by the project. The referral account and per-mint referral token accounts must be provisioned and controlled by the project operator. Never set the referral environment variables until setup is complete and the expected fee mint has been tested.

## Pump.fun creator fee sharing

Verified launch cards expose a creator-only fee-sharing control. The connected creator can provide 1–10 shareholder addresses and basis-point allocations. If configured, a selectable 5% AHE platform recipient is prefilled from `NEXT_PUBLIC_AHE_PLATFORM_FEE_WALLET`; the creator must explicitly add it and approve the final split. The application validates canonical Solana addresses, rejects duplicates, and requires the shares to total exactly 10,000 BPS.

For a non-graduated, SOL-quoted Pump coin, the UI builds the Pump Fees `create_fee_sharing_config` and `update_fee_shares_v2` instructions into one wallet-approved transaction. The first step migrates the creator vault to the sharing-config PDA; the second sets the final shareholder list. Pump revokes the admin after this final configuration, so the split is irreversible. The UI explicitly warns the creator before wallet approval.

Once configured, anyone may trigger `distribute_creator_fees_v2`; the app provides a creator-facing button that submits this permissionless distribution instruction using the current shareholder list decoded from chain state.

**Graduated-coin boundary:** the creator fee UI calls `OnlinePumpSdk.buildDistributeCreatorFeesInstructions` when that method is available at runtime; the helper can assemble curve/pool sweeps and the final distribution. If the installed SDK does not expose it, the UI blocks graduated payouts rather than attempting an incomplete transaction. The repository currently pins `@pump-fun/pump-sdk` 4.1.0, so graduated-flow support remains unverified until the installed package is checked and a live controlled test succeeds.

## Release gates and configuration

The Prisma schema now includes a persistent `JupiterSwapOrder` ledger. Apply the incremental SQLite schema update with `bunx prisma db push` and regenerate the Prisma client with `bunx prisma generate` before enabling the route. The example environment includes the explicit gates. They remain disabled by default. For any real-money deployment, first verify:

1. The project referral account and all supported referral token accounts are initialized.
2. The Pump creator fee split has been reviewed and approved by the actual creator.
3. The deployment uses a reliable mainnet RPC shared by the browser and server.
4. Reown's allowed origins and project metadata match the production origin.
5. The application database schema is applied and backed up.
6. A controlled low-value mainnet test verifies the complete quote, signing, execution, fee receipt, and reconciliation lifecycle.

No live swap, referral payout, or Pump fee distribution has been submitted from this repository-editing session. A successful build, typecheck, and automated test run have not been claimed.
