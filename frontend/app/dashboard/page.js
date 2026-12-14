'use client';
import { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { Wallet, Users, TrendingUp, Copy, CheckCircle, ExternalLink, Clock, ArrowDownCircle } from 'lucide-react';
import useAuthStore from '../../lib/store';
import { authAPI, referralAPI, walletAPI } from '../../lib/api';
import usePublicConfig from '../../lib/useConfig';
import Money, { FxNote } from '../../components/Money';
import CryptoPaymentCard from '../../components/CryptoPaymentCard';

const typeLabel = { referral_reward: '💰 Referral reward', withdrawal: '💸 Withdrawal', refund: '↩️ Refund', reversal: '↩️ Reversal', adjustment: '⚙️ Adjustment', bonus: '🎁 Bonus' };

export default function DashboardPage() {
  const { user, setUser } = useAuthStore();
  const config = usePublicConfig();
  const [referralLink, setReferralLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [wallet, setWallet] = useState(null);

  const refresh = useCallback(async () => {
    try { const { data } = await authAPI.getMe(); setUser(data.user); } catch (_) {}
    try { const { data } = await walletAPI.summary(); setWallet(data); } catch (_) {}
  }, [setUser]);

  useEffect(() => {
    refresh();
    referralAPI.getLink().then(({ data }) => setReferralLink(data.link)).catch(() => {});
  }, [refresh]);

  const copyLink = () => {
    if (!referralLink) return;
    navigator.clipboard.writeText(referralLink);
    setCopied(true);
    toast.success('Referral link copied!');
    setTimeout(() => setCopied(false), 2000);
  };

  const minReferrals = config?.minQualifiedReferrals ?? 3;
  const refs = user?.qualifiedReferralsCount || 0;
  const eligibility = [
    { label: `Qualified referrals (${refs} / ${minReferrals})`, met: refs >= minReferrals },
    { label: 'TRON (TRC20) payout address set', met: !!user?.payoutAddress },
  ];

  return (
    <div className="space-y-6 animate-in">
      <div>
        <h1 className="text-2xl font-bold text-white">
          Good {new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening'},{' '}
          <span className="text-brand-400">{user?.fullName?.split(' ')[0]}</span> 👋
        </h1>
        <p className="text-slate-400 text-sm mt-1">Your wallet is held in USDT</p>
      </div>

      {!user?.isPaid && <CryptoPaymentCard fee={config?.registrationFee} onPaid={refresh} />}

      {/* Wallet */}
      <div className="card">
        <p className="text-slate-400 text-xs flex items-center gap-2"><Wallet className="w-4 h-4 text-brand-400" /> Available balance</p>
        <div className="mt-1"><Money amount={wallet?.balance} size="xl" /></div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-5 pt-5 border-t border-slate-700/60">
          <div><p className="text-xs text-slate-400 mb-1 flex items-center gap-1"><TrendingUp className="w-3 h-3" /> Total earned</p><Money amount={wallet?.totalEarned} /></div>
          <div><p className="text-xs text-slate-400 mb-1 flex items-center gap-1"><CheckCircle className="w-3 h-3" /> Total withdrawn</p><Money amount={wallet?.totalWithdrawn} /></div>
          <div><p className="text-xs text-slate-400 mb-1 flex items-center gap-1"><Clock className="w-3 h-3" /> Pending withdrawals{wallet?.pendingWithdrawals?.count ? ` (${wallet.pendingWithdrawals.count})` : ''}</p><Money amount={wallet?.pendingWithdrawals} /></div>
          <div><p className="text-xs text-slate-400 mb-1 flex items-center gap-1"><Users className="w-3 h-3" /> Qualified referrals</p><span className="text-base font-bold text-white">{refs}</span></div>
        </div>
        <div className="grid sm:grid-cols-2 gap-4 mt-5 pt-5 border-t border-slate-700/60">
          <div className="p-3 rounded-lg bg-dark-800"><p className="text-xs text-slate-400 mb-1">Level 1 earnings (direct)</p><Money amount={wallet?.level1Earnings} /></div>
          <div className="p-3 rounded-lg bg-dark-800"><p className="text-xs text-slate-400 mb-1">Level 2 earnings (indirect)</p><Money amount={wallet?.level2Earnings} /></div>
        </div>
        {wallet?.hasLegacyKesHistory && (
          <p className="mt-4 text-xs text-yellow-400">Some older entries below were recorded in KES under the previous system and are shown as KES. They have not been converted.</p>
        )}
        <div className="mt-4"><FxNote fx={wallet?.fx} /></div>
      </div>

      {user?.isPaid && (
        <div className="card">
          <h2 className="font-semibold text-white mb-4 flex items-center gap-2"><ExternalLink className="w-4 h-4 text-brand-400" /> Your Referral Link</h2>
          <div className="flex gap-2">
            <input readOnly value={referralLink} className="input font-mono text-sm flex-1 text-brand-300 min-w-0" />
            <button onClick={copyLink} className={`btn-primary px-4 py-3 transition-all ${copied ? 'bg-emerald-600' : ''}`}>
              {copied ? <CheckCircle className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            </button>
          </div>
          <div className="text-slate-400 text-xs mt-3 flex flex-wrap gap-x-6 gap-y-2">
            <span className="flex items-center gap-2">Level 1: <Money amount={config?.level1Reward} size="sm" /></span>
            <span className="flex items-center gap-2">Level 2: <Money amount={config?.level2Reward} size="sm" /></span>
          </div>
        </div>
      )}

      <div className="card">
        <h2 className="font-semibold text-white mb-4">Withdrawal Eligibility</h2>
        <div className="space-y-3">
          {eligibility.map((r) => (
            <div key={r.label} className="flex items-center gap-3">
              <div className={`w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 ${r.met ? 'bg-brand-500/20' : 'bg-slate-700'}`}>
                {r.met ? <CheckCircle className="w-3 h-3 text-brand-400" /> : <span className="w-1.5 h-1.5 bg-slate-500 rounded-full" />}
              </div>
              <span className={`text-sm ${r.met ? 'text-brand-300' : 'text-slate-400'}`}>{r.label}</span>
            </div>
          ))}
          <div className="text-sm text-slate-400 flex items-center gap-2 flex-wrap">
            Minimum withdrawal: {config?.minWithdrawal ? <Money amount={config.minWithdrawal} size="sm" /> : <span className="text-yellow-400">not yet announced</span>}
          </div>
        </div>
        <a href="/withdraw" className="btn-primary mt-4 w-fit text-sm py-2.5 px-5"><ArrowDownCircle className="w-4 h-4" /> Go to withdrawals</a>
      </div>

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
                  {tx.currency === 'USDT'
                    ? <Money amount={tx.amount} sign={tx.amount.negative ? '-' : '+'} />
                    : <span className="text-sm font-bold text-slate-300">{tx.amount.negative ? '-' : '+'}KES {tx.amount.usdt} <span className="text-xs text-slate-500">(legacy)</span></span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
