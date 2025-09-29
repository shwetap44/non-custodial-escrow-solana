import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import {
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  getAccount,
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddress,
} from "@solana/spl-token";
import { PublicKey, Keypair } from "@solana/web3.js";
import { expect } from "chai";
import { NonCustodialEscrow } from "../target/types/non_custodial_escrow";
import idl from "../target/idl/non_custodial_escrow.json";

describe("non-custodial-escrow", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  // Use the actual deployed program ID
  const programId = new PublicKey((idl as any).address);

  // ✅ constructor: IDL + provider
  const program = new Program<NonCustodialEscrow>(idl as any, provider);
  let sellerKeypair = Keypair.generate();
  let buyerKeypair = Keypair.generate();

  let x_mint: PublicKey;
  let y_mint: PublicKey;
  let escrow: PublicKey;
  let escrowBump: number;

  let seller_x_token: PublicKey;
  let seller_y_token: PublicKey;
  let buyer_x_token: PublicKey;
  let buyer_y_token: PublicKey;
  let escrow_x_token: PublicKey;

  const X_AMOUNT = 500_000_000; // 500 X
  const Y_AMOUNT = 200_000_000; // 200 Y

  before(async () => {
    console.log("🔧 Setting up test accounts...");

    // Airdrop SOL to seller & buyer
    for (let kp of [sellerKeypair, buyerKeypair]) {
      const sig = await provider.connection.requestAirdrop(
        kp.publicKey,
        2 * anchor.web3.LAMPORTS_PER_SOL
      );
      await provider.connection.confirmTransaction(sig, "confirmed");
    }

    // Create mints (seller is mint authority)
    x_mint = await createMint(
      provider.connection,
      sellerKeypair,
      sellerKeypair.publicKey,
      null,
      6
    );
    y_mint = await createMint(
      provider.connection,
      sellerKeypair,
      sellerKeypair.publicKey,
      null,
      6
    );

    // Derive escrow PDA
    [escrow, escrowBump] = PublicKey.findProgramAddressSync(
      [
        Buffer.from("escrow"),
        sellerKeypair.publicKey.toBuffer(),
        y_mint.toBuffer(),
      ],
      programId
    );

    // Token accounts
    seller_x_token = (
      await getOrCreateAssociatedTokenAccount(
        provider.connection,
        sellerKeypair,
        x_mint,
        sellerKeypair.publicKey
      )
    ).address;

    seller_y_token = (
      await getOrCreateAssociatedTokenAccount(
        provider.connection,
        sellerKeypair,
        y_mint,
        sellerKeypair.publicKey
      )
    ).address;

    buyer_x_token = (
      await getOrCreateAssociatedTokenAccount(
        provider.connection,
        buyerKeypair,
        x_mint,
        buyerKeypair.publicKey
      )
    ).address;

    buyer_y_token = (
      await getOrCreateAssociatedTokenAccount(
        provider.connection,
        buyerKeypair,
        y_mint,
        buyerKeypair.publicKey
      )
    ).address;

    // Pre-mint tokens
    await mintTo(
      provider.connection,
      sellerKeypair,
      x_mint,
      seller_x_token,
      sellerKeypair,
      1_000_000_000
    );
    await mintTo(
      provider.connection,
      sellerKeypair,
      y_mint,
      seller_y_token,
      sellerKeypair,
      1_000_000_000
    );
    await mintTo(
      provider.connection,
      sellerKeypair,
      x_mint,
      buyer_x_token,
      sellerKeypair,
      1_000_000_000
    );
    await mintTo(
      provider.connection,
      sellerKeypair,
      y_mint,
      buyer_y_token,
      sellerKeypair,
      1_000_000_000
    );

    // Escrow ATA address (created by program)
    escrow_x_token = await await getAssociatedTokenAddress(
      x_mint,
      escrow,
      true
    );

    console.log("✅ Setup complete");
    console.log("Seller:", sellerKeypair.publicKey.toBase58());
    console.log("Buyer:", buyerKeypair.publicKey.toBase58());
    console.log("Escrow PDA:", escrow.toBase58(), "bump:", escrowBump);
  });

  it("Initialize escrow", async () => {
    const x_amountBN = new anchor.BN(X_AMOUNT);
    const y_amountBN = new anchor.BN(Y_AMOUNT);

    // Seller X balance before
    const sellerXBefore = (
      await getAccount(provider.connection, seller_x_token)
    ).amount;

    // Escrow ATA may not exist yet; treat missing account as 0 balance
    let escrowXBefore = BigInt(0);
    try {
      escrowXBefore = (await getAccount(provider.connection, escrow_x_token))
        .amount;
    } catch (err: any) {
      // expected if ATA doesn't exist yet
      escrowXBefore = BigInt(0);
    }

    // Call initialize
    const tx = await program.methods
      .initialize(x_amountBN, y_amountBN)
      .accounts({
        seller: sellerKeypair.publicKey,
        sellerXToken: seller_x_token,
        xMint: x_mint,
        yMint: y_mint,
        escrow: escrow,
        escrowXToken: escrow_x_token,
        systemProgram: anchor.web3.SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .signers([sellerKeypair])
      .rpc();

    // Balances after
    const sellerXAfter = (await getAccount(provider.connection, seller_x_token))
      .amount;
    const escrowXAfter = (await getAccount(provider.connection, escrow_x_token))
      .amount;

    // Assertions:
    // seller's X reduced by X_AMOUNT
    expect(sellerXAfter).to.equal(sellerXBefore - BigInt(X_AMOUNT));
    // escrow's X increased by X_AMOUNT (escrowBefore + X_AMOUNT)
    expect(escrowXAfter).to.equal(escrowXBefore + BigInt(X_AMOUNT));

    console.log("initialize tx:", tx);
  });

  it("Accept escrow", async () => {
    const x_amountBN = new anchor.BN(X_AMOUNT); // must match initialize
    const y_amountBN = new anchor.BN(Y_AMOUNT);

    // Fetch balances before
    const sellerXBefore = (
      await getAccount(provider.connection, seller_x_token)
    ).amount;
    const escrowXBefore = (
      await getAccount(provider.connection, escrow_x_token)
    ).amount;
    const buyerXBefore = (await getAccount(provider.connection, buyer_x_token))
      .amount;
    const sellerYBefore = (
      await getAccount(provider.connection, seller_y_token)
    ).amount;
    const buyerYBefore = (await getAccount(provider.connection, buyer_y_token))
      .amount;

    // Call accept
    const tx = await program.methods
      .accept()
      .accounts({
        buyer: buyerKeypair.publicKey,
        seller: sellerKeypair.publicKey,
        escrow: escrow,
        escrowXToken: escrow_x_token,
        sellerYToken: seller_y_token,
        buyerXToken: buyer_x_token,
        buyerYToken: buyer_y_token,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([buyerKeypair])
      .rpc();

    // Fetch balances after
    const sellerXAfter  = (await getAccount(provider.connection, seller_x_token)).amount;
    let escrowXAfter: bigint;
    try {
      escrowXAfter = (await getAccount(provider.connection, escrow_x_token)).amount;
    } catch {
      escrowXAfter = 0n; // ATA was closed by accept -> expected
    }
    const buyerXAfter   = (await getAccount(provider.connection, buyer_x_token)).amount;
    const sellerYAfter  = (await getAccount(provider.connection, seller_y_token)).amount;
    const buyerYAfter   = (await getAccount(provider.connection, buyer_y_token)).amount;    

    console.log(
      "Seller X Before/After:",
      sellerXBefore.toString(),
      sellerXAfter.toString()
    );
    console.log(
      "Escrow X Before/After:",
      escrowXBefore.toString(),
      escrowXAfter.toString()
    );
    console.log(
      "Buyer X Before/After:",
      buyerXBefore.toString(),
      buyerXAfter.toString()
    );
    console.log(
      "Seller Y Before/After:",
      sellerYBefore.toString(),
      sellerYAfter.toString()
    );
    console.log(
      "Buyer Y Before/After:",
      buyerYBefore.toString(),
      buyerYAfter.toString()
    );

    expect(escrowXAfter).to.equal(0n);                               // ATA closed
    expect(buyerXAfter).to.equal(buyerXBefore + escrowXBefore);       // buyer got X
    expect(buyerYAfter).to.equal(buyerYBefore - BigInt(Y_AMOUNT));    // buyer paid Y
    expect(sellerYAfter).to.equal(sellerYBefore + BigInt(Y_AMOUNT));  // seller received Y
    expect(sellerXAfter).to.equal(sellerXBefore); 
    const escrowInfo = await provider.connection.getAccountInfo(escrow);
    expect(escrowInfo).to.equal(null);
  });

  it("Cancel escrow", async () => {

    // Initialize escrow again for this test
    await program.methods
      .initialize(new anchor.BN(X_AMOUNT), new anchor.BN(Y_AMOUNT))
      .accounts({
        seller: sellerKeypair.publicKey,
        sellerXToken: seller_x_token,
        xMint: x_mint,
        yMint: y_mint,
        escrow: escrow,
        escrowXToken: escrow_x_token,
        systemProgram: anchor.web3.SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .signers([sellerKeypair])
      .rpc();

    // Check balances before cancel
    const sellerXBefore = (
      await getAccount(provider.connection, seller_x_token)
    ).amount;
    const escrowXBefore = (
      await getAccount(provider.connection, escrow_x_token)
    ).amount;

    // Call cancel
    await program.methods
      .cancel()
      .accounts({
        seller: sellerKeypair.publicKey,
        escrow: escrow,
        escrowXTokens: escrow_x_token,
        sellerXToken: seller_x_token,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([sellerKeypair])
      .rpc();

    // Check balances after cancel
    const sellerXAfter = (await getAccount(provider.connection, seller_x_token))
      .amount;
    let escrowXAfter: bigint;
    try {
      escrowXAfter = (await getAccount(provider.connection, escrow_x_token))
        .amount;
    } catch (err) {
      escrowXAfter = BigInt(0); // account should be closed
    }

    console.log("Seller X before:", sellerXBefore.toString());
    console.log("Escrow X before:", escrowXBefore.toString());
    console.log("Seller X after:", sellerXAfter.toString());
    console.log("Escrow X after:", escrowXAfter.toString());

    expect(sellerXAfter).to.equal(sellerXBefore + escrowXBefore); // seller refunded
    expect(escrowXAfter).to.equal(BigInt(0)); // escrow emptied
  });
});
