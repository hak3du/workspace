import { NextRequest, NextResponse } from "next/server";
import { marketProxyRateLimit } from "@/lib/server/market-proxy-rate-limit";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * Pins the image and standards-compatible token metadata to IPFS through
 * Pinata. The Pinata JWT remains server-side; no client-supplied URI is trusted.
 */
export async function POST(request: NextRequest) {
  try {
    await getSessionUser();
  } catch {
    return jsonError("Sign in before uploading launch metadata.", 401);
  }

  const rate = marketProxyRateLimit(request, "pump-metadata", 8);
  if (!rate.allowed) {
    return jsonError("Metadata uploads are temporarily rate limited.", 429);
  }

  const jwt = process.env.PINATA_JWT;
  if (!jwt) return jsonError("Token metadata hosting is not configured. Set PINATA_JWT on the server.", 503);

  let form: FormData;
  try { form = await request.formData(); }
  catch { return jsonError("Expected multipart form data.", 400); }

  const name = String(form.get("name") ?? "").trim();
  const symbol = String(form.get("symbol") ?? "").trim().toUpperCase();
  const description = String(form.get("description") ?? "").trim();
  const image = form.get("image");

  if (name.length < 2 || name.length > 32) return jsonError("Name must be 2-32 characters.", 400);
  if (!/^[A-Z0-9]{2,10}$/.test(symbol)) return jsonError("Symbol must be 2-10 uppercase letters or digits.", 400);
  if (description.length > 280) return jsonError("Description must be 280 characters or fewer.", 400);
  if (image !== null && !(image instanceof File)) return jsonError("Image must be a file.", 400);
  if (image instanceof File && (image.size <= 0 || image.size > MAX_IMAGE_BYTES || !ALLOWED_IMAGE_TYPES.has(image.type))) {
    return jsonError("Image must be a non-empty PNG, JPEG, WebP or GIF no larger than 5 MB.", 400);
  }

  try {
    let imageUri: string | undefined;
    if (image instanceof File) {
      const upload = new FormData();
      upload.set("file", image, image.name || "token-image");
      upload.set("pinataMetadata", JSON.stringify({ name: `${symbol}-image` }));
      const response = await fetch("https://api.pinata.cloud/pinning/pinFileToIPFS", {
        method: "POST",
        headers: { Authorization: `Bearer ${jwt}` },
        body: upload,
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) return jsonError("Image upload provider rejected the file.", 502);
      const result = await response.json() as { IpfsHash?: string };
      if (!result.IpfsHash) return jsonError("Image provider returned no content identifier.", 502);
      imageUri = `ipfs://${result.IpfsHash}`;
    }

    const metadata = {
      name,
      symbol,
      description,
      ...(imageUri ? { image: `https://gateway.pinata.cloud/ipfs/${imageUri.slice("ipfs://".length)}` } : {}),
      showName: true,
      createdOn: "https://pump.fun",
    };
    const response = await fetch("https://api.pinata.cloud/pinning/pinJSONToIPFS", {
      method: "POST",
      headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      body: JSON.stringify({ pinataContent: metadata, pinataMetadata: { name: `${symbol}-metadata` } }),
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) return jsonError("Metadata upload provider rejected the metadata.", 502);
    const result = await response.json() as { IpfsHash?: string };
    if (!result.IpfsHash) return jsonError("Metadata provider returned no content identifier.", 502);

    return NextResponse.json({
      metadataUri: `https://gateway.pinata.cloud/ipfs/${result.IpfsHash}`,
      imageUri: imageUri ?? null,
      pinned: true,
    }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch {
    return jsonError("Metadata upload failed. Check Pinata configuration and network availability.", 502);
  }
}
