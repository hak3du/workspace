import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getMarketplaceReadiness, isPumpFunAdapterReady } from "@/lib/marketplace/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function hasValidPublicOrigin(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === value.replace(/\/$/, "");
  } catch {
    return false;
  }
}

/**
 * Deployment health check. It deliberately distinguishes application execution
 * from database connectivity and does not expose connection strings or errors.
 */
export async function GET() {
  const checkedAt = new Date().toISOString();
  const blockers: string[] = [];
  const checks: Record<string, "ok" | "missing" | "unsupported" | "unavailable"> = {};

  const authConfigured = Boolean(
    process.env.GITHUB_ID &&
    process.env.GITHUB_SECRET &&
    process.env.NEXTAUTH_SECRET &&
    process.env.NEXTAUTH_SECRET.length >= 32 &&
    hasValidPublicOrigin(process.env.NEXTAUTH_URL)
  );
  checks.authentication = authConfigured ? "ok" : "missing";
  if (!authConfigured) {
    blockers.push("Configure GitHub OAuth credentials, a 32+ character NEXTAUTH_SECRET, and an HTTPS NEXTAUTH_URL.");
  }

  checks.databaseConfiguration = process.env.DATABASE_URL ? "ok" : "missing";
  if (!process.env.DATABASE_URL) blockers.push("DATABASE_URL is not configured.");

  // The checked-in Prisma datasource is SQLite. A reachable local SQLite file
  // is useful for development but is not accepted as durable production
  // persistence for a multi-instance launchpad deployment.
  checks.productionPersistence = "unsupported";
  blockers.push("Prisma is still configured for SQLite; migrate to a managed production database and validate migrations before release.");

  let databaseReachable = false;
  if (process.env.DATABASE_URL) {
    try {
      await db.$queryRaw`SELECT 1`;
      databaseReachable = true;
    } catch (error) {
      const errorId = crypto.randomUUID();
      console.error("health database check failed", { errorId, error });
      checks.databaseConnectivity = "unavailable";
      blockers.push("The configured database is unreachable.");
    }
  }
  if (databaseReachable) checks.databaseConnectivity = "ok";
  else if (!checks.databaseConnectivity) checks.databaseConnectivity = "missing";

  const marketplace = getMarketplaceReadiness();
  const liveTradingReady = isPumpFunAdapterReady() && marketplace.productionReady;
  checks.liveTrading = liveTradingReady ? "ok" : "unsupported";
  if (!liveTradingReady) {
    blockers.push("Live token launch, trading, and settlement remain disabled until the real Solana/Pump adapter passes integration and mainnet validation.");
  }

  const ready = blockers.length === 0;
  return NextResponse.json(
    {
      status: ready ? "ok" : "not_ready",
      productionReady: ready,
      checks,
      capabilities: {
        liveTrading: liveTradingReady,
        marketMode: marketplace.mode,
      },
      blockers,
      checkedAt,
    },
    {
      status: ready ? 200 : 503,
      headers: { "Cache-Control": "no-store, max-age=0" },
    },
  );
}
  const databaseUrlConfigured = Boolean(process.env.DATABASE_URL);
  const tursoConfigured = Boolean(
    process.env.TURSO_DATABASE_URL && process.env.TURSO_AUTH_TOKEN
  );
  const checkedAt = new Date().toISOString();

  // Turso variables alone are not enough: db.ts still constructs a plain
  // PrismaClient and the schema still targets SQLite. Report that mismatch
  // explicitly rather than implying the remote database is connected.
  if (!databaseUrlConfigured && tursoConfigured) {
    return NextResponse.json(
      {
        status: "degraded",
        application: "ok",
        database: "adapter-not-configured",
        databaseProvider: "turso-env-present-prisma-adapter-missing",
        checkedAt,
      },
      {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }

  if (!databaseUrlConfigured) {
    return NextResponse.json(
      {
        status: "degraded",
        application: "ok",
        database: "not-configured",
        databaseProvider: "prisma-sqlite",
        checkedAt,
      },
      {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }

  try {
    await db.$queryRaw`SELECT 1`;
    return NextResponse.json(
      {
        status: "ok",
        application: "ok",
        database: "reachable",
        databaseProvider: tursoConfigured
          ? "prisma-configured-turso-not-confirmed"
          : "prisma-configured",
        checkedAt,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const errorId = crypto.randomUUID();
    console.error("health database check failed", { errorId, error });
    return NextResponse.json(
      {
        status: "degraded",
        application: "ok",
        database: "unreachable",
        databaseProvider: "prisma-configured",
        errorId,
        checkedAt,
      },
      {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }
}
