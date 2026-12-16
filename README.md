# Refrix — USDT (BEP20 / BNB Smart Chain) Referral Earnings Platform

A full-stack referral-earnings platform. Refrix uses **USDT (Binance-Peg BSC-USD) on BNB Smart Chain (BEP20)** as its sole active cryptocurrency payment, commission, accounting, and withdrawal network, while showing approximate **KES** equivalents in the UI using a server-side exchange-rate service.

> **Important BNB Gas Note:** Outgoing BEP20 USDT withdrawals are sent manually by the company from Trust Wallet and verified on BNB Smart Chain (`bscscan.com`) before marking as paid. The company Trust Wallet must hold a small **BNB** balance to pay network gas fees for outgoing BEP20 transfers.

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Frontend | Next.js 14 (App Router), Tailwind CSS, Zustand, Axios |
| Backend | Node.js, Express.js |
| Database | Supabase PostgreSQL via raw `pg` (`db.withTransaction()`, `SELECT ... FOR UPDATE`) |
| Payments & Accounting | USDT (BEP20 — BNB Smart Chain, Chain ID 56, 18 decimals) |
| Display FX Rate | Configurable server-side KES/USDT provider (`services/exchangeRate.js`) |
| Auth | JWT + bcrypt |

---

## Confirmed Business & Financial Rules

| Setting | Value | Notes |
|---------|-------|-------|
| Primary Accounting Currency | `USDT` (`NUMERIC(18,6)`) | Authoritative for all balances, ledgers, commissions, and payouts |
| Display Currency | `KES` | Approximate reference only; never alters USDT balances or records |
| Registration Fee | **4.00 USDT** | Fixed USDT amount (`system_settings.usdt_entry_amount`) |
| Level 1 Referral Bonus (Direct) | **2.50 USDT** | Credited atomically after verified registration payment (`usdt_level1_reward`) |
| Level 2 Referral Bonus (Indirect) | **1.00 USDT** | Credited atomically after verified registration payment (`usdt_level2_reward`) |
| Max Commission Depth | 2 levels | No Level 3 rewards |
| Minimum Withdrawal | **15.00 USDT** (`usdt_min_withdrawal`) | Enforced floor of 15.00 USDT on BEP20 withdrawals |
| Payout Address | User's BNB Smart Chain (`BEP20` `0x...`) address | Stored separately from platform deposit addresses (`users.payout_address`) |

> **Retired Network & Historical Data Policy:** TRON (TRC20) is completely retired as an active network and cannot be used for new deposits, payout addresses, or withdrawals. Historical KES and TRON (TRC20) rows remain untouched in PostgreSQL for audit and accounting/reconciliation, and historical explorer links resolve to TronScan when `network = 'TRC20'`.

---

## Project Structure

```
Refrix/
├── backend/
│   ├── src/
│   │   ├── config/
│   │   │   ├── schema.sql
│   │   │   └── migrations/
│   │   │       ├── 002_crypto_usdt_trc20.sql
│   │   │       ├── 003_usdt_financial_settings.sql
│   │   │       ├── 004_payment_verification_and_withdrawals.sql
│   │   │       ├── 005_account_security_email_support.sql
│   │   │       └── 006_migrate_trc20_to_bep20.sql
│   │   ├── controllers/    # Auth, payments, wallet, referrals, withdrawals, admin, notifications
│   │   ├── db/             # PostgreSQL pool & withTransaction() helper
│   │   ├── middleware/     # JWT protect/restrictTo, error handler
│   │   ├── repositories/   # Raw pg repositories (accepting optional dbClient)
│   │   ├── routes/         # Express routers
│   │   ├── scripts/        # Schema/migration runners & offline verification scripts
│   │   ├── services/       # accounting, bscVerification, commission, emailService, exchangeRate, paymentSettlement, pricing
│   │   └── utils/          # money (BigInt micro-USDT), bscAddress (EIP-55), keccak256, seedAdmin, logger
│   ├── .env.example
│   └── package.json
├── frontend/
│   ├── app/                # Next.js App Router pages (/, auth, dashboard, referrals, withdraw, admin)
│   ├── components/         # Sidebar, Money (USDT + approx KES), AddressQr, CryptoPaymentCard
│   └── lib/                # api.js, store.js, qr.js, useConfig.js
├── render.yaml
└── vercel.json
```

---

## Database Setup & Migrations (Supabase PostgreSQL)

Base schema is in [schema.sql](backend/src/config/schema.sql), followed by two additive, idempotent migrations:

1. **Base schema** (fresh database only):
   ```bash
   cd backend
   node src/scripts/applySchema.js
   ```
2. **Migration 002** (`users.payout_address*`, `payout_address_changes`, `crypto_payment_sessions`, `crypto_transfers`, `rail`/`currency` columns, `system_settings` USDT/crypto columns):
   ```bash
   node src/scripts/applyCryptoMigration.js 002_crypto_usdt_trc20.sql
   ```
3. **Migration 003** (widens financial columns to `NUMERIC(18,6)`, drops legacy `amount >= 100` KES check on `withdrawals`, extends `system_settings` with FX metadata and optional USDT withdrawal limits, seeds confirmed `4.00` / `2.50` / `1.00` USDT where NULL while keeping `usdt_min_withdrawal` NULL):
   ```bash
   node src/scripts/applyCryptoMigration.js 003_usdt_financial_settings.sql
   ```

4. **Migration 004–006** (`006_migrate_trc20_to_bep20.sql` migrates active deposits/withdrawals to BNB Smart Chain BEP20 while preserving historical TRC20 data; paste directly into the Supabase SQL Editor or run via `node src/scripts/applyCryptoMigration.js 006_migrate_trc20_to_bep20.sql`).

---

## Environment Variables (`backend/.env`)

See [backend/.env.example](backend/.env.example) for the complete list:

- **Safety switches:**
  - `PAYMENTS_MODE=manual`
  - `WITHDRAWALS_ENABLED=true`
- **Database, Auth & Email:** `DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `FRONTEND_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `RESEND_API_KEY`, `EMAIL_FROM`, `COMPANY_EMAIL=refrixworld@gmail.com`
- **BNB Smart Chain (BEP20) Configuration:**
  - `BSC_USDT_RECEIVING_ADDRESS=0xc118DF41d3091CE5080D9824A00CE93F10d7f9D9`
  - `BSC_USDT_CONTRACT_ADDRESS=0x55d398326f99059fF775485246999027B3197955`
  - `BSC_RPC_URL=https://bsc-dataseed.bnbchain.org`
  - `BSC_EXPLORER_BASE_URL=https://bscscan.com/tx`
  - `BSC_CONFIRMATION_REQUIREMENT=15`
  - `BSC_AUTO_VERIFY_ENABLED=true`
  - `BSC_AUTO_ACTIVATE_ON_VERIFIED=false`
  - `BSC_VERIFY_WITHDRAWALS=true`
- **Server-side KES Display Rate (display only):**
  - `FX_RATE_URL`, `FX_RATE_JSON_PATH` (default `rates.KES`), `FX_RATE_INVERT`, `FX_RATE_API_KEY`, `FX_RATE_API_KEY_HEADER`, `FX_RATE_SOURCE_LABEL`, `FX_RATE_MIN`, `FX_RATE_MAX`, `FX_MAX_DEVIATION_PCT`
  - `DEMO_USDT_KES_RATE` (used only in `demo` mode when `FX_RATE_URL` is unset; clearly labeled as a demo static rate)

---

## Running Locally (Demo Mode)

1. **Backend:**
   ```bash
   cd backend
   cp .env.example .env   # set DATABASE_URL, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
   npm install
   npm run dev
   ```
   - `cd backend && npm test` runs all offline verification suites including `testBscBep20Migration.js`.

2. **Frontend:**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
   - Frontend runs at `http://localhost:3000` (set `NEXT_PUBLIC_API_URL=http://localhost:5000/api` if needed).

3. **Offline Verification Scripts:**
   ```bash
   cd backend
   node src/scripts/testCryptoBuildingBlocks.js
   node src/scripts/testUsdtFinancials.js
   node src/scripts/testEndToEndMocked.js
   ```

---

## API Endpoints

### Auth (`/api/auth`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/auth/register` | Register user + create pending L1/L2 referrals |
| POST | `/api/auth/login` | Authenticate and return JWT + `payoutAddress` |
| GET | `/api/auth/me` | Current user profile |
| POST | `/api/auth/payout-address` | Validate & save user's BNB Smart Chain (`BEP20`) payout address (audit-logged) |

### Payments & Wallet (`/api/payments`, `/api/wallet`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/wallet/config` | Public USDT fee/reward/limit config + approximate KES FX rate |
| GET | `/api/wallet/summary` | Authoritative USDT balance, L1/L2 earnings, pending withdrawals, ledger, approx KES |
| POST | `/api/payments/crypto/initiate` | Idempotent crypto payment session creation (4.00 USDT) |
| GET | `/api/payments/crypto/status/:reference` | Check/poll payment session status |
| GET | `/api/payments/my-transactions` | User transaction history |

### Withdrawals & Admin (`/api/withdrawals`, `/api/admin`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/withdrawals/request` | Submit pending USDT BEP20 withdrawal (requires BEP20 payout address & min 15.00 USDT) |
| GET | `/api/withdrawals/my-withdrawals` | User withdrawal history |
| GET | `/api/admin/dashboard` | USDT company revenue accounting (`collected - commissions paid`), admin referral wallet, dual-fund totals |
| GET / PATCH | `/api/admin/settings` | View/update USDT fee, L1/L2 rewards, withdrawal limits, and BSC/FX parameters |
| POST | `/api/admin/payments/:id/verify-onchain` | Live BNB Smart Chain RPC check for registration deposit TXID |
| POST | `/api/admin/withdrawals/:id/verify-payout` | Live BNB Smart Chain RPC check for outgoing BEP20 payout TXID |
| PATCH | `/api/admin/withdrawals/:id/pay` | Verify outgoing BEP20 payout and mark withdrawal paid |
| PATCH | `/api/admin/withdrawals/:id/reject` | Reject pending withdrawal and atomically refund referral wallet |

---

## Admin Accounting & Security Controls

- **Admin Company Revenue:** Computed dynamically from the USDT ledger (`completed usdt_bep20 + historical usdt_trc20 registrations - completed USDT referral rewards - company revenue withdrawals`). Admin referral earnings stay separate in the admin's personal referral wallet, with dual-fund admin withdrawals supported under row locks.
- **Exact Money Math:** All USDT amounts use `NUMERIC(18,6)` in PostgreSQL and `BigInt` micro-units (`utils/money.js`) in Node.js; BNB Smart Chain token Transfer logs convert using exact **18 decimals** (`10^18` base units).
- **On-Chain & Replay Security:**
  - `bscVerification.js` enforces Chain ID 56 (`0x38`), `0x55d398326f99059fF775485246999027B3197955` contract & 18 decimals, transaction receipt `status === 0x1`, official recipient address, exact transferred amount, and required confirmations, with manual admin-review fallback if RPC is unavailable.
  - `crypto_transfers.tx_hash` has a case-insensitive `UNIQUE` index (`LOWER(tx_hash)`) to block replay and double-crediting.
- **Rate Limits:** Dedicated rate limiters protect `/api/auth`, `/api/payments/crypto/initiate`, `/api/payments/crypto/status/:reference`, `/api/payments/registration/submit`, and `/api/withdrawals/request`.
