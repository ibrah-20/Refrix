'use client';
import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { Wallet, Users, TrendingUp, Copy, CheckCircle, ExternalLink, Clock, Bell, Check, Mail, LifeBuoy } from 'lucide-react';
import useAuthStore from '../../lib/store';
import { authAPI, referralAPI, walletAPI, notificationAPI } from '../../lib/api';
import usePublicConfig from '../../lib/useConfig';
import { OFFICIAL_SUPPORT_EMAIL } from '../../lib/constants';
import Money, { FxNote } from '../../components/Money';
import WithdrawalWalletSection from '../../components/WithdrawalWalletSection';

const typeLabel = {
  referral_reward: 'Referral reward',
  withdrawal: 'Withdrawal',
  refund: 'Refund',
  reversal: 'Reversal',
  adjustment: 'Adjustment',
  bonus: 'Bonus',
};

export default function DashboardPage() {
  const { user, setUser } = useAuthStore();
  const config = usePublicConfig();
  const [referralLink, setReferralLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [wallet, setWallet] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [resendingEmail, setResendingEmail] = useState(false);

  const refresh = useCallback(async () => {
    try { const { data } = await authAPI.getMe(); setUser(data.user); } catch (_) {}
    try { const { data } = await walletAPI.summary(); setWallet(data); } catch (_) {}
    try { const { data } = await notificationAPI.myNotifications(); setNotifications(data.notifications || []); } catch (_) {}
    try { const { data } = await referralAPI.getLink(); setReferralLink(data.link); } catch (_) {}
  }, [setUser]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const copyLink = () => {
    if (!referralLink) return;
    navigator.clipboard.writeText(referralLink);
    setCopied(true);
    toast.success('Referral link copied!');
    setTimeout(() => setCopied(false), 2000);
  };

  const markAllRead = async () => {
    try {
      await notificationAPI.markAllAsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    } catch (_) {}
  };

  const handleResendVerification = async () => {
    setResendingEmail(true);
    try {
      const { data } = await authAPI.resendVerification();
      toast.success(data.message || 'Verification email sent.');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not send verification email.');
    } finally {
      setResendingEmail(false);
    }
  };

  const refs = user?.qualifiedReferralsCount || 0;
  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div className="space-y-6 animate-in">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">
            Good {new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening'},{' '}
            <span className="text-brand-400">{user?.fullName?.split(' ')[0]}</span>
          </h1>
          <p className="text-slate-400 text-sm mt-1">Your wallet and referral commissions are accounted in USDT (BNB Smart Chain BEP20)</p>
        </div>
        <span className="badge-green text-xs">Account Active</span>
      </div>

      {user && user.emailVerified === false && (
        <div className="p-4 rounded-xl bg-blue-500/10 border border-blue-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Mail className="w-5 h-5 text-blue-400 flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-blue-200">Confirm your email address</p>
              <p className="text-xs text-slate-300 mt-0.5">
                Verify <span className="font-mono text-white">{user.email}</span> so you never miss withdrawal, payment, or security updates.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={resendingEmail}
            onClick={handleResendVerification}
            className="btn-secondary text-xs py-2 px-4 whitespace-nowrap"
          >
            {resendingEmail ? 'Sending...' : 'Resend Verification Email'}
          </button>
        </div>
      )}

      {/* Wallet overview */}
      <div className="card">
        <p className="text-slate-400 text-xs flex items-center gap-2">
          <Wallet className="w-4 h-4 text-brand-400" /> Available withdrawal balance
        </p>
        <div className="mt-1"><Money amount={wallet?.balance} size="xl" /></div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-5 pt-5 border-t border-slate-700/60">
          <div>
            <p className="text-xs text-slate-400 mb-1 flex items-center gap-1"><TrendingUp className="w-3 h-3" /> Total earned</p>
            <Money amount={wallet?.totalEarned} />
          </div>
          <div>
            <p className="text-xs text-slate-400 mb-1 flex items-center gap-1"><CheckCircle className="w-3 h-3" /> Total withdrawn</p>
            <Money amount={wallet?.totalWithdrawn} />
          </div>
          <div>
            <p className="text-xs text-slate-400 mb-1 flex items-center gap-1">
              <Clock className="w-3 h-3" /> Pending withdrawals{wallet?.pendingWithdrawals?.count ? ` (${wallet.pendingWithdrawals.count})` : ''}
            </p>
            <Money amount={wallet?.pendingWithdrawals} />
          </div>
          <div>
            <p className="text-xs text-slate-400 mb-1 flex items-center gap-1"><Users className="w-3 h-3" /> Qualified referrals</p>
            <span className="text-base font-bold text-white">{refs}</span>
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-4 mt-5 pt-5 border-t border-slate-700/60">
          <div className="p-3 rounded-lg bg-dark-800">
            <p className="text-xs text-slate-400 mb-1">Level 1 earnings (direct)</p>
            <Money amount={wallet?.level1Earnings} />
          </div>
          <div className="p-3 rounded-lg bg-dark-800">
            <p className="text-xs text-slate-400 mb-1">Level 2 earnings (indirect)</p>
            <Money amount={wallet?.level2Earnings} />
          </div>
        </div>
        {wallet?.hasLegacyKesHistory && (
          <p className="mt-4 text-xs text-yellow-400">
            Some older entries below were recorded in KES under the previous system and are shown as KES. They have not been converted.
          </p>
        )}
        <div className="mt-4"><FxNote fx={wallet?.fx} /></div>
      </div>

      {/* Referral link */}
      {referralLink && (
        <div className="card">
          <h2 className="font-semibold text-white mb-4 flex items-center gap-2">
            <ExternalLink className="w-4 h-4 text-brand-400" /> Your Referral Link
          </h2>
          <div className="flex gap-2">
            <input readOnly value={referralLink} className="input font-mono text-sm flex-1 text-brand-300 min-w-0" />
            <button onClick={copyLink} className={`btn-primary px-4 py-3 transition-all ${copied ? 'bg-emerald-600' : ''}`}>
              {copied ? <CheckCircle className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            </button>
          </div>
          <div className="text-slate-400 text-xs mt-3 flex flex-wrap items-center gap-x-6 gap-y-2">
            <span className="flex items-center gap-2">Level 1: <Money amount={config?.level1Reward} size="sm" /></span>
            <span className="flex items-center gap-2">Level 2: <Money amount={config?.level2Reward} size="sm" /></span>
            <Link href="/referrals" className="text-brand-400 hover:text-brand-300 underline ml-auto">
              View referral team →
            </Link>
          </div>
        </div>
      )}

      {/* Dedicated Withdrawal Wallet Section */}
      <div className="space-y-3">
        <div>
          <h2 className="text-xl font-bold text-white">Withdrawal Wallet (USDT BEP20)</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Save your BNB Smart Chain (BEP20) receiving address, check withdrawal eligibility, and submit requests (min 15.00 USDT).
          </p>
        </div>
        <WithdrawalWalletSection compact />
      </div>

      {/* Notifications */}
      <div className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-white flex items-center gap-2">
            <Bell className="w-4 h-4 text-brand-400" />
            Notifications
            {unreadCount > 0 && <span className="badge-green text-xs">{unreadCount} new</span>}
          </h2>
          <div className="flex items-center gap-4">
            {unreadCount > 0 && (
              <button onClick={markAllRead} className="text-xs text-slate-400 hover:text-white inline-flex items-center gap-1">
                <Check className="w-3.5 h-3.5" /> Mark all read
              </button>
            )}
            <Link href="/notifications" className="text-xs text-brand-400 hover:text-brand-300 underline">
              View all &amp; email history →
            </Link>
          </div>
        </div>
        {notifications.length === 0 ? (
          <p className="text-xs text-slate-400 py-2">
            No in-app notifications yet. You can check your email delivery log and support tickets in the{' '}
            <Link href="/notifications" className="text-brand-400 underline">Notifications Center</Link>.
          </p>
        ) : (
          <div className="space-y-2">
            {notifications.slice(0, 6).map((n) => (
              <div
                key={n.id}
                className={`p-3 rounded-lg border text-xs ${
                  n.read ? 'bg-dark-800/60 border-slate-800 text-slate-400' : 'bg-brand-500/5 border-brand-500/25 text-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">{n.title}</span>
                  <span className="text-slate-500">{new Date(n.createdAt).toLocaleString()}</span>
                </div>
                <p className="mt-1">{n.message}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Support callout */}
      <div className="card flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-slate-800">
        <div className="flex items-start gap-3">
          <LifeBuoy className="w-5 h-5 text-brand-400 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-white">Need help from Refrix Support?</p>
            <p className="text-xs text-slate-400 mt-0.5">
              Submit a tracked support ticket or reach us at{' '}
              <a href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`} className="text-brand-400 hover:text-brand-300">
                {OFFICIAL_SUPPORT_EMAIL}
              </a>.
            </p>
          </div>
        </div>
        <Link href="/support" className="btn-secondary text-xs py-2 px-4 whitespace-nowrap">
          Open Support Center
        </Link>
      </div>

      {/* Recent ledger */}
      {wallet?.recentTransactions?.length > 0 && (
        <div className="card">
          <h2 className="font-semibold text-white mb-4">Recent wallet transactions</h2>
          <div className="space-y-2">
            {wallet.recentTransactions.map((tx) => (
              <div key={tx.id} className="flex items-center justify-between gap-3 p-3 bg-dark-800 rounded-lg">
                <div className="min-w-0">
                  <p className="text-sm text-white truncate">{typeLabel[tx.type] || tx.type}</p>
                  <p className="text-xs text-slate-500 truncate">{new Date(tx.createdAt).toLocaleString()} · {tx.status}</p>
                </div>
                <div className="text-right flex-shrink-0">
                  {tx.currency === 'USDT' ? (
                    <Money amount={tx.amount} sign={tx.amount.negative ? '-' : '+'} />
                  ) : (
                    <span className="text-sm font-bold text-slate-300">
                      {tx.amount.negative ? '-' : '+'}KES {tx.amount.usdt} <span className="text-xs text-slate-500">(legacy)</span>
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
