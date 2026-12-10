# Quantum Launchpad — Production Readiness Register

**Branch:** `production-hardening`  
**Assessment type:** Source-code review and hardening baseline  
**Status:** Not production approved

This register separates observed implementation facts from work that still needs implementation and runtime evidence. A feature is not considered production-ready merely because its UI or database model exists.

## Changes made on this branch

| Area | Change | Verification |
|---|---|---|
| Build integrity | Next.js no longer ignores TypeScript build errors; React strict mode enabled. | Local build must pass before release. |
| Identity safety | Shared `@nova` demo identity is rejected in production. | Source-level guard added; production auth remains unimplemented. |
| API-key secret handling | New AHE API keys are returned once and only their SHA-256 hash is persisted. | Source-level change; legacy plaintext values need migration and secure cleanup. |
| Database safety | Removed `--accept-data-loss` from the generic `db:push` script. | Package script updated. |
| Build portability | Standalone asset packaging moved to a Node script rather than shell-specific `cp`. | Source reviewed; local build required. |
| Local quality gate | `bun run check` runs TypeScript, ESLint, unit tests and a production build. | Must be run locally; no hosted runner result is claimed. |

## Additional hardening in progress

- AHE encrypt/decrypt usage increments now use conditional atomic updates inside database transactions, so concurrent requests cannot exceed a key quota and revocation is rechecked at commit time.
- AHE envelope decoding now requires canonical base64url, a 12-byte IV, a 16-byte GCM tag and a bounded ciphertext size.
- Bonding-curve quote functions reject non-finite and invalid reserve/input values.
- Added regression tests for constant-product behavior, buy/sell quotes, invalid inputs, curve progress and unmistakable simulation identifiers.\n- Added a database-aware `/api/health` readiness endpoint and baseline browser security headers.\n- AHE API key creation is restricted to the FREE sandbox tier until paid entitlements and production key custody are actually integrated; encryption requires an explicit key selection.

## Validation note

This assessment intentionally does not depend on Vercel or GitHub Actions. The repository now exposes a local `bun run check` gate, but this environment has not executed the application build or tests. A maintainer must run that command and inspect its output before merge.

## Release blockers

### P0 — Must be resolved before any public production use

1. **Authentication and authorization**
   - Implement a real identity provider and server-side session validation.
   - Replace every use of the demo principal with the authenticated principal.
   - Enforce ownership and role checks on every mutation and private read.\n   - Implement service-to-service API-key authentication, scopes and rotation; current AHE routes still require the application session, and a key ID is only a key selector.
   - Add CSRF/origin protections where cookie-authenticated mutations require them.
   - Add abuse controls: rate limits, request-size limits and audit events.

2. **Trading and wallet execution**
   - Keep launch, buy, sell and fee settlement unavailable as real-money features until a real Solana program/integration is implemented and independently tested.
   - Validate wallet ownership with signed challenges; never trust a client-supplied address.
   - Use real transaction construction, wallet signing, RPC submission and finalized confirmation.
   - Implement idempotency, replay protection, slippage limits, expiry, transaction reconciliation and failure/refund handling.
   - Keep simulated mint/signature/bot activity out of live market or financial reporting paths; production launch and trade mutation routes currently fail closed with HTTP 503.
   - Obtain a security review of the transaction/program design before mainnet.

3. **Production persistence**
   - Move from the current SQLite datasource to a managed production database selected for the deployment topology. The repository also currently contains a tracked `db/custom.db` development database; inspect its contents, remove it from the source tree, and purge/rotate any sensitive material found in its Git history before a public production release.
   - Design and check in reviewed migrations; do not use schema push as a production migration strategy.
   - Add indexes, constraints, transaction isolation/concurrency tests, backup/restore drills and retention policies.
   - Validate all monetary and token quantities using integer base units or a suitable exact-decimal representation rather than binary floating point.

4. **Cryptographic key management**
   - Move the AHE master secret out of the application database into a managed KMS/HSM or equivalent secret-management service.
   - Define key rotation, versioning, recovery, access policies and audit trails.
   - Remove the legacy `fullKeyOnce` column after a migration that securely handles any existing stored plaintext values. New code leaves this legacy column null.
   - Review the AHE design and threat model. Current AHE v1 is HKDF-SHA256 plus AES-256-GCM; it is not post-quantum encryption and must not be marketed as such.

### P1 — Required for operational readiness

- Add unit and integration tests for API validation, ownership boundaries, quota concurrency, encryption/decryption, malformed envelopes, tampering, and revocation.
- Add end-to-end tests for onboarding, session expiry, wallet connection, launch/trade failure states and recovery.
- Add structured logs with request IDs and redaction of credentials, ciphertext/plaintext and wallet-sensitive data.
- Add metrics, uptime/error monitoring, alerting, and incident runbooks (a database-aware readiness probe is now present).
- Add dependency/security scanning, secret scanning and a documented patch cadence.
- Verify deployment runtime, environment configuration, TLS, security headers, CORS, CSP and database connectivity.
- Conduct load testing and database connection-pool testing against the actual hosting environment.

## Acceptance evidence required

A release candidate can be considered for production review only when all of the following are attached to a release:

- A recorded local `bun run check` result with typecheck, lint, tests and production build all passing.
- Staging deployment URL and smoke-test evidence.
- Migration plan plus successful backup/restore evidence.
- Authentication and authorization test report.
- Solana devnet transaction IDs covering successful, failed, expired and duplicate submissions.
- Key-management and rotation test evidence.
- Independent security review and remediation closure for critical/high findings.
- Rollback procedure and named operational owner.

## Explicit limitations of this assessment

This work is based on repository source inspection and branch changes. No Vercel deployment or hosted Actions workflow is part of this hardening pass. It does not prove that the application has been deployed, that runtime behavior works, that a database has been migrated, that a wallet transaction has settled, or that the system has passed an independent security audit. Those require access to the actual deployment, infrastructure, test wallets and runtime evidence.
