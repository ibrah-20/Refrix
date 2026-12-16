'use client';
import { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import {
  ArrowDownCircle,
  CheckCircle,
  XCircle,
  Clock,
  Wallet,
  ExternalLink,
  AlertTriangle,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { withdrawalAPI, authAPI, walletAPI } from '../lib/api';
import useAuthStore from '../lib/store';
import usePublicConfig from '../lib/useConfig';
import { isValidBscAddressFormat, explorerTxUrl } from '../lib/bsc';
import { OFFICIAL_SUPPORT_EMAIL } from '../lib/constants';
import Money, { FxNote } from './Money';
import clsx from 'clsx';

const STATUS_META = {
  pending: { label: 'Pending', icon: Clock, color: 'text-yellow-400', badge: 'badge-yellow' },
  approved: { label: 'Approved', icon: CheckCircle, color: 'text-blue-400', badge: 'bg-blue-500/10 text-blue-400 border border-blue-500/20 inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium' },
  processing: { label: 'Processing', icon: Loader2, color: 'text-amber-300', badge: 'badge-yellow' },
  paid: { label: 'Paid', icon: CheckCircle, color: 'text-emerald-400', badge: 'badge-green' },
  processed: { label: 'Paid', icon: CheckCircle, color: 'text-emerald-400', badge: 'badge-green' },
  rejected: { label: 'Rejected', icon: XCircle, color: 'text-red-400', badge: 'badge-red' },
};

function makeIdempotencyKey() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `wd_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

export function PayoutAddressBox({ user, hasActiveWithdrawal, onSaved }) {
  const [editing, setEditing] = useState(!user?.payoutAddress);
  const [value, setValue] = useState(user?.payoutAddress || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) {
      setValue(user?.payoutAddress || '');
    }
  }, [user?.payoutAddress, editing]);

  const trimmed = value.trim();
  const formatValid = !trimmed || isValidBscAddressFormat(trimmed);

  const save = async (e) => {
    e.preventDefault();
    if (!isValidBscAddressFormat(trimmed)) {
      return toast.error('Enter a valid BNB Smart Chain (BEP20) 0x wallet address.');
    }
    setSaving(true);
    try {
      await authAPI.setPayoutAddress(trimmed);
      toast.success('BNB Smart Chain (BEP20) payout address saved.');
      setEditing(false);
      onSaved && onSaved();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not save payout address.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold text-white">BNB Smart Chain (BEP20) Receiving Wallet</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Your payout address must support <strong className="text-white">USDT on BNB Smart Chain (BEP20)</strong> (starting with 0x). Never enter a TRON (T...) or unsupported network address.
          </p>
        </div>
        {user?.payoutAddress && !editing && (
          <span className="badge-green text-xs">Saved</span>
        )}
      </div>

      {!editing && user?.payoutAddress ? (
        <div className="p-3 bg-dark-800 rounded-xl border border-slate-700 flex flex-col sm:flex-row sm:items-center gap-3">
          <p className="font-mono text-xs sm:text-sm text-brand-300 break-all flex-1">{user.payoutAddress}</p>
          <button
            type="button"
            disabled={hasActiveWithdrawal}
            onClick={() => {
              setValue(user.payoutAddress || '');
              setEditing(true);
            }}
            className="text-xs text-slate-300 hover:text-white underline disabled:opacity-40 disabled:cursor-not-allowed text-left"
          >
            {hasActiveWithdrawal ? 'Locked during active withdrawal' : 'Update address'}
          </button>
        </div>
      ) : (
        <form onSubmit={save} className="space-y-3">
          <input
            className="input font-mono text-sm"
            placeholder="0x... (42-character BNB Smart Chain BEP20 address)"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            required
          />
          {!formatValid && (
            <p className="text-xs text-red-400">
              Invalid BEP20 format. Enter a valid 42-character BNB Smart Chain address starting with &quot;0x&quot;.
            </p>
          )}
          <p className="text-xs text-yellow-400/90">
            Verify this address supports USDT on BNB Smart Chain (BEP20). Transfers sent to an unsupported or incorrect address cannot be recovered.
          </p>
          <div className="flex gap-2">
            <button type="submit" disabled={saving || !trimmed || !formatValid} className="btn-primary text-sm py-2 px-4">
              {saving ? 'Saving…' : 'Save BEP20 Address'}
            </button>
            {user?.payoutAddress && (
              <button type="button" onClick={() => setEditing(false)} className="btn-secondary text-sm py-2 px-4">
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

export default function WithdrawalWalletSection({ adminStats = null, compact = false, onUpdated }) {
  const { user, setUser } = useAuthStore();
  const config = usePublicConfig();
  const [amount, setAmount] = useState('');
  const [loading, setLoading] = useState(false);
  const [withdrawals, setWithdrawals] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [wallet, setWallet] = useState(null);
  const [idempotencyKey, setIdempotencyKey] = useState(makeIdempotencyKey);

  const isAdmin = user?.role === 'admin';

  const load = useCallback(async () => {
    try {
      const [meRes, sumRes, wdRes] = await Promise.all([
        authAPI.getMe().catch(() => null),
        walletAPI.summary().catch(() => null),
        withdrawalAPI.myWithdrawals().catch(() => null),
      ]);
      if (meRes?.data?.user) setUser(meRes.data.user);
      if (sumRes?.data) setWallet(sumRes.data);
      if (wdRes?.data) setWithdrawals(wdRes.data.withdrawals || []);
      onUpdated && onUpdated();
    } finally {
      setLoadingHistory(false);
    }
  }, [setUser, onUpdated]);

  useEffect(() => {
    load();
  }, [load]);

  const available = isAdmin && adminStats ? adminStats.totalBusinessFunds : wallet?.balance;
  const minUsdt = Number(wallet?.minWithdrawal?.usdt || config?.minWithdrawal?.usdt || 15);
  const feeStr = config?.withdrawalFee?.usdt;
  const amtNum = Number(amount);
  const net =
    amtNum > 0 && feeStr
      ? Math.max(0, amtNum - Number(feeStr)).toFixed(2)
      : amount && amtNum > 0
      ? amtNum.toFixed(2)
      : null;
  const kesRate = config?.fx ? Number(config.fx.kesPerUsdt) : null;

  const hasActiveWithdrawal = withdrawals.some((w) => ['pending', 'approved', 'processing'].includes(w.status));
  const eligibility = wallet?.withdrawalEligibility;
  const hasValidPayoutAddress = !!user?.payoutAddress && isValidBscAddressFormat(user.payoutAddress);
  const canSubmit =
    !loading &&
    hasValidPayoutAddress &&
    !hasActiveWithdrawal &&
    wallet?.withdrawalsEnabled !== false &&
    (isAdmin || eligibility?.canWithdraw !== false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!hasValidPayoutAddress) return toast.error('Save a valid BNB Smart Chain (BEP20) payout address first.');
    if (!/^\d+(\.\d{1,6})?$/.test(amount.trim())) return toast.error('Enter a valid USDT amount.');
    if (Number(amount) < minUsdt) {
      return toast.error(`Minimum withdrawal amount is ${minUsdt.toFixed(2)} USDT.`);
    }
    setLoading(true);
    try {
      const { data } = await withdrawalAPI.request(amount.trim(), idempotencyKey);
      toast.success(data.message || 'Withdrawal request submitted.');
      setAmount('');
      setIdempotencyKey(makeIdempotencyKey());
      await load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Withdrawal request failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Wallet balance summary */}
      <div className="grid sm:grid-cols-3 gap-4">
        <div className="card">
          <p className="text-xs text-slate-400 flex items-center gap-1.5 mb-1">
            <Wallet className="w-4 h-4 text-brand-400" />
            {isAdmin ? 'Available Business Funds' : 'Available Withdrawable Balance'}
          </p>
          <Money amount={available} size="lg" />
          <p className="text-xs text-slate-500 mt-1">Only earned &amp; verified commissions</p>
        </div>

        <div className="card">
          <p className="text-xs text-slate-400 flex items-center gap-1.5 mb-1">
            <Clock className="w-4 h-4 text-yellow-400" />
            Pending Withdrawals {wallet?.pendingWithdrawals?.count ? `(${wallet.pendingWithdrawals.count})` : ''}
          </p>
          <Money amount={wallet?.pendingWithdrawals} size="lg" />
          <p className="text-xs text-slate-500 mt-1">Reserved awaiting payout</p>
        </div>

        <div className="card">
          <p className="text-xs text-slate-400 flex items-center gap-1.5 mb-1">
            <CheckCircle className="w-4 h-4 text-emerald-400" />
            Completed Withdrawals {wallet?.completedWithdrawals?.count ? `(${wallet.completedWithdrawals.count})` : ''}
          </p>
          <Money amount={wallet?.completedWithdrawals || wallet?.totalWithdrawn} size="lg" />
          <p className="text-xs text-slate-500 mt-1">Confirmed on-chain payouts</p>
        </div>
      </div>

      <div className={clsx('grid gap-6', compact ? 'lg:grid-cols-1' : 'lg:grid-cols-2')}>
        <div className="space-y-4">
          <PayoutAddressBox user={user} hasActiveWithdrawal={hasActiveWithdrawal} onSaved={load} />

          {/* Clear explanation if user cannot withdraw */}
          {!isAdmin && eligibility && !eligibility.canWithdraw && eligibility.reasons?.length > 0 && (
            <div className="p-4 bg-yellow-500/10 border border-yellow-500/30 rounded-xl space-y-2">
              <p className="text-sm font-semibold text-yellow-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0" /> Why you cannot withdraw yet
              </p>
              <ul className="list-disc list-inside text-xs text-yellow-200/90 space-y-1">
                {eligibility.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
          )}

          {!isAdmin && eligibility?.canWithdraw && (
            <div className="p-3 bg-brand-500/10 border border-brand-500/20 rounded-xl text-xs text-brand-300 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 flex-shrink-0" />
              Eligible to withdraw up to <strong className="text-white">{available?.usdt || '0.00'} USDT</strong> (min 15.00 USDT).
            </div>
          )}

          <form onSubmit={handleSubmit} className="card space-y-4">
            <div>
              <label className="label" htmlFor="withdrawAmount">Request Withdrawal Amount (USDT)</label>
              <input
                id="withdrawAmount"
                className="input font-mono"
                inputMode="decimal"
                placeholder="15.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
              <p className="text-xs text-slate-400 mt-1">
                Minimum withdrawal: <strong className="text-white">{minUsdt.toFixed(2)} USDT</strong> (BNB Smart Chain BEP20). Only available earned commissions can be withdrawn.
              </p>
            </div>

            <div className="p-3 rounded-lg bg-dark-800 text-sm space-y-2">
              <div className="flex justify-between gap-3">
                <span className="text-slate-400">Requested</span>
                <span className="text-white font-semibold text-right">
                  {amtNum > 0 ? `${amtNum.toFixed(2)} USDT` : '—'}
                  {amtNum > 0 && kesRate && (
                    <span className="block text-xs text-slate-400 font-normal">
                      ≈ KES {Math.round(amtNum * kesRate).toLocaleString()}
                    </span>
                  )}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-400">Network fee</span>
                <span className="text-white text-right">
                  {feeStr ? `${feeStr} USDT` : <span className="text-slate-500">0.00 USDT</span>}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-400">You receive (net)</span>
                <span className="text-brand-400 font-bold text-right">{net ? `${net} USDT` : '—'}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-400">Destination (BEP20)</span>
                <span className="font-mono text-xs text-slate-300 break-all text-right">
                  {user?.payoutAddress || 'Not saved'}
                </span>
              </div>
            </div>
            <FxNote fx={config?.fx} />

            <button type="submit" disabled={!canSubmit} className="btn-primary w-full">
              {loading ? 'Submitting…' : <><ArrowDownCircle className="w-4 h-4" /> Request USDT Withdrawal</>}
            </button>
          </form>
        </div>

        {/* Withdrawal history */}
        <div className="card">
          <h3 className="font-semibold text-white mb-4">Withdrawal Transaction History</h3>
          {loadingHistory ? (
            <div className="flex justify-center py-8">
              <div className="w-6 h-6 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
            </div>
          ) : !withdrawals.length ? (
            <div className="py-12 text-center">
              <ArrowDownCircle className="w-10 h-10 text-slate-700 mx-auto mb-3" />
              <p className="text-slate-400 text-sm">No withdrawal requests yet</p>
              <p className="text-xs text-slate-500 mt-1">Once you earn at least 15.00 USDT, your requests will appear here.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {withdrawals.map((w) => {
                const meta = STATUS_META[w.status] || STATUS_META.pending;
                const Icon = meta.icon;
                const legacy = w.currency === 'KES';
                return (
                  <div key={w._id} className="p-4 bg-dark-800 rounded-xl border border-slate-800 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <Icon className={clsx('w-4 h-4 mt-1 flex-shrink-0', meta.color)} />
                        <div className="min-w-0">
                          {legacy ? (
                            <p className="text-sm font-semibold text-white">
                              KES {w.amount.usdt} <span className="text-xs text-slate-500">(legacy)</span>
                            </p>
                          ) : (
                            <Money amount={w.amount} size="sm" />
                          )}
                          <p className="text-xs text-slate-500">{new Date(w.createdAt).toLocaleString()}</p>
                        </div>
                      </div>
                      <span className={meta.badge}>{meta.label}</span>
                    </div>

                    {!legacy && (
                      <div className="text-xs text-slate-400 space-y-1">
                        {w.fee && <div>Fee {w.fee.usdt} USDT · Net {w.netAmount?.usdt} USDT</div>}
                        {w.payoutAddress && <div className="font-mono break-all">To: {w.payoutAddress}</div>}
                        {w.rejectionReason && (
                          <div className="text-red-300 bg-red-500/10 border border-red-500/20 rounded-lg p-2 mt-1">
                            Rejection reason: {w.rejectionReason} (refunded to wallet)
                          </div>
                        )}
                        {w.txHash && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <span className="font-mono break-all text-emerald-300">Payout TXID: {w.txHash}</span>
                            <a
                              href={w.explorerUrl || explorerTxUrl(w.txHash, w.network || 'BEP20')}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-brand-400 hover:text-brand-300 underline"
                            >
                              {w.network === 'TRC20' ? 'TronScan' : 'BscScan'} <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="p-4 rounded-xl bg-dark-900 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-400">
        <span>
          Questions about a withdrawal or payout TXID? Email{' '}
          <a href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`} className="text-brand-400 hover:text-brand-300 font-medium">
            {OFFICIAL_SUPPORT_EMAIL}
          </a>{' '}
          or open a support ticket with your withdrawal reference.
        </span>
        <Link href="/support" className="btn-secondary text-xs py-1.5 px-3 whitespace-nowrap self-start sm:self-auto">
          Withdrawal Support
        </Link>
      </div>
    </div>
  );
}
