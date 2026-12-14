# Refrix — USDT (TRC20) Referral Earnings Platform

A full-stack referral-earnings platform built for the Kenyan market. Refrix uses **USDT on TRON (TRC20)** as its sole payment, commission, accounting, and withdrawal currency, while showing approximate **KES** equivalents in the UI using a server-side exchange-rate service.

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Frontend | Next.js 14 (App Router), Tailwind CSS, Zustand, Axios |
| Backend | Node.js, Express.js |
| Database | Supabase PostgreSQL via raw `pg` (`db.withTransaction()`, `SELECT ... FOR UPDATE`) |
| Payments & Accounting | USDT on TRON (TRC20) only |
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
| Minimum Withdrawal | Configurable (`usdt_min_withdrawal`) | Starts `NULL` until approved by the owner; user withdrawals stay blocked until set |
| Payout Address | User's TRON (`TRC20`) address | Stored separately from platform deposit addresses (`users.payout_address`) |

> **Legacy Data Policy:** Historical KES rows from the previous payment rail remain untouched in PostgreSQL for audit and accounting. They are never deleted, rewritten, or converted, and new USDT logic does not build on them.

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
│   │   │       └── 003_usdt_financial_settings.sql
│   │   ├── controllers/    # Auth, payments, wallet, referrals, withdrawals, admin, notifications
│   │   ├── db/             # PostgreSQL pool & withTransaction() helper
│   │   ├── middleware/     # JWT protect/restrictTo, error handler
│   │   ├── repositories/   # Raw pg repositories (accepting optional dbClient)
│   │   ├── routes/         # Express routers
│   │   ├── scripts/        # Schema/migration runners & offline verification scripts
│   │   ├── services/       # accounting, commission, exchangeRate, paymentSettlement, pricing, usdtTrc20
│   │   └── utils/          # money (BigInt micro-USDT), tronAddress (base58check), seedAdmin, logger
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

Both migration files can also be pasted directly into the Supabase SQL Editor.

---

## Environment Variables (`backend/.env`)

See [backend/.env.example](backend/.env.example) for the complete list:

- **Safety switches (defaults — do not flip until a real provider is wired and tested):**
  - `PAYMENTS_MODE=demo`
  - `WITHDRAWALS_ENABLED=false`
- **Database & Auth:** `DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `FRONTEND_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`
- **TRON / USDT Provider (required outside `demo` mode):**
  - `TRON_PROVIDER`
  - `TRON_PROVIDER_API_KEY`
  - `CRYPTO_DEPOSIT_ADDRESS`
  - `CRYPTO_WEBHOOK_SECRET`
  - `USDT_TRON_CONTRACT_ADDRESS`
  - `CRYPTO_CONFIRMATION_REQUIREMENT=19`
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
   - In `PAYMENTS_MODE=demo`, `POST /api/payments/crypto/initiate` creates a simulated session with a well-formed fake TRON address and auto-confirms after ~15 seconds when polled via `GET /api/payments/crypto/status/:reference`.
   - Simulated sessions are labeled `SIMULATED` in both API responses and UI banners and never represent real funds.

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
| POST | `/api/auth/payout-address` | Validate & save user's TRON (TRC20) payout address (audit-logged) |

### Payments & Wallet (`/api/payments`, `/api/wallet`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/wallet/config` | Public USDT fee/reward/limit config + approximate KES FX rate |
| GET | `/api/wallet/summary` | Authoritative USDT balance, L1/L2 earnings, pending withdrawals, ledger, approx KES |
| POST | `/api/payments/crypto/initiate` | Idempotent crypto payment session creation (4.00 USDT) |
| GET | `/api/payments/crypto/status/:reference` | Check/poll payment session status |
| POST | `/api/payments/crypto/webhook` | Raw-body HMAC-SHA256 webhook receiver (mounted before `express.json()`) |
| GET | `/api/payments/my-transactions` | User transaction history |

### Withdrawals & Admin (`/api/withdrawals`, `/api/admin`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/withdrawals/request` | Submit pending USDT TRC20 withdrawal (requires payout address & configured `usdt_min_withdrawal`) |
| GET | `/api/withdrawals/my-withdrawals` | User withdrawal history |
| GET | `/api/admin/dashboard` | USDT company revenue accounting (`collected - commissions paid`), admin referral wallet, dual-fund totals |
| GET / PATCH | `/api/admin/settings` | View/update USDT fee, L1/L2 rewards, withdrawal limits, and crypto/FX parameters |
| PATCH | `/api/admin/withdrawals/:id/approve` | Mark pending withdrawal approved with a 64-hex TRON `txHash` |
| PATCH | `/api/admin/withdrawals/:id/reject` | Reject pending withdrawal and atomically refund referral wallet |

---

## Admin Accounting & Security Controls

- **Admin Company Revenue:** Computed dynamically from the USDT ledger (`completed usdt_trc20 registrations - completed USDT referral rewards - company revenue withdrawals`). Admin referral earnings stay separate in the admin's personal referral wallet, with dual-fund admin withdrawals supported under row locks.
- **Exact Money Math:** All USDT amounts use `NUMERIC(18,6)` in PostgreSQL and `BigInt` micro-units (`utils/money.js`) in Node.js.
- **Webhook & Settlement Security:**
  - `POST /api/payments/crypto/webhook` is mounted before `express.json()` and verifies HMAC-SHA256 (`x-webhook-signature`) via `crypto.timingSafeEqual`.
  - Settlement verifies token contract, TRC20 network, deposit address, exact `expected_amount`, expiry, and `CRYPTO_CONFIRMATION_REQUIREMENT`.
  - `crypto_transfers.tx_hash` has a `UNIQUE` index (`ON CONFLICT DO NOTHING`) to stop duplicate processing and replay attacks; mismatched or replayed transfers trigger `fraud_flags` without crediting commissions.
- **Rate Limits:** Dedicated rate limiters protect `/api/auth`, `/api/payments/crypto/initiate`, `/api/payments/crypto/status/:reference`, `/api/payments/crypto/webhook`, and `/api/withdrawals/request`.
