import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { Connection } from "@solana/web3.js";
import { db } from "@/lib/db";
import { marketProxyRateLimit } from "@/lib/server/market-proxy-rate-limit";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Sign in to check swap status." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const rate = marketProxyRateLimit(request, "jupiter-status", 30);
  if (!rate.allowed) return NextResponse.json({ error: "Too many status checks. Wait briefly and retry." }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds), "Cache-Control": "no-store" } });
  const requestId = request.nextUrl.searchParams.get("requestId") || "";
  if (requestId.length < 8 || requestId.length > 256 || !/^[\x20-\x7E]+$/.test(requestId)) {
    return NextResponse.json({ error: "A valid Jupiter request ID is required." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  try {
    let order = await db.jupiterSwapOrder.findFirst({
      where: { requestId, userId: session.user.id },
      select: {
        id: true, requestId: true, walletAddress: true, inputMint: true, outputMint: true,
        inputAmount: true, quotedOutputAmount: true, status: true, txSignature: true,
        executedInputAmount: true, executedOutputAmount: true, feeMint: true,
        feeBps: true, referralAccount: true, referralFeeBps: true, createdAt: true, updatedAt: true,
        lastError: true,
      },
    });
    if (!order) return NextResponse.json({ error: "Swap order not found for this account." }, { status: 404, headers: { "Cache-Control": "no-store" } });

    // When Jupiter's execute response was lost, reconcile the deterministic
    // transaction signature from the signed message against Solana RPC.
    if ((order.status === "SUBMITTING" || order.status === "UNKNOWN") && order.txSignature && process.env.SOLANA_RPC_URL) {
      const connection = new Connection(process.env.SOLANA_RPC_URL, "confirmed");
      const statuses = await connection.getSignatureStatuses([order.txSignature], { searchTransactionHistory: true });
      const chainStatus = statuses.value[0];
      if (chainStatus?.err) {
        await db.jupiterSwapOrder.update({
          where: { id: order.id },
          data: { status: "FAILED", lastError: "Solana RPC reports a failed transaction." },
        });
      } else if (chainStatus?.confirmationStatus === "confirmed" || chainStatus?.confirmationStatus === "finalized") {
        await db.jupiterSwapOrder.update({
          where: { id: order.id },
          data: { status: "CONFIRMED", lastError: null },
        });
      }
      order = await db.jupiterSwapOrder.findUnique({
        where: { id: order.id },
        select: {
          id: true, requestId: true, walletAddress: true, inputMint: true, outputMint: true,
          inputAmount: true, quotedOutputAmount: true, status: true, txSignature: true,
          executedInputAmount: true, executedOutputAmount: true, feeMint: true,
          feeBps: true, referralAccount: true, referralFeeBps: true, createdAt: true, updatedAt: true,
          lastError: true,
        },
      });
      if (!order) return NextResponse.json({ error: "Swap order record disappeared during reconciliation." }, { status: 503, headers: { "Cache-Control": "no-store" } });
    }

    return NextResponse.json({
      ...order,
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
      dataSource: "server-owned-jupiter-order-ledger",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Swap status is temporarily unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
