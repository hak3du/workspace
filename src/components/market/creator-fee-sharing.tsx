"use client";

import { useEffect, useMemo, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { useAppKitAccount, useAppKitProvider } from "@reown/appkit/react";
import { OnlinePumpSdk, PUMP_SDK, feeSharingConfigPda } from "@pump-fun/pump-sdk";
import { PublicKey, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { validateFeeShares } from "@/lib/marketplace/fee-sharing";

const NATIVE_MINT = new PublicKey("So11111111111111111111111111111111111111112");
const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");

type ReownSolanaProvider = {
  publicKey?: PublicKey;
  signTransaction(transaction: VersionedTransaction): Promise<VersionedTransaction>;
};
type ShareRow = { address: string; shareBps: string };
type PumpDistributionBuilder = {
  buildDistributeCreatorFeesInstructions?: (mint: PublicKey, options: { payer: PublicKey }) => Promise<{ instructions: TransactionInstruction[]; isGraduated: boolean; sweepCount: number }>;
};

export function CreatorFeeSharing({ mint, creatorWallet }: { mint: string; creatorWallet: string }) {
  const { connection } = useConnection();
  const { address, isConnected } = useAppKitAccount({ namespace: "solana" });
  const { walletProvider } = useAppKitProvider<ReownSolanaProvider>("solana");
  const [rows, setRows] = useState<ShareRow[]>([{ address: creatorWallet, shareBps: "10000" }]);
  const [configured, setConfigured] = useState(false);
  const [graduated, setGraduated] = useState(false);
  const [completeDistributionAvailable, setCompleteDistributionAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const wallet = useMemo(() => {
    try { return address ? new PublicKey(address) : null; } catch { return null; }
  }, [address]);
  const mintKey = useMemo(() => {
    try { return new PublicKey(mint); } catch { return null; }
  }, [mint]);
  const isCreator = Boolean(wallet && wallet.toBase58() === creatorWallet && isConnected && walletProvider);
  const platformWallet = process.env.NEXT_PUBLIC_AHE_PLATFORM_FEE_WALLET || "";

  useEffect(() => {
    let active = true;
    async function inspect() {
      if (!mintKey) return;
      try {
        const sdk = new OnlinePumpSdk(connection);
        const [configInfo, curve] = await Promise.all([
          connection.getAccountInfo(feeSharingConfigPda(mintKey), "confirmed"),
          sdk.fetchBondingCurve(mintKey),
        ]);
        if (active) {
          setConfigured(Boolean(configInfo));
          setGraduated(Boolean(curve.complete));
          setCompleteDistributionAvailable(typeof (sdk as OnlinePumpSdk & PumpDistributionBuilder).buildDistributeCreatorFeesInstructions === "function");
        }
      } catch {
        if (active) setConfigured(false);
      }
    }
    void inspect();
    return () => { active = false; };
  }, [connection, mintKey]);

  if (!isCreator || !mintKey || !wallet) return null;

  function updateRow(index: number, patch: Partial<ShareRow>) {
    setRows((current) => current.map((row, i) => i === index ? { ...row, ...patch } : row));
  }

  async function submit(action: "configure" | "distribute") {
    if (!wallet || !mintKey || !walletProvider || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (walletProvider.publicKey && !walletProvider.publicKey.equals(wallet)) throw new Error("The connected wallet provider does not match the active creator account.");
      const onlineSdk = new OnlinePumpSdk(connection);
      const sdkWithDistribution = onlineSdk as OnlinePumpSdk & PumpDistributionBuilder;
      const latest = await onlineSdk.fetchBondingCurve(mintKey);
      const instructions: TransactionInstruction[] = [];
      if (action === "configure") {
        if (latest.complete) throw new Error("Fee-sharing configuration must be created before the coin graduates.");
        if (!latest.creator.equals(wallet)) throw new Error("Connected wallet is not the current Pump creator authority.");
        if (configured) throw new Error("A fee-sharing configuration already exists. Pump revokes the admin after the final share list is set; it cannot be edited again.");
        const parsed = rows.map((row) => ({ address: row.address.trim(), shareBps: Number(row.shareBps) }));
        const validation = validateFeeShares(parsed);
        if (!validation.valid) throw new Error(validation.errors.join("; "));
        const shares = validation.shares.map((share) => ({ address: new PublicKey(share.address), shareBps: share.shareBps }));
        const createIx = await PUMP_SDK.createFeeSharingConfig({ creator: wallet, mint: mintKey, pool: null });
        const updateIx = await PUMP_SDK.updateFeeSharesV2({
          authority: wallet,
          mint: mintKey,
          currentShareholders: [wallet],
          newShareholders: shares,
          quoteMint: NATIVE_MINT,
          quoteTokenProgram: TOKEN_PROGRAM_ID,
        });
        instructions.push(createIx, updateIx);
      } else {
        const configAddress = feeSharingConfigPda(mintKey);
        const accountInfo = await connection.getAccountInfo(configAddress, "confirmed");
        if (!accountInfo) throw new Error("No Pump fee-sharing configuration exists for this mint.");
        if (sdkWithDistribution.buildDistributeCreatorFeesInstructions) {
          const distribution = await sdkWithDistribution.buildDistributeCreatorFeesInstructions(mintKey, { payer: wallet });
          if (!distribution.instructions.length) throw new Error("Pump reports no fee distribution instructions for this coin.");
          instructions.push(...distribution.instructions);
        } else {
          if (latest.complete) throw new Error("This coin has graduated and the installed Pump SDK does not expose the AMM sweep/distribution builder. Upgrade the Pump SDK before distributing these fees.");
          const sharingConfig = PUMP_SDK.decodeSharingConfig(accountInfo);
          const distributeIx = await PUMP_SDK.distributeCreatorFeesV2({
            mint: mintKey,
            sharingConfig,
            sharingConfigAddress: configAddress,
            quoteMint: NATIVE_MINT,
            payer: wallet,
            shouldInitializeAta: true,
            quoteTokenProgram: TOKEN_PROGRAM_ID,
          });
          instructions.push(distributeIx);
        }
      }

      const latestBlockhash = await connection.getLatestBlockhash("confirmed");
      const message = new TransactionMessage({
        payerKey: wallet,
        recentBlockhash: latestBlockhash.blockhash,
        instructions,
      }).compileToV0Message();
      const transaction = new VersionedTransaction(message);
      const signed = await walletProvider.signTransaction(transaction);
      const signature = await connection.sendRawTransaction(signed.serialize(), {
        maxRetries: 3,
        preflightCommitment: "confirmed",
      });
      const confirmation = await connection.confirmTransaction({
        signature,
        blockhash: latestBlockhash.blockhash,
        lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
      }, "confirmed");
      if (confirmation.value.err) throw new Error("Pump fee transaction failed on-chain. Signature: " + signature);
      if (action === "configure") setConfigured(true);
      setMessage((action === "configure" ? "Fee-sharing configuration confirmed. " : "Creator fee distribution confirmed. ") + "Transaction: " + signature);
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Pump fee operation failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 space-y-2">
      {graduated && !(configured && completeDistributionAvailable) ? (
        <p className="text-[11px] text-amber-200">Graduated coin: the installed Pump SDK does not expose the complete AMM sweep/distribution builder, or this coin has no fee-sharing configuration yet.</p>
      ) : configured ? (
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void submit("distribute")}>
          {busy ? "Submitting…" : graduated ? "Sweep & distribute creator fees" : "Distribute accrued creator fees"}
        </Button>
      ) : (
        <>
          <Button type="button" size="sm" variant="outline" onClick={() => setOpen((value) => !value)}>
            {open ? "Close fee setup" : "Configure creator fee split"}
          </Button>
          {open && (
            <div className="space-y-3 rounded-lg border border-white/10 bg-black/20 p-3">
              <p className="text-xs text-amber-200">Configure before trading where possible. This is a one-time on-chain configuration: Pump revokes the admin after the final split is set, so recipients cannot be edited later. The wallet will show the transaction for approval.</p>
              {rows.map((row, index) => (
                <div key={index} className="grid grid-cols-[minmax(0,1fr)_88px_auto] gap-2">
                  <Input aria-label={`Shareholder ${index + 1} address`} value={row.address} onChange={(event) => updateRow(index, { address: event.target.value })} placeholder="Solana recipient address" />
                  <Input aria-label={`Shareholder ${index + 1} basis points`} value={row.shareBps} onChange={(event) => updateRow(index, { shareBps: event.target.value.replace(/[^0-9]/g, "") })} inputMode="numeric" placeholder="BPS" />
                  <Button type="button" size="sm" variant="ghost" disabled={rows.length <= 1} onClick={() => setRows((current) => current.filter((_, i) => i !== index))}>×</Button>
                </div>
              ))}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={rows.length >= 10} onClick={() => setRows((current) => [...current, { address: "", shareBps: "" }])}>Add recipient</Button>
                  {platformWallet && <Button type="button" size="sm" variant="outline" disabled={rows.length >= 10 || rows.some((row) => row.address === platformWallet)} onClick={() => setRows((current) => {
                    const next = [...current];
                    const creatorIndex = next.findIndex((row) => row.address === creatorWallet);
                    if (creatorIndex >= 0) next[creatorIndex] = { ...next[creatorIndex], shareBps: "9500" };
                    return [...next, { address: platformWallet, shareBps: "500" }];
                  })}>Add platform share · 5%</Button>}
                </div>
                <span className="text-xs text-muted-foreground">Total: {rows.reduce((sum, row) => sum + (Number(row.shareBps) || 0), 0)} / 10,000 BPS</span>
              </div>
              <Button type="button" className="w-full" disabled={busy} onClick={() => void submit("configure")}>{busy ? "Waiting for wallet…" : "Review & configure on-chain split"}</Button>
            </div>
          )}
        </>
      )}
      {message && <p role="status" className="break-all text-[11px] text-emerald-300">{message}</p>}
      {error && <p role="alert" className="break-words text-[11px] text-red-300">{error}</p>}
    </div>
  );
}
