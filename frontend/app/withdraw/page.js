'use client';
import { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { ArrowDownCircle, CheckCircle, XCircle, Clock, Shield, Wallet } from 'lucide-react';
import { withdrawalAPI, adminAPI, authAPI, walletAPI } from '../../lib/api';
import useAuthStore from '../../lib/store';
import usePublicConfig from '../../lib/useConfig';
import Money, { FxNote } from '../../components/Money';
import clsx from 'clsx';

const statusIcon = { pending: Clock, approved: CheckCircle, rejected: XCircle, processed: CheckCircle };
const statusColor = { pending: 'text-yellow-400', approved: 'text-brand-400', rejected: 'text-red-400', processed: 'text-emerald-400' };
const statusLabel = { pending: 'Pending admin approval', approved: 'Sent', processed: 'Sent', rejected: 'Rejected (refunded)' };

function PayoutAddressBox({ user, onSaved }) {
  const [editing, setEditing] = useState(!user?.payoutAddress);
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await authAPI.setPayoutAddress(value.trim());
      toast.success('Payout address saved.');
      setEditing(false); setValue(''); onSaved();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not save address.');
    } finally { setSaving(false); }
  };

  return (
    <div className="card">
      <h2 className="font-semibold text-white mb-1">Your TRON (TRC20) payout address</h2>
      <p className="text-xs text-slate-500 mb-3">Withdrawals are sent here in USDT. This is your own wallet, separate from Refrix’s payment address.</p>
      {!editing && user?.payoutAddress ? (
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <p className="font-mono text-sm text-brand-300 break-all flex-1">{user.payoutAddress}</p>
          <button onClick={() => setEditing(true)} className="text-xs text-slate-400 underline text-left">Change</button>
        </div>
      ) : (
        <form onSubmit={save} className="space-y-3">
          <input className="input font-mono text-sm" placeholder="T…" value={value} onChange={(e) => setValue(e.target.value)} required />
          <p className="text-xs text-yellow-400">Double-check the address. Sending USDT to a wrong or non-TRON address cannot be reversed.</p>
          <div className="flex gap-2">
            <button type="submit" disabled={saving} className="btn-primary text-sm py-2 px-4">{saving ? 'Saving…' : 'Save address'}</button>
            {user?.payoutAddress && <button type="button" onClick={() => setEditing(false)} className="text-sm text-slate-400 px-3">Cancel</button>}
          </div>
        </form>
      )}
    </div>
  );
}

export default function WithdrawPage() {
  const { user, setUser } = useAuthStore();
  const config = usePublicConfig();
  const [amount, setAmount] = useState('');
  const [loading, setLoading] = useState(false);
  const [withdrawals, setWithdrawals] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [adminStats, setAdminStats] = useState(null);
  const [wallet, setWallet] = useState(null);

  const isAdmin = user?.role === 'admin';

  const load = useCallback(() => {
    authAPI.getMe().then(({ data }) => data?.user && setUser(data.user)).catch(() => {});
    walletAPI.summary().then(({ data }) => setWallet(data)).catch(() => {});
    withdrawalAPI.myWithdrawals().then(({ data }) => setWithdrawals(data.withdrawals || [])).finally(() => setLoadingHistory(false));
    if (isAdmin) adminAPI.dashboard().then(({ data }) => setAdminStats(data.stats || null)).catch(() => {});
  }, [isAdmin, setUser]);

  useEffect(() => { load(); }, [load]);

  const available = isAdmin ? adminStats?.totalBusinessFunds : wallet?.balance;
  const fee = config?.withdrawalFee;
  const feeStr = fee?.usdt;
  const amtNum = Number(amount);
  const net = amtNum > 0 && feeStr ? Math.max(0, amtNum - Number(feeStr)).toFixed(2) : amount && amtNum > 0 ? amtNum.toFixed(2) : null;
  const kesRate = config?.fx ? Number(config.fx.kesPerUsdt) : null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!user?.payoutAddress) return toast.error('Set your TRON payout address first.');
    if (!/^\d+(\.\d{1,6})?$/.test(amount)) return toast.error('Enter a valid USDT amount.');
    setLoading(true);
    try {
      const { data } = await withdrawalAPI.request(amount); // exact string, validated server-side
      toast.success('Withdrawal request submitted.');
      setAmount('');
      setWithdrawals((prev) => [data.withdrawal, ...prev]);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Request failed.');
    } finally { setLoading(false); }
  };

  return (
    <div className="space-y-6 animate-in">
      <div>
        <h1 className="text-2xl font-bold text-white flex items-center gap-2">
          {isAdmin && <Shield className="w-6 h-6 text-brand-400" />}
          {isAdmin ? 'Admin Business Withdrawal' : 'Withdraw Funds'}
        </h1>
        <p className="text-slate-400 text-sm mt-1">Withdrawals are paid in USDT on the TRON (TRC20) network.</p>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="space-y-4">
          <PayoutAddressBox user={user} onSaved={load} />

          <div className="card">
            <p className="text-slate-400 text-xs flex items-center gap-2"><Wallet className="w-4 h-4 text-brand-400" /> {isAdmin ? 'Total business funds available' : 'Available balance'}</p>
            <div className="mt-1"><Money amount={available} size="xl" /></div>
            {isAdmin && adminStats && (
              <div className="mt-3 pt-3 border-t border-slate-700/60 grid grid-cols-2 gap-3 text-xs">
                <div><span className="text-slate-400">Referral wallet</span><div><Money amount={adminStats.adminReferralWalletBalance} size="sm" /></div></div>
                <div><span className="text-slate-400">Company revenue</span><div><Money amount={adminStats.companyRevenueBalance} size="sm" /></div></div>
              </div>
            )}
          </div>

          <form onSubmit={handleSubmit} className="card space-y-4">
            <div>
              <label className="label">Amount (USDT)</label>
              <input className="input" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} required />
              <p className="text-xs text-slate-500 mt-1">
                Minimum: {config?.minWithdrawal ? `${config.minWithdrawal.usdt} USDT` : 'not yet configured. Withdrawals open once the minimum is announced.'}
              </p>
            </div>

            <div className="p-3 rounded-lg bg-dark-800 text-sm space-y-2">
              <div className="flex justify-between gap-3"><span className="text-slate-400">Requested</span>
                <span className="text-white font-semibold text-right">{amtNum > 0 ? `${amtNum.toFixed(2)} USDT` : '—'}
                  {amtNum > 0 && kesRate && <span className="block text-xs text-slate-400 font-normal">≈ KES {Math.round(amtNum * kesRate).toLocaleString()}</span>}</span></div>
              <div className="flex justify-between gap-3"><span className="text-slate-400">Network fee</span>
                <span className="text-white text-right">{feeStr ? `${feeStr} USDT` : <span className="text-slate-500">not configured</span>}</span></div>
              <div className="flex justify-between gap-3"><span className="text-slate-400">You receive (net)</span>
                <span className="text-brand-400 font-bold text-right">{net ? `${net} USDT` : '—'}</span></div>
              <div className="flex justify-between gap-3"><span className="text-slate-400">To address</span>
                <span className="font-mono text-xs text-slate-300 break-all text-right">{user?.payoutAddress || 'not set'}</span></div>
            </div>
            <FxNote fx={config?.fx} />

            <button type="submit" disabled={loading || !user?.payoutAddress || !config?.minWithdrawal} className="btn-primary w-full">
              {loading ? 'Submitting…' : <><ArrowDownCircle className="w-4 h-4" /> Request Withdrawal</>}
            </button>
          </form>
        </div>

        <div className="card">
          <h2 className="font-semibold text-white mb-4">Withdrawal History</h2>
          {loadingHistory ? (
            <div className="flex justify-center py-8"><div className="w-6 h-6 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" /></div>
          ) : !withdrawals.length ? (
            <div className="py-12 text-center"><ArrowDownCircle className="w-10 h-10 text-slate-700 mx-auto mb-3" /><p className="text-slate-400 text-sm">No withdrawals yet</p></div>
          ) : (
            <div className="space-y-3">
              {withdrawals.map((w) => {
                const Icon = statusIcon[w.status] || Clock;
                const legacy = w.currency === 'KES';
                return (
                  <div key={w._id} className="p-3 bg-dark-800 rounded-lg space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <Icon className={`w-4 h-4 mt-1 ${statusColor[w.status]}`} />
                        <div className="min-w-0">
                          {legacy
                            ? <p className="text-sm font-semibold text-white">KES {w.amount.usdt} <span className="text-xs text-slate-500">(legacy)</span></p>
                            : <Money amount={w.amount} size="sm" />}
                          <p className="text-xs text-slate-500">{new Date(w.createdAt).toLocaleString()}</p>
                        </div>
                      </div>
                      <span className={clsx('text-xs font-medium text-right', statusColor[w.status])}>{statusLabel[w.status] || w.status}</span>
                    </div>
                    {!legacy && (
                      <div className="text-xs text-slate-400 space-y-1">
                        {w.fee && <div>Fee {w.fee.usdt} USDT · Net {w.netAmount?.usdt} USDT</div>}
                        {w.payoutAddress && <div className="font-mono break-all">To {w.payoutAddress}</div>}
                        {w.txHash && <div className="font-mono break-all">Tx {w.txHash}</div>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
