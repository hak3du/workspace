import { NextRequest, NextResponse } from "next/server";
import { Connection, PublicKey, clusterApiUrl, type Cluster } from "@solana/web3.js";
import { OnlinePumpSdk } from "@pump-fun/pump-sdk";
import { db } from "@/lib/db";
import { getSessionUser } from "@/lib/session";
import { marketProxyRateLimit } from "@/lib/server/market-proxy-rate-limit";

const PUMP_PROGRAM_ID = new PublicKey("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

function selectedCluster(): Cluster {
  const value = process.env.NEXT_PUBLIC_SOLANA_CLUSTER;
  return value === "mainnet-beta" ? "mainnet-beta" : value === "testnet" ? "testnet" : "devnet";
}

/** Register only after independently re-checking the confirmed Pump curve on RPC. */
export async function POST(request: NextRequest) {
  let user;
  try { user = await getSessionUser(); }
  catch { return error("Sign in before registering a launch.", 401); }

  const rate = marketProxyRateLimit(request, "onchain-launch-register", 12);
  if (!rate.allowed) return error("Launch registration is temporarily rate limited.", 429);

  let body: { mint?: unknown; signature?: unknown; creatorWallet?: unknown; metadataUri?: unknown };
  try { body = await request.json(); }
  catch { return error("Invalid JSON request body.", 400); }

  const mintText = typeof body.mint === "string" ? body.mint : "";
  const signature = typeof body.signature === "string" ? body.signature : "";
  const creatorText = typeof body.creatorWallet === "string" ? body.creatorWallet : "";
  const metadataUri = typeof body.metadataUri === "string" ? body.metadataUri : "";
  if (mintText.length > 64 || signature.length < 80 || signature.length > 100 || creatorText.length > 64) {
    return error("Mint, signature or creator wallet is invalid.", 400);
  }

  let mint: PublicKey;
  let creator: PublicKey;
  try {
    mint = new PublicKey(mintText);
    creator = new PublicKey(creatorText);
    if (!/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(signature)) throw new Error("Invalid signature");
  } catch { return error("Mint, signature or creator wallet is invalid.", 400); }

  let metadataUrl: URL;
  try {
    metadataUrl = new URL(metadataUri);
    if (metadataUrl.protocol !== "https:" || metadataUrl.hostname !== "gateway.pinata.cloud" ||
      !metadataUrl.pathname.startsWith("/ipfs/")) throw new Error("Unsupported metadata host");
  } catch { return error("Metadata must be a Pinata HTTPS IPFS gateway URL.", 400); }

  const cluster = selectedCluster();
  const connection = new Connection(process.env.NEXT_PUBLIC_SOLANA_RPC_URL || clusterApiUrl(cluster), "confirmed");

  try {
    const existing = await db.onchainLaunch.findUnique({ where: { txSignature: signature } });
    if (existing) {
      if (existing.userId !== user.id || existing.mint !== mint.toBase58()) return error("This transaction is already registered.", 409);
      return NextResponse.json({ launch: existing, alreadyRegistered: true }, { headers: { "Cache-Control": "no-store" } });
    }

    const tx = await connection.getParsedTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    if (!tx || tx.meta?.err || !tx.transaction.signatures.includes(signature)) {
      return error("Transaction is not confirmed successfully on the configured Solana cluster.", 422);
    }
    const accountKeys = tx.transaction.message.accountKeys;
    const creatorSignedTransaction = accountKeys.some(
      (account) => account.pubkey.equals(creator) && account.signer,
    );
    const mintSignedTransaction = accountKeys.some(
      (account) => account.pubkey.equals(mint) && account.signer,
    );
    const invokesPumpProgram = tx.transaction.message.instructions.some(
      (instruction) => instruction.programId.equals(PUMP_PROGRAM_ID),
    );
    if (!creatorSignedTransaction || !mintSignedTransaction || !invokesPumpProgram ||
      !accountKeys.some((account) => account.pubkey.equals(mint))) {
      return error("The confirmed transaction does not contain the expected creator-signed Pump mint creation.", 422);
    }

    // Curve existence and creator ownership are authoritative Pump state checks.
    const pump = new OnlinePumpSdk(connection);
    const curve = await pump.fetchBondingCurve(mint);
    if (!curve || !curve.creator.equals(creator)) {
      return error("The mint does not resolve to a Pump bonding curve owned by the supplied creator wallet.", 422);
    }

    const metadataResponse = await fetch(metadataUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!metadataResponse.ok) return error("Pinned token metadata could not be retrieved.", 422);
    const metadata = await metadataResponse.json() as {
      name?: unknown; symbol?: unknown; description?: unknown; image?: unknown;
    };
    const name = typeof metadata.name === "string" ? metadata.name.trim() : "";
    const symbol = typeof metadata.symbol === "string" ? metadata.symbol.trim().toUpperCase() : "";
    const description = typeof metadata.description === "string" ? metadata.description.trim() : "";
    const imageUrl = typeof metadata.image === "string" && metadata.image.startsWith("https://") ? metadata.image : null;
    if (name.length < 2 || name.length > 32 || !/^[A-Z0-9]{2,10}$/.test(symbol) || description.length > 280) {
      return error("Pinned metadata does not contain valid token fields.", 422);
    }

    const launch = await db.onchainLaunch.create({
      data: {
        mint: mint.toBase58(),
        txSignature: signature,
        creatorWallet: creator.toBase58(),
        userId: user.id,
        cluster,
        name,
        symbol,
        description,
        imageUrl,
        metadataUri: metadataUrl.toString(),
      },
    });
    return NextResponse.json({ launch }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    console.error("on-chain launch registration failed", cause);
    return error("Could not verify and register this launch. Retry after the RPC is available.", 502);
  }
}

export async function GET(request: NextRequest) {
  const cluster = selectedCluster();
  const limitRaw = Number.parseInt(request.nextUrl.searchParams.get("limit") || "40", 10);
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(limitRaw, 100)) : 40;
  const q = (request.nextUrl.searchParams.get("q") || "").trim().slice(0, 80);
  const launches = await db.onchainLaunch.findMany({
    where: {
      cluster,
      ...(q ? { OR: [{ name: { contains: q } }, { symbol: { contains: q } }, { mint: { contains: q } }] } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true, mint: true, txSignature: true, creatorWallet: true, cluster: true,
      name: true, symbol: true, description: true, imageUrl: true, metadataUri: true, createdAt: true,
    },
  });
  return NextResponse.json({
    launches: launches.map((launch) => ({ ...launch, createdAt: launch.createdAt.toISOString() })),
    dataSource: "verified-onchain-launch-registry",
    marketMetrics: "not-provided",
  }, { headers: { "Cache-Control": "no-store" } });
}
