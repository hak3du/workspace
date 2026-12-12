# Production database cutover

## Current state

The checked-in Prisma datasource is SQLite and the only checked-in migration is an incremental SQLite migration. The application is therefore **not ready for a PostgreSQL connection string**. Changing only `DATABASE_URL` or the datasource provider would either fail at runtime or leave the database schema unmanaged.

The health endpoint intentionally reports `productionPersistence: unsupported`. Keep that gate closed until this cutover is complete.

## Required target

Use a managed PostgreSQL 15+ database with TLS enabled, automated backups, point-in-time recovery, and a connection pool sized for the deployment. Use a separate direct/database-owner URL for migration execution if the provider supplies pooled and direct URLs.

## Safe cutover sequence

1. Provision an isolated PostgreSQL staging database. Do not point the application at production yet.
2. Change the Prisma datasource provider to `postgresql` and create a **new PostgreSQL baseline migration generated from the complete current Prisma data model**. Do not reuse the SQLite migration SQL: its column types, defaults, foreign-key behavior, and timestamp representations are SQLite-specific.
3. Review the generated baseline against every model and relation in `prisma/schema.prisma`. In particular, verify `BigInt` fee-ledger fields, unique constraints, cascade behavior, nullable relations, and all indexes.
4. If existing SQLite data must be retained, export it and perform an explicit, repeatable data migration. Preserve user IDs, wallet verification state, API-key hashes, PQ identity/leaf reservations, trade history, and fee reconciliation records. Never migrate simulated mint addresses or synthetic transaction signatures as if they were on-chain evidence.
5. Apply the baseline to the empty staging database with `prisma migrate deploy`. Then run the application against staging and verify read/write behavior for every model family.
6. Run the full test suite, TypeScript check, lint, and production build. Run a migration drift check against the staged database.
7. Take a verified backup before production cutover. Set the production `DATABASE_URL` (and direct migration URL if used), deploy the matching application revision, apply migrations, and verify health plus critical read/write paths.
8. Retain a rollback plan. Do not point an older SQLite build at the PostgreSQL database, and do not delete the source SQLite database until reconciliation is signed off.

## Release acceptance criteria

- [ ] Prisma schema provider is PostgreSQL and the generated client matches it.
- [ ] A complete PostgreSQL baseline migration exists; migration history is not a partial SQLite history.
- [ ] Staging migration deploy succeeds from an empty database.
- [ ] Data migration is reconciled, if existing data is in scope.
- [ ] All application tests, typecheck, lint, and production build pass.
- [ ] Health reports database connectivity and production persistence as supported.
- [ ] Backup, restore test, and rollback procedure are documented.
- [ ] No simulated trade, launch, or fee record is represented as a real chain transaction.

## Why this is not a one-line environment change

Prisma's datasource provider is part of the generated client and migration engine. The repository currently contains SQLite-specific migration history, so switching the provider without generating and validating a PostgreSQL baseline is not a safe production migration. No database credentials or provisioned PostgreSQL instance are present in this repository context; therefore this document does not claim that a migration or live database test has run.
