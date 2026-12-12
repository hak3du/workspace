# Verified on-chain launch registry

## What is stored

Pump.fun create_v2 launches are stored in the dedicated `OnchainLaunch` model. They are intentionally separate from the legacy `Token`, `Trade`, `Holding`, and `FeeRecord` models, whose curve and activity values are simulation data.

The registration API accepts a mint, confirmed transaction signature, creator wallet, and metadata URI only after wallet approval. It independently checks:

- The signature is confirmed successfully on the configured cluster.
- The transaction contains the supplied creator as a signer and the mint as a signer.
- The transaction invokes the Pump.fun program.
- The mint resolves to a Pump bonding curve whose creator matches the supplied wallet.
- The metadata is retrieved from the Pinata IPFS gateway and contains valid name, symbol, and description fields.

The public feed returns the verified registry rows only. It deliberately does not invent price, market cap, volume, trade count, liquidity, holder count, or graduation progress.

## Required environment

- `NEXT_PUBLIC_PROJECT_ID`: Reown AppKit project ID.
- `NEXT_PUBLIC_SOLANA_CLUSTER`: explicit `devnet`, `testnet`, or `mainnet-beta` launch network. The UI defaults to devnet if unset.
- `NEXT_PUBLIC_SOLANA_RPC_URL`: optional browser RPC override.
- `DATABASE_URL`: Prisma SQLite URL for the current schema, until the documented PostgreSQL cutover is completed.
- `PINATA_JWT`: server-only Pinata JWT. Never expose it with a `NEXT_PUBLIC_` prefix.

The server verification route uses `NEXT_PUBLIC_SOLANA_RPC_URL` when configured, otherwise the cluster's public RPC endpoint. Configure a reliable server-side RPC endpoint before relying on registration in production.

## Database application

The Prisma schema and incremental SQLite SQL migrations add `OnchainLaunch` and `JupiterSwapOrder`. The repository's historical migration directory is not a complete baseline for a fresh database. Do not assume that `prisma migrate deploy` can initialize an empty database from this migration history.

For a current SQLite database managed with `prisma db push`, apply the schema with:

```sh
bunx prisma db push
bunx prisma generate
```

For an existing production database, first complete the baseline and provider-specific cutover documented in [production-database-cutover.md](./production-database-cutover.md). Do not switch the current SQLite datasource to PostgreSQL by changing only an environment variable.

## Operational boundaries

- A launch is not recorded in the registry until the server independently verifies it.
- If the chain transaction succeeds but registry sync fails, the UI preserves the transaction receipt and displays a retry warning. The user can use the mint and transaction identifiers to reconcile it.
- Duplicate mint and transaction signatures are rejected by database uniqueness constraints.
- The legacy simulated arena feed remains separate. No simulated market metrics are copied into the on-chain registry.
- This registry is not a trading adapter, fee-sharing contract, indexer, or production market-data service. Real buy/sell routing, creator/platform fee distribution, robust distributed rate limiting, PostgreSQL cutover, and end-to-end verification remain separate release gates.
