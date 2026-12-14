# Refrix — Account Security, Resend Email & Customer Support Setup Guide

This document explains how to configure **Resend**, **DNS records**, **Supabase**, **Render**, and **Vercel** for Refrix's password recovery, transactional email notifications, and customer support system.

> **Official Company Support Email:** `refrixworld@gmail.com`  
> **Important Sender Rule:** `EMAIL_FROM` must belong to a custom domain you have verified in Resend (for example `Refrix <noreply@refrix.co>` or `Refrix <notifications@yourdomain.com>`). Do **not** set `EMAIL_FROM` to `refrixworld@gmail.com` unless that domain is verified for sending in Resend; `refrixworld@gmail.com` is configured via `COMPANY_EMAIL` as the official `reply_to` and support-ticket destination.

---

## 1. Required Environment Variables

### Backend (`backend/.env` / Render)
| Variable | Required | Example / Value | Notes |
|----------|----------|-----------------|-------|
| `RESEND_API_KEY` | Yes (prod) | `re_...` | Secret API key from Resend. Never expose to frontend. |
| `EMAIL_FROM` | Yes (prod) | `Refrix <noreply@yourdomain.com>` | Must be a Resend-verified sender/domain. |
| `COMPANY_EMAIL` | Yes | `refrixworld@gmail.com` | Official support inbox & default `reply_to`. |
| `FRONTEND_URL` | Yes | `https://your-frontend.vercel.app` | Used in CORS and email action links (`/auth/reset-password`, `/auth/verify-email`, `/payment`, `/withdraw`, `/support`). |
| `NEXT_PUBLIC_APP_URL` | Optional | `https://your-frontend.vercel.app` | Fallback app URL if `FRONTEND_URL` is unset. |
| `DATABASE_URL` | Yes | `postgresql://postgres:...@db.<ref>.supabase.co:5432/postgres` | Supabase PostgreSQL connection string. |
| `JWT_SECRET` | Yes | 32+ char random secret | Signs user session JWTs. |
| `SUPABASE_URL` | Yes | `https://<project-ref>.supabase.co` | Supabase project URL. |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | `eyJ...` | Backend-only storage/admin key. Never expose to frontend. |

### Frontend (`frontend/.env.local` / Vercel)
| Variable | Required | Example |
|----------|----------|---------|
| `NEXT_PUBLIC_API_URL` | Yes | `https://your-backend.onrender.com/api` |
| `NEXT_PUBLIC_APP_URL` | Yes | `https://your-frontend.vercel.app` |

---

## 2. Database Migration (Supabase PostgreSQL)

Apply additive migration `005_account_security_email_support.sql`:
```bash
cd backend
node src/scripts/applyCryptoMigration.js 005_account_security_email_support.sql
```
*(Or paste `backend/src/config/migrations/005_account_security_email_support.sql` into the Supabase Dashboard → SQL Editor and run it. The backend also runs `ensureMigrationsApplied()` automatically on startup.)*

---

## 3. Resend Account, Domain Verification & DNS Records

1. Create or sign in to your Resend account at `https://resend.com/`.
2. Navigate to **Domains → Add Domain** and enter your sending domain (or subdomain like `mail.yourdomain.com`, recommended to protect root domain reputation).
3. Add the DNS records provided by Resend in your DNS provider (Cloudflare, Namecheap, Route53, etc.):
   - **DKIM (`TXT`)**: `resend._domainkey.<your-domain>` → value provided by Resend.
   - **SPF (`MX` + `TXT` on `send.<your-domain>`)**:
     - `MX` priority `10` → `feedback-smtp.<region>.amazonses.com`
     - `TXT` → `v=spf1 include:amazonses.com ~all`
   - **DMARC (`TXT`, recommended)**: `_dmarc.<your-domain>` → `v=DMARC1; p=quarantine; rua=mailto:refrixworld@gmail.com`
4. Wait for Resend to show **Verified** for all records.
5. Go to **API Keys → Create API Key** (Sending access for your verified domain) and store it as `RESEND_API_KEY` in Render / `backend/.env`.

---

## 4. Supabase Custom SMTP & Redirect URLs

Even though Refrix's active session layer uses custom JWT + `auth_tokens` in PostgreSQL, configure Supabase Auth Custom SMTP and Redirect URLs so any Supabase Auth emails also route through Resend:

1. In Supabase Dashboard → **Project Settings → Authentication → SMTP Settings**:
   - **Enable Custom SMTP**: ON
   - **Sender email**: `noreply@yourdomain.com` (same verified Resend domain as `EMAIL_FROM`)
   - **Sender name**: `Refrix`
   - **Host**: `smtp.resend.com`
   - **Port**: `465` (SSL) or `587` (STARTTLS)
   - **Username**: `resend`
   - **Password**: Your `RESEND_API_KEY`
2. In Supabase Dashboard → **Authentication → URL Configuration**:
   - **Site URL**: `https://your-frontend.vercel.app`
   - **Redirect URLs**:
     - `https://your-frontend.vercel.app/auth/reset-password`
     - `https://your-frontend.vercel.app/auth/verify-email`
     - `http://localhost:3000/auth/reset-password`
     - `http://localhost:3000/auth/verify-email`

---

## 5. Production Deployment Checklist

1. **Render (Backend)**:
   - Set `RESEND_API_KEY`, `EMAIL_FROM`, `COMPANY_EMAIL=refrixworld@gmail.com`, `FRONTEND_URL=https://your-frontend.vercel.app`, `DATABASE_URL`, `JWT_SECRET`, `SUPABASE_URL`, and `SUPABASE_SERVICE_ROLE_KEY`.
   - Deploy and confirm `/health` returns `{ "status": "ok" }` and startup logs show `Verified/applied 005_account_security_email_support.sql`.
2. **Vercel (Frontend)**:
   - Set `NEXT_PUBLIC_API_URL=https://your-backend.onrender.com/api` and `NEXT_PUBLIC_APP_URL=https://your-frontend.vercel.app`.
   - Deploy and verify `/auth/login`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/verify-email`, `/support`, `/notifications`, and `/admin` (`Emails` and `Support` tabs).

---

## 6. Email & Security Testing Checklist

1. **Password Reset**: Request reset at `/auth/forgot-password` → verify Resend delivers email → open link → set strong password → verify old password & old JWT fail → sign in with new password → verify `password_changed` email arrives.
2. **Registration & Verification**: Register user → confirm `account_created` email explicitly says *Pending Registration Payment (Not Activated Yet)* → click verification link → confirm `email_verified` updates without activating paid features.
3. **Payment Lifecycle**: Submit payment proof → confirm `payment_submitted` email → admin reject → confirm `payment_rejected` with reason → resubmit → confirm `payment_resubmitted` → admin approve → confirm `payment_verified` + `welcome` sent once.
4. **Withdrawal Lifecycle**: Request withdrawal → confirm `withdrawal_submitted` → admin approve → confirm `withdrawal_approved` (states funds are queued, not yet sent) → admin mark processing → confirm `withdrawal_processing` → admin mark paid with 64-hex TXID → confirm `withdrawal_completed` contains real TXID.
5. **Support System**: Submit inquiry on `/support` → confirm ticket reference appears, company email arrives at `refrixworld@gmail.com` with user's `Reply-To`, user receives confirmation email, and admin can update status in `/admin → Support`.
6. **Reliability**: Temporarily test with an invalid key or inspect `/admin → Emails`: verify failed delivery is logged in `email_notifications` without breaking payment/withdrawal state, then restore credentials and click **Retry**.
