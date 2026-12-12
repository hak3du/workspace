import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Sign in to check swap status." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const requestId = request.nextUrl.searchParams.get("requestId") || "";
  if (requestId.length < 8 || requestId.length > 256 || !/^[\x20-\x7E]+$/.test(requestId)) {
    return NextResponse.json({ error: "A valid Jupiter request ID is required." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  try {
    const order = await db.jupiterSwapOrder.findFirst({
      where: { requestId, userId: session.user.id },
      select: {
        requestId: true, walletAddress: true, inputMint: true, outputMint: true,
        inputAmount: true, quotedOutputAmount: true, status: true, txSignature: true,
        executedInputAmount: true, executedOutputAmount: true, feeMint: true,
        feeBps: true, referralAccount: true, referralFeeBps: true, createdAt: true, updatedAt: true,
        lastError: true,
      },
    });
    if (!order) return NextResponse.json({ error: "Swap order not found for this account." }, { status: 404, headers: { "Cache-Control": "no-store" } });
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
