import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Readiness probe for the application and its configured database.
 * Returns no secrets or connection details.
 */
export async function GET() {
  const checkedAt = new Date().toISOString();

  try {
    await db.$queryRawUnsafe("SELECT 1");
    return NextResponse.json(
      { status: "ok", checks: { database: "ok" }, checkedAt },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { status: "not_ready", checks: { database: "unavailable" }, checkedAt },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
