"use client";

import { useState, type FormEvent } from "react";
import { useAppKit, useAppKitAccount, useAppKitProvider } from "@reown/appkit/react";
import { Connection, Keypair, PublicKey, TransactionMessage, VersionedTransaction, clusterApiUrl, type Cluster } from "@solana/web3.js";
import { PUMP_SDK, OnlinePumpSdk } from "@pump-fun/pump-sdk";
import { Check, ImagePlus, Loader2, Rocket, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type ReownSolanaProvider = {
  publicKey?: PublicKey;
  signTransaction(transaction: VersionedTransaction): Promise<VersionedTransaction>;
};

type LaunchReceipt = { mint: string; signature: string; cluster: Cluster; explorerUrl: string };
type RegistrationPayload = { mint: string; signature: string; creatorWallet: string; metadataUri: string };

const MAX_DESCRIPTION = 280;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export function CreateTokenDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { open: openWalletModal } = useAppKit();
  const { address, isConnected } = useAppKitAccount();
  const { walletProvider } = useAppKitProvider<ReownSolanaProvider>("solana");
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [description, setDescription] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<LaunchReceipt | null>(null);
  const [registrationWarning, setRegistrationWarning] = useState<string | null>(null);
  const [registrationPayload, setRegistrationPayload] = useState<RegistrationPayload | null>(null);

  const validName = name.trim().length >= 2 && name.trim().length <= 32;
  const validSymbol = /^[A-Z0-9]{2,10}$/.test(symbol);
  const cluster: Cluster = process.env.NEXT_PUBLIC_SOLANA_CLUSTER === "mainnet-beta"
    ? "mainnet-beta"
    : process.env.NEXT_PUBLIC_SOLANA_CLUSTER === "testnet" ? "testnet" : "devnet";

  async function launch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isConnected || !address || !walletProvider) {
      setError("Connect a Solana wallet before launching.");
      return;
    }
    if (!validName || !validSymbol || description.trim().length > MAX_DESCRIPTION) {
      setError("Check the token name, symbol and description.");
      return;
    }
    if (image && (image.size <= 0 || image.size > MAX_IMAGE_BYTES ||
      !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(image.type))) {
      setError("Choose a PNG, JPEG, WebP or GIF image no larger than 5 MB.");
      return;
    }

    setBusy(true);
    setError(null);
    setReceipt(null);
    setRegistrationWarning(null);
    setRegistrationPayload(null);
    try {
      // Pin image + metadata before requesting a wallet signature. The server
      // keeps the Pinata credential; only public IPFS URIs return to the client.
      const metadataForm = new FormData();
      metadataForm.set("name", name.trim());
      metadataForm.set("symbol", symbol.trim().toUpperCase());
      metadataForm.set("description", description.trim());
      if (image) metadataForm.set("image", image);
      const metadataResponse = await fetch("/api/market/token/metadata", {
        method: "POST",
        body: metadataForm,
        cache: "no-store",
      });
      const metadata = await metadataResponse.json() as { metadataUri?: string; error?: string };
      if (!metadataResponse.ok || !metadata.metadataUri) {
        throw new Error(metadata.error || "Could not pin token metadata.");
      }

      const creator = new PublicKey(address);
      const providerAddress = walletProvider.publicKey?.toBase58();
      if (providerAddress && providerAddress !== creator.toBase58()) {
        throw new Error("Connected wallet provider and active account do not match. Reconnect the intended wallet.");
      }
      const mint = Keypair.generate();
      const connection = new Connection(
        process.env.NEXT_PUBLIC_SOLANA_RPC_URL || clusterApiUrl(cluster),
        "confirmed",
      );
      const createInstruction = await PUMP_SDK.createV2Instruction({
        mint: mint.publicKey,
        name: name.trim(),
        symbol: symbol.trim().toUpperCase(),
        uri: metadata.metadataUri,
        creator,
        user: creator,
        mayhemMode: false,
        holderReward: false,
      });

      const latest = await connection.getLatestBlockhash("confirmed");
      const message = new TransactionMessage({
        payerKey: creator,
        recentBlockhash: latest.blockhash,
        instructions: [createInstruction],
      }).compileToV0Message();
      const transaction = new VersionedTransaction(message);

      // The ephemeral mint keypair signs locally and is never sent to the server.
      // The connected wallet must separately approve the complete transaction.
      transaction.sign([mint]);
      const signed = await walletProvider.signTransaction(transaction);
      const signature = await connection.sendRawTransaction(signed.serialize(), {
        skipPreflight: false,
        maxRetries: 3,
      });
      const confirmation = await connection.confirmTransaction({
        signature,
        blockhash: latest.blockhash,
        lastValidBlockHeight: latest.lastValidBlockHeight,
      }, "confirmed");
      if (confirmation.value.err) {
        throw new Error("Solana confirmed the transaction as failed. Signature: " + signature);
      }

      // Verify the created Pump curve from chain state before showing success.
      const pump = new OnlinePumpSdk(connection);
      const curve = await pump.fetchBondingCurve(mint.publicKey);
      if (!curve || !curve.creator.equals(creator)) {
        throw new Error("Transaction confirmed, but the resulting Pump bonding curve could not be verified. Signature: " + signature);
      }

      // Register only after chain confirmation and local curve verification.
      // The API independently re-checks the Pump curve and pinned metadata.
      const registrationPayload = {
        mint: mint.publicKey.toBase58(),
        signature,
        creatorWallet: creator.toBase58(),
        metadataUri: metadata.metadataUri,
      };
      setRegistrationPayload(registrationPayload);
      const registrationResponse = await fetch("/api/market/onchain-launches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(registrationPayload),
        cache: "no-store",
      });
      const registration = await registrationResponse.json() as { error?: string };
      if (!registrationResponse.ok) {
        setRegistrationWarning(registration.error || "The on-chain launch is confirmed, but registry sync failed. Retry below.");
      } else {
        setRegistrationPayload(null);
        window.dispatchEvent(new Event("quantum:onchain-launch-registered"));
      }

      const explorerCluster = cluster === "mainnet-beta" ? "" : `?cluster=${cluster}`;
      setReceipt({
        mint: mint.publicKey.toBase58(),
        signature,
        cluster,
        explorerUrl: `https://explorer.solana.com/tx/${signature}${explorerCluster}`,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Token launch failed.");
    } finally {
      setBusy(false);
    }
  }

  async function retryRegistration() {
    if (!registrationPayload || busy) return;
    setBusy(true);
    setRegistrationWarning(null);
    try {
      const response = await fetch("/api/market/onchain-launches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(registrationPayload),
        cache: "no-store",
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Registry sync failed. Try again.");
      setRegistrationPayload(null);
      window.dispatchEvent(new Event("quantum:onchain-launch-registered"));
    } catch (cause) {
      setRegistrationWarning(cause instanceof Error ? cause.message : "Registry sync failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function close(next: boolean) {
    if (!busy) {
      onOpenChange(next);
      if (!next && !registrationPayload) {
        setReceipt(null);
        setError(null);
        setRegistrationWarning(null);
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="glass-strong max-h-[92vh] gap-5 overflow-y-auto rounded-2xl sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            <Rocket className="size-5 text-violet-400" />
            Launch on Pump.fun
          </DialogTitle>
          <DialogDescription>
            Creates a real Token-2022 coin on the selected Solana cluster using Pump.fun create_v2. Metadata is pinned to IPFS; your connected wallet approves the transaction and pays network fees.
          </DialogDescription>
        </DialogHeader>

        {receipt ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-4">
              <div className="flex items-center gap-2 font-semibold text-emerald-300">
                <Check className="size-5" /> Pump launch confirmed
              </div>
              <p className="mt-2 break-all text-xs text-muted-foreground">Mint: {receipt.mint}</p>
              <p className="mt-2 text-xs text-muted-foreground">Network: {receipt.cluster}</p>
            </div>
            <a href={receipt.explorerUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-sm text-violet-300 underline">
              View confirmed transaction <ExternalLink className="size-4" />
            </a>
            <p className="text-xs text-muted-foreground">{registrationWarning ? "The on-chain mint and Pump bonding curve were verified, but registry sync needs a retry." : "The on-chain mint and Pump bonding curve were verified and registered separately; simulated market metrics are not attached."}</p>
            {registrationWarning && <div role="status" className="space-y-2 rounded-lg border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-100"><p>{registrationWarning}</p>{registrationPayload && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void retryRegistration()}>{busy ? "Retrying…" : "Retry registry sync"}</Button>}</div>}
            <DialogFooter>
              <Button className="h-11" onClick={() => close(false)}>Close</Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={launch} className="space-y-4">
            <div className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs">
              <span className="text-muted-foreground">Network: </span>
              <strong>{cluster}</strong>
              <span className="ml-2 text-muted-foreground">· Wallet: </span>
              <strong>{isConnected && address ? `${address.slice(0, 5)}…${address.slice(-5)}` : "Not connected"}</strong>
              {!isConnected && <Button type="button" size="sm" variant="outline" className="ml-3 h-7" onClick={() => void openWalletModal()}>Connect wallet</Button>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="pump-token-name">Name</Label>
              <Input id="pump-token-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Quantum Cat" maxLength={32} required minLength={2} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pump-token-symbol">Symbol</Label>
              <Input id="pump-token-symbol" value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} placeholder="QCAT" maxLength={10} required className="font-mono tracking-widest uppercase" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pump-token-description">Description</Label>
              <Textarea id="pump-token-description" value={description} onChange={(e) => setDescription(e.target.value.slice(0, MAX_DESCRIPTION))} placeholder="What does your token do?" rows={3} className="resize-none" />
              <p className="text-right text-xs text-muted-foreground">{description.length}/{MAX_DESCRIPTION}</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="pump-token-image">Token image (optional, max 5 MB)</Label>
              <Input id="pump-token-image" type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => setImage(e.target.files?.[0] ?? null)} />
              {image && <p className="text-xs text-muted-foreground"><ImagePlus className="mr-1 inline size-3" />{image.name}</p>}
            </div>
            {error && <p role="alert" className="rounded-lg border border-red-400/30 bg-red-500/10 p-3 text-xs text-red-200">{error}</p>}
            <div className="rounded-xl border border-amber-400/20 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-100">
              This is a real on-chain transaction. Check the selected network, wallet address and wallet fee estimate before approving. The mint keypair is generated locally and is never uploaded.
            </div>
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => close(false)} disabled={busy}>Cancel</Button>
              <Button type="submit" disabled={busy || !isConnected || !validName || !validSymbol} className="h-11 min-w-40">
                {busy ? <><Loader2 className="size-4 animate-spin" /> Launching…</> : <><Rocket className="size-4" /> Create on Pump.fun</>}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
