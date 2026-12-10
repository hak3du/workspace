// Quantum Labs — AHE API keys: list + create.
// The full secret is returned once at creation and is never persisted.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionUser } from "@/lib/session";
import { generateApiKey } from "@/lib/ahe";
import type { ApiKeyDTO } from "@/lib/types";

export const dynamic = "force-dynamic";

type KeyRow = {
  id: string;
  label: string;
  prefix: string;
  environment: string;
  plan: string;
  quota: number;
  used: number;
  revoked: boolean;
  lastUsedAt: Date | null;
  createdAt: Date;
};

function toKeyDTO(k: KeyRow): ApiKeyDTO {
  return {
    id: k.id,
    label: k.label,
    prefix: k.prefix,
    environment: k.environment as ApiKeyDTO["environment"],
    plan: k.plan,
    quota: k.quota,
    used: k.used,
    revoked: k.revoked,
    lastUsedAt: k.lastUsedAt ? k.lastUsedAt.toISOString() : null,
    createdAt: k.createdAt.toISOString(),
  };
}

export async function GET() {
  try {
    const user = await getSessionUser();
    const keys = await db.apiKey.findMany({
      where: { userId: user.id },
      orderBy: [{ revoked: "asc" }, { createdAt: "desc" }],
    });
    return NextResponse.json({ keys: keys.map(toKeyDTO) }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (err) {
    console.error("ahe/keys GET error", err);
    return NextResponse.json({ error: "Failed to load API keys" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser();
    const body = (await req.json().catch(() => ({}))) as {
      label?: unknown;
      environment?: unknown;
      plan?: unknown;
    };

    const label = typeof body.label === "string" ? body.label.trim() : "";
    if (label.length < 2 || label.length > 40) {
      return NextResponse.json({ error: "Label must be 2–40 characters" }, { status: 400 });
    }

    // No billing/entitlement service is connected. Do not let callers grant
    // themselves production access or paid quotas by editing the request body.
    if (body.environment !== undefined && body.environment !== "SANDBOX") {
      return NextResponse.json(
        { error: "Production API keys are disabled until production authentication and key custody are configured" },
        { status: 403 }
      );
    }
    if (body.plan !== undefined && body.plan !== "FREE") {
      return NextResponse.json(
        { error: "Paid API plans require verified billing entitlements; only FREE is available" },
        { status: 403 }
      );
    }
    const environment = "SANDBOX" as const;
    const plan = "FREE" as const;

    const { fullKey, prefix, hash } = await generateApiKey(environment);
    const key = await db.apiKey.create({
      data: {
        userId: user.id,
        label,
        prefix,
        keyHash: hash,
        // fullKeyOnce is intentionally left null. The legacy nullable column
        // remains for migration compatibility, but new secrets are never stored.
        environment,
        plan,
        quota: 1000,
      },
    });

    return NextResponse.json({ key: toKeyDTO(key), fullKey }, { status: 201, headers: { "Cache-Control": "no-store, private", Pragma: "no-cache" } });
  } catch (err) {
    console.error("ahe/keys POST error", err);
    return NextResponse.json({ error: "Failed to create API key" }, { status: 500 });
  }
}
