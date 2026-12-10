# Quantum Launchpad — Production Readiness Register

**Branch:** `production-hardening`  
**Assessment type:** Source-code review and hardening baseline  
**Status:** Not production approved

This register separates observed implementation facts from work that still needs implementation and runtime evidence. A feature is not considered production-ready merely because its UI or database model exists.

## Changes made on this branch

| Area | Change | Verification |
|---|---|---|
| Build integrity | Next.js no longer ignores TypeScript build errors; React strict mode enabled. | CI build/typecheck pending. |
| Identity safety | Shared `@nova` demo identity is rejected in production. | Source-level guard added; production auth remains unimplemented. |
| API-key secret handling | New AHE API keys are returned once and only their SHA-256 hash is persisted. | Source-level change; legacy plaintext values need migration and secure cleanup. |
| Database safety | Removed `--accept-data-loss` from the generic `db:push` script. | Package script updated. |
| Build portability | Standalone asset packaging moved to a Node script rather than shell-specific `cp`. | CI build pending. |
| CI | Added frozen-lockfile install, Prisma generation, TypeScript, ESLint and production build. | Workflow run must complete successfully. |

## Additional hardening in progress

- AHE encrypt/decrypt usage increments now use conditional atomic updates inside database transactions, so concurrent requests cannot exceed a key quota and revocation is rechecked at commit time.
- AHE envelope decoding now requires canonical base64url, a 12-byte IV, a 16-byte GCM tag and a bounded ciphertext size.
- Bonding-curve quote functions reject non-finite and invalid reserve/input values.
- Added regression tests for constant-product behavior, buy/sell quotes, invalid inputs and curve progress.

## Validation note

GitHub Actions creates workflow runs but the hosted job terminates before any runner step is recorded (`steps: []`, no runner ID). This is an infrastructure/runner-level failure, not a passing or failing TypeScript/test result. The Vercel status check is also still pending. A maintainer must restore usable CI execution and inspect the actual build output before merge.

## Release blockers

### P0 — Must be resolved before any public production use

1. **Authentication and authorization**
   - Implement a real identity provider and server-side session validation.
   - Replace every use of the demo principal with the authenticated principal.
   - Enforce ownership and role checks on every mutation and private read.
   - Add CSRF/origin protections where cookie-authenticated mutations require them.
   - Add abuse controls: rate limits, request-size limits and audit events.

2. **Trading and wallet execution**
   - Keep launch, buy, sell and fee settlement unavailable as real-money features until a real Solana program/integration is implemented and independently tested.
   - Validate wallet ownership with signed challenges; never trust a client-supplied address.
   - Use real transaction construction, wallet signing, RPC submission and finalized confirmation.
   - Implement idempotency, replay protection, slippage limits, expiry, transaction reconciliation and failure/refund handling.
   - Remove simulated mint/signature/bot activity from any live market or financial reporting path.
   - Obtain a security review of the transaction/program design before mainnet.

3. **Production persistence**
   - Move from the current SQLite datasource to a managed production database selected for the deployment topology.
   - Design and check in reviewed migrations; do not use schema push as a production migration strategy.
   - Add indexes, constraints, transaction isolation/concurrency tests, backup/restore drills and retention policies.
   - Validate all monetary and token quantities using integer base units or a suitable exact-decimal representation rather than binary floating point.

4. **Cryptographic key management**
   - Move the AHE master secret out of the application database into a managed KMS/HSM or equivalent secret-management service.
   - Define key rotation, versioning, recovery, access policies and audit trails.
   - Remove the legacy `fullKeyOnce` column after a migration that securely handles any existing stored plaintext values.
   - Review the AHE design and threat model. Current AHE v1 is HKDF-SHA256 plus AES-256-GCM; it is not post-quantum encryption and must not be marketed as such.

### P1 — Required for operational readiness

- Add unit and integration tests for API validation, ownership boundaries, quota concurrency, encryption/decryption, malformed envelopes, tampering, and revocation.
- Add end-to-end tests for onboarding, session expiry, wallet connection, launch/trade failure states and recovery.
- Add structured logs with request IDs and redaction of credentials, ciphertext/plaintext and wallet-sensitive data.
- Add metrics, uptime/error monitoring, alerting, health/readiness probes and incident runbooks.
- Add dependency/security scanning, secret scanning and a documented patch cadence.
- Verify deployment runtime, environment configuration, TLS, security headers, CORS, CSP and database connectivity.
- Conduct load testing and database connection-pool testing against the actual hosting environment.

## Acceptance evidence required

A release candidate can be considered for production review only when all of the following are attached to a release:

- CI run with typecheck, lint, tests and production build all passing.
- Staging deployment URL and smoke-test evidence.
- Migration plan plus successful backup/restore evidence.
- Authentication and authorization test report.
- Solana devnet transaction IDs covering successful, failed, expired and duplicate submissions.
- Key-management and rotation test evidence.
- Independent security review and remediation closure for critical/high findings.
- Rollback procedure and named operational owner.

## Explicit limitations of this assessment

This work is based on repository source inspection and branch changes. It does not prove that the application has been deployed, that runtime behavior works, that a database has been migrated, that a wallet transaction has settled, or that the system has passed an independent security audit. Those require access to the actual deployment, infrastructure, test wallets and runtime evidence.
