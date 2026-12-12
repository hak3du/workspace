import { NextRequest, NextResponse } from "next/server";
import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import { createHash } from "node:crypto";
import { marketProxyRateLimit } from "@/lib/server/market-proxy-rate-limit";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { db } from "@/lib/db";
import { isJupiterSwapReady } from "@/lib/marketplace/config";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const VALID_AMOUNT = /^[1-9][0-9]{0,39}$/;

export async function GET(request: NextRequest) {
  if (!isJupiterSwapReady()) {
    return NextResponse.json({ error: "Live trading is disabled for this deployment." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Sign in before requesting a swap order." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const rate = marketProxyRateLimit(request, "jupiter-order", 30);
  if (!rate.allowed) {
    return NextResponse.json({ error: "Too many swap quotes requested. Wait briefly and retry." }, {
      status: 429,
      headers: { "Retry-After": String(rate.retryAfterSeconds), "Cache-Control": "no-store" },
    });
  }
  const inputMint = request.nextUrl.searchParams.get("inputMint") || "";
  const outputMint = request.nextUrl.searchParams.get("outputMint") || "";
  const amount = request.nextUrl.searchParams.get("amount") || "";
  const taker = request.nextUrl.searchParams.get("taker") || "";
  const slippageBps = Number(request.nextUrl.searchParams.get("slippageBps") || "100");

  try {
    if (new PublicKey(inputMint).toBase58() !== inputMint ||
        new PublicKey(outputMint).toBase58() !== outputMint ||
        new PublicKey(taker).toBase58() !== taker) throw new Error("Non-canonical public key");
  } catch {
    return NextResponse.json({ error: "Invalid input mint, output mint, or wallet address." }, { status: 400 });
  }
  const ownedWallet = await db.wallet.findFirst({
    where: { address: taker, userId: session.user.id, verified: true, provider: { in: ["Phantom", "Solflare", "Reown"] } },
    select: { id: true },
  }).catch(() => null);
  if (!ownedWallet) {
    return NextResponse.json({ error: "The taker wallet must be linked to your account and verified before requesting a swap." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  if (inputMint === outputMint) {
    return NextResponse.json({ error: "Input and output token must be different." }, { status: 400 });
  }
  if (!VALID_AMOUNT.test(amount)) {
    return NextResponse.json({ error: "Amount must be a positive integer in raw token units." }, { status: 400 });
  }
  if (!Number.isInteger(slippageBps) || slippageBps < 10 || slippageBps > 300) {
    return NextResponse.json({ error: "Slippage must be between 0.10% and 3.00%." }, { status: 400 });
  }

  const apiKey = process.env.JUPITER_API_KEY;
  const headers: Record<string, string> = { accept: "application/json" };
  if (apiKey) headers["x-api-key"] = apiKey;

  const url = new URL("https://api.jup.ag/swap/v2/order");
  url.searchParams.set("inputMint", inputMint);
  url.searchParams.set("outputMint", outputMint);
  url.searchParams.set("amount", amount);
  url.searchParams.set("taker", taker);
  url.searchParams.set("slippageBps", String(slippageBps));

  // Optional Jupiter referral monetization. The account and fee-token ATAs must
  // be initialized through Jupiter before enabling these environment values.
  const referralAccount = process.env.JUPITER_REFERRAL_ACCOUNT;
  const referralFee = Number(process.env.JUPITER_REFERRAL_FEE_BPS || "0");
  if (referralAccount || referralFee) {
    try { new PublicKey(referralAccount || ""); }
    catch { return NextResponse.json({ error: "Jupiter referral account configuration is invalid." }, { status: 503 }); }
    if (!Number.isInteger(referralFee) || referralFee < 50 || referralFee > 255) {
      return NextResponse.json({ error: "JUPITER_REFERRAL_FEE_BPS must be an integer from 50 to 255." }, { status: 503 });
    }
    url.searchParams.set("referralAccount", referralAccount!);
    url.searchParams.set("referralFee", String(referralFee));
  }

  try {
    const upstream = await fetch(url.toString(), {
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
    const payload = await upstream.json().catch(() => ({})) as Record<string, unknown>;
    if (!upstream.ok) {
      const message = typeof payload.error === "string" ? payload.error :
        typeof payload.message === "string" ? payload.message : "Jupiter could not find a viable swap route.";
      return NextResponse.json({ error: message, source: "Jupiter" }, { status: upstream.status === 429 ? 429 : 502, headers: { "Cache-Control": "no-store" } });
    }
    if (typeof payload.transaction !== "string" || payload.transaction.length < 80 || payload.transaction.length > 200_000 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(payload.transaction) ||
        typeof payload.requestId !== "string" || payload.requestId.length < 8 || payload.requestId.length > 256 ||
        !/^[\x20-\x7E]+$/.test(payload.requestId) ||
        typeof payload.inAmount !== "string" || !/^[1-9][0-9]{0,39}$/.test(payload.inAmount) ||
        typeof payload.outAmount !== "string" || !/^[1-9][0-9]{0,39}$/.test(payload.outAmount)) {
      return NextResponse.json({ error: "Jupiter returned an incomplete or invalid order. No transaction was created.", source: "Jupiter" }, { status: 502 });
    }
    let messageHash: string;
    try {
      const transactionBytes = Buffer.from(payload.transaction, "base64");
      if (transactionBytes.toString("base64") !== payload.transaction) throw new Error("Non-canonical base64");
      const orderTransaction = VersionedTransaction.deserialize(transactionBytes);
      const orderMessage = orderTransaction.message;
      const orderKeys = "staticAccountKeys" in orderMessage ? orderMessage.staticAccountKeys : orderMessage.accountKeys;
      if (orderMessage.header.numRequiredSignatures < 1 || !orderKeys[0]?.equals(new PublicKey(taker))) {
        throw new Error("Order taker is not the transaction fee payer");
      }
      messageHash = createHash("sha256").update(orderMessage.serialize()).digest("hex");
    } catch {
      return NextResponse.json({ error: "Jupiter returned a malformed transaction or an order for a different taker. Nothing was returned for signing.", source: "Jupiter" }, { status: 502, headers: { "Cache-Control": "no-store" } });
    }

    const reportedFeeBps = Number(payload.feeBps);
    let validFeeMint = false;
    if (typeof payload.feeMint === "string") {
      try { validFeeMint = new PublicKey(payload.feeMint).toBase58() === payload.feeMint; } catch { validFeeMint = false; }
    }
    if (referralAccount && (
      payload.referralAccount !== referralAccount ||
      !Number.isInteger(reportedFeeBps) ||
      reportedFeeBps < referralFee ||
      !validFeeMint
    )) {
      return NextResponse.json({ error: "Jupiter did not confirm the configured referral account, fee rate and fee mint for this order. No transaction was returned for signing.", source: "Jupiter" }, { status: 502, headers: { "Cache-Control": "no-store" } });
    }
    try {
      await db.jupiterSwapOrder.create({
        data: {
          requestId: payload.requestId,
          messageHash,
          userId: session.user.id,
          walletAddress: taker,
          inputMint,
          outputMint,
          inputAmount: amount,
          quotedOutputAmount: payload.outAmount,
          feeMint: typeof payload.feeMint === "string" ? payload.feeMint : null,
          feeBps: Number.isInteger(Number(payload.feeBps)) ? Number(payload.feeBps) : null,
          referralAccount: referralAccount || null,
          referralFeeBps: referralAccount ? referralFee : null,
          status: "ORDERED",
        },
      });
    } catch (cause) {
      console.error("Could not persist Jupiter order before signing", cause);
      return NextResponse.json({ error: "The order could not be safely registered to this account. No transaction was returned for signing.", source: "Jupiter" }, { status: 503, headers: { "Cache-Control": "no-store" } });
    }

    return NextResponse.json({
      ...payload,
      source: "Jupiter",
      feeDisclosure: referralAccount ? { kind: "integrator-referral", referralFeeBps: referralFee, referralAccount, feeMint: payload.feeMint ?? null, feeBps: payload.feeBps ?? null } : null,
      createdAt: new Date().toISOString(),
    }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch (error) {
    const message = error instanceof Error && error.name === "TimeoutError"
      ? "Jupiter order request timed out. Retry before signing."
      : "Could not connect to Jupiter swap routing.";
    return NextResponse.json({ error: message, source: "Jupiter" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
