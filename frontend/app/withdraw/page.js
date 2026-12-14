'use client';
import { useState, useEffect, useCallback } from 'react';
import { Shield } from 'lucide-react';
import { adminAPI } from '../../lib/api';
import useAuthStore from '../../lib/store';
import WithdrawalWalletSection from '../../components/WithdrawalWalletSection';
import Money from '../../components/Money';

export default function WithdrawPage() {
  const { user } = useAuthStore();
  const [adminStats, setAdminStats] = useState(null);
  const isAdmin = user?.role === 'admin';

  const loadAdminStats = useCallback(() => {
    if (isAdmin) {
      adminAPI.dashboard().then(({ data }) => setAdminStats(data.stats || null)).catch(() => {});
    }
  }, [isAdmin]);

  useEffect(() => {
    loadAdminStats();
  }, [loadAdminStats]);

  return (
    <div className="space-y-6 animate-in">
      <div>
        <h1 className="text-2xl font-bold text-white flex items-center gap-2">
          {isAdmin && <Shield className="w-6 h-6 text-brand-400" />}
          {isAdmin ? 'Admin Business Withdrawal' : 'Withdraw Funds (USDT TRC20)'}
        </h1>
        <p className="text-slate-400 text-sm mt-1">
          Minimum withdrawal is 15.00 USDT on the TRON (TRC20) network.
        </p>
      </div>

      {isAdmin && adminStats && (
        <div className="card grid sm:grid-cols-2 gap-4">
          <div>
            <p className="text-xs text-slate-400">Admin Referral Wallet</p>
            <Money amount={adminStats.adminReferralWalletBalance} size="md" />
          </div>
          <div>
            <p className="text-xs text-slate-400">Company Revenue Balance</p>
            <Money amount={adminStats.companyRevenueBalance} size="md" />
          </div>
        </div>
      )}

      <WithdrawalWalletSection adminStats={adminStats} onUpdated={loadAdminStats} />
    </div>
  );
}
