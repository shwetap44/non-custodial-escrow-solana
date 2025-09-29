# Non-Custodial Escrow on Solana

A simple non-custodial escrow program using **Anchor** and **SPL tokens**.  
Allows sellers to deposit tokens into escrow, buyers to accept by paying, and sellers to cancel before acceptance.

---

## Features

- **Initialize Escrow**: Seller deposits `X` tokens.
- **Accept Escrow**: Buyer pays `Y` tokens and receives `X` tokens.
- **Cancel Escrow**: Seller refunds `X` tokens if not yet accepted.
- Uses **PDAs** and **associated token accounts** for security.

---

## Instructions

1. `initialize(ctx, x_amount, y_amount)` – create escrow and deposit tokens.
2. `accept(ctx)` – complete trade; transfer tokens between buyer and seller.
3. `cancel(ctx)` – refund seller and close escrow account.

---

## Installation & Test

```bash
git clone <repo-url>
cd non-custodial-escrow
yarn install
anchor build
solana-test-validator
yarn test
