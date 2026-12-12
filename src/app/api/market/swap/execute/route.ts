import { NextRequest, NextResponse } from "next/server";
import { marketProxyRateLimit } from "@/lib/server/market-proxy-rate-limit";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { isJupiterSwapReady } from "@/lib/marketplace/config";
import { db } from "@/lib/db";
import { VersionedTransaction } from "@solana/web3.js";
import { createHash } from "node:crypto";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function encodeBase58(bytes: Uint8Array): string {
  let value = 0n;
  for (const byte of bytes) value = value * 256n + BigInt(byte);
  let encoded = "";
  while (value > 0n) {
    const remainder = Number(value % 58n);
    encoded = BASE58_ALPHABET[remainder] + encoded;
    value /= 58n;
  }
  for (let index = 0; index < bytes.length && bytes[index] === 0; index++) encoded = "1" + encoded;
  return encoded || "1";
}

async function updateOrderLifecycle(
  id: string,
  data: {
    status: string;
    txSignature?: string | null;
    executedInputAmount?: string | null;
    executedOutputAmount?: string | null;
    lastError?: string | null;
  },
) {
  try {
    await db.jupiterSwapOrder.update({ where: { id }, data });
    return true;
  } catch (cause) {
    console.error("Jupiter order lifecycle persistence failed", { id, cause });
    return false;
  }
}

export async function POST(request: NextRequest) {
  if (!isJupiterSwapReady()) {
    return NextResponse.json({ error: "Live trading is disabled for this deployment." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Sign in before submitting a swap transaction." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const rate = marketProxyRateLimit(request, "jupiter-execute", 10);
  if (!rate.allowed) {
    return NextResponse.json({ error: "Too many swap executions requested. Check prior signatures before retrying." }, {
      status: 429,
      headers: { "Retry-After": String(rate.retryAfterSeconds), "Cache-Control": "no-store" },
    });
  }
  let body: { signedTransaction?: unknown; requestId?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request." }, { status: 400 });
  }

  const signedTransaction = body.signedTransaction;
  const requestId = body.requestId;
  if (typeof signedTransaction !== "string" || signedTransaction.length < 80 ||
      signedTransaction.length > 200_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(signedTransaction)) {
    return NextResponse.json({ error: "A valid signed transaction in base64 is required." }, { status: 400 });
  }
  if (typeof requestId !== "string" || requestId.length < 8 || requestId.length > 256 || !/^[\x20-\x7E]+$/.test(requestId)) {
    return NextResponse.json({ error: "A valid Jupiter request ID is required." }, { status: 400 });
  }

  // Bind execution to a wallet cryptographically verified for this account.
  // Authentication alone must not turn this endpoint into a generic transaction relay.
  let transaction: VersionedTransaction;
  try {
    const bytes = Buffer.from(signedTransaction, "base64");
    if (bytes.toString("base64") !== signedTransaction) throw new Error("Invalid base64 encoding");
    transaction = VersionedTransaction.deserialize(bytes);
    const requiredSignatures = transaction.message.header.numRequiredSignatures;
    if (requiredSignatures < 1 || transaction.signatures.length !== requiredSignatures ||
        transaction.signatures.every((signature) => signature.every((byte) => byte === 0))) {
      throw new Error("Transaction has no valid wallet signature");
    }
  } catch {
    return NextResponse.json({ error: "The supplied transaction is malformed or not fully signed." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const message = transaction.message;
  const accountKeys = "staticAccountKeys" in message ? message.staticAccountKeys : message.accountKeys;
  const signerAddresses = accountKeys
    .slice(0, message.header.numRequiredSignatures)
    .map((key) => key.toBase58());
  // JupiterZ/RFQ transactions may include a market-maker signature that is
  // added during /execute. Require the verified user wallet itself to have
  // signed, while allowing other protocol-managed signer slots to remain zero.
  // The taker is the fee payer (first required signer) in the Jupiter order.
  // JupiterZ may leave a later market-maker signature slot for /execute.
  const signedUserAddress = transaction.signatures[0]?.some((byte) => byte !== 0)
    ? signerAddresses[0]
    : "";
  const ownedSigner = signedUserAddress ? await db.wallet.findFirst({
    where: { userId: session.user.id, verified: true, address: signedUserAddress, provider: { in: ["Phantom", "Solflare", "Reown"] } },
    select: { address: true },
  }).catch(() => null) : null;
  if (!ownedSigner || ownedSigner.address !== signedUserAddress) {
    return NextResponse.json({ error: "The transaction's taker signer must be verified on your account." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  let order: Awaited<ReturnType<typeof db.jupiterSwapOrder.findUnique>> = null;
  try { order = await db.jupiterSwapOrder.findUnique({ where: { requestId } }); }
  catch { return NextResponse.json({ error: "The swap order ledger is unavailable. No execution was submitted." }, { status: 503, headers: { "Cache-Control": "no-store" } }); }
  if (!order) {
    return NextResponse.json({ error: "This Jupiter request ID was not issued by this application. Request a fresh order." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  if (order.userId !== session.user.id || order.walletAddress !== signedUserAddress) {
    return NextResponse.json({ error: "This Jupiter order belongs to a different account or wallet." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const signedMessageHash = createHash("sha256").update(transaction.message.serialize()).digest("hex");
  if (signedMessageHash !== order.messageHash) {
    return NextResponse.json({ error: "The signed transaction does not match the exact Jupiter order issued to this wallet. No execution was submitted." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  if (order.status !== "ORDERED") {
    return NextResponse.json({ error: "This order has already been submitted, failed, expired, or has an unknown outcome. Do not replay it; request a fresh order after checking wallet activity.", orderStatus: order.status, signature: order.txSignature }, { status: 409, headers: { "Cache-Control": "no-store" } });
  }
  if (Date.now() - order.createdAt.getTime() > 90_000) {
    await updateOrderLifecycle(order.id, { status: "EXPIRED", lastError: "Order expired before execution." });
    return NextResponse.json({ error: "This order expired before execution. Request a fresh quote." }, { status: 409, headers: { "Cache-Control": "no-store" } });
  }
  const submittedSignature = encodeBase58(transaction.signatures[0]);
  let claimedCount = 0;
  try {
    const claimed = await db.jupiterSwapOrder.updateMany({
      where: { id: order.id, status: "ORDERED" },
      data: { status: "SUBMITTING", txSignature: submittedSignature },
    });
    claimedCount = claimed.count;
  } catch {
    return NextResponse.json({ error: "The order ledger could not claim this request. No execution was submitted." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  if (claimedCount !== 1) {
    return NextResponse.json({ error: "This order is already being submitted or has already been consumed. Check its status before taking further action." }, { status: 409, headers: { "Cache-Control": "no-store" } });
  }

  const apiKey = process.env.JUPITER_API_KEY;
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  if (apiKey) headers["x-api-key"] = apiKey;

  try {
    const upstream = await fetch("https://api.jup.ag/swap/v2/execute", {
      method: "POST",
      headers,
      body: JSON.stringify({ signedTransaction, requestId }),
      cache: "no-store",
      signal: AbortSignal.timeout(35_000),
    });
    const payload = await upstream.json().catch(() => ({})) as Record<string, unknown>;
    if (!upstream.ok) {
      const message = typeof payload.error === "string" ? payload.error :
        typeof payload.message === "string" ? payload.message : "Jupiter could not execute this signed transaction.";
      const outcomeUnknown = upstream.status >= 500;
      const orderStatus = outcomeUnknown ? "UNKNOWN" : "FAILED";
      await updateOrderLifecycle(order.id, { status: orderStatus, lastError: message.slice(0, 500) });
      return NextResponse.json({
        error: message,
        source: "Jupiter",
        details: payload,
        signature: submittedSignature,
        orderStatus,
        executionUnknown: outcomeUnknown,
      }, { status: upstream.status === 429 ? 429 : 502, headers: { "Cache-Control": "no-store" } });
    }

    const signature = typeof payload.signature === "string" ? payload.signature : null;
    const signatureMatches = signature === submittedSignature;
    const resultStatus = payload.status === "Success" && signatureMatches
      ? "CONFIRMED"
      : payload.status === "Failed" ? "FAILED" : "UNKNOWN";
    const persisted = await updateOrderLifecycle(order.id, {
      status: resultStatus,
      txSignature: submittedSignature,
      executedInputAmount: typeof payload.totalInputAmount === "string" ? payload.totalInputAmount : null,
      executedOutputAmount: typeof payload.totalOutputAmount === "string" ? payload.totalOutputAmount : null,
      lastError: typeof payload.error === "string" ? payload.error.slice(0, 500) :
        payload.status === "Success" && !signatureMatches ? "Jupiter returned a signature that does not match the wallet-signed transaction." : null,
    });
    return NextResponse.json({
      ...payload,
      source: "Jupiter",
      orderStatus: resultStatus,
      orderLedgerPersisted: persisted,
      receivedAt: new Date().toISOString(),
    }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch (error) {
    const message = error instanceof Error && error.name === "TimeoutError"
      ? "Jupiter execution timed out. Check the transaction signature before retrying to avoid submitting twice."
      : "Could not reach Jupiter execution service. Check transaction status before retrying.";
    await updateOrderLifecycle(order.id, { status: "UNKNOWN", lastError: message });
    return NextResponse.json({
      error: message,
      source: "Jupiter",
      signature: submittedSignature,
      executionUnknown: true,
      orderStatus: "UNKNOWN",
    }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
