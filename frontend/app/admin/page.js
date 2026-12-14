'use client';
import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import {
  Users, DollarSign, AlertTriangle, Clock, CheckCircle, XCircle,
  Ban, UserCheck, TrendingUp, Shield, Search, RefreshCw, Copy, Check, Share2, Wallet, PieChart, ArrowUpRight, Settings
} from 'lucide-react';
import { adminAPI } from '../../lib/api';
import Money, { FxNote } from '../../components/Money';
import clsx from 'clsx';

export default function AdminPage() {
  const [stats, setStats] = useState(null);
  const [users, setUsers] = useState([]);
  const [withdrawals, setWithdrawals] = useState([]);
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [statsRes, usersRes, wRes] = await Promise.all([
        adminAPI.dashboard(),
        adminAPI.users({ search }),
        adminAPI.withdrawals('pending'),
      ]);
      setStats(statsRes.data.stats);
      setUsers(usersRes.data.users);
      setWithdrawals(wRes.data.withdrawals);
    } catch (err) {
      toast.error('Failed to load admin data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadData(); }, []);

  const copyReferralLink = () => {
    const link = stats?.adminPersonal?.referralLink;
    if (!link) return;
    navigator.clipboard.writeText(link);
    setCopiedLink(true);
    toast.success('Admin referral link copied to clipboard!');
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleBan = async (userId) => {
    const reason = prompt('Ban reason:');
    if (!reason) return;
    try {
      await adminAPI.banUser(userId, reason);
      toast.success('User banned.');
      loadData();
    } catch { toast.error('Failed.'); }
  };

  const handleUnban = async (userId) => {
    try {
      await adminAPI.unbanUser(userId);
      toast.success('User unbanned.');
      loadData();
    } catch { toast.error('Failed.'); }
  };

  const handleApproveWithdrawal = async (id) => {
    const txHash = prompt('Enter the TRON transaction hash (64 hex chars) of the USDT payout you sent:');
    if (!txHash) return;
    try {
      await adminAPI.approveWithdrawal(id, txHash.trim());
      toast.success('Withdrawal marked as sent.');
      loadData();
    } catch (err) { toast.error(err.response?.data?.message || 'Failed.'); }
  };

  const handleRejectWithdrawal = async (id) => {
    const reason = prompt('Rejection reason:');
    if (!reason) return;
    try {
      await adminAPI.rejectWithdrawal(id, reason);
      toast.success('Withdrawal rejected. Amount refunded.');
      loadData();
    } catch { toast.error('Failed.'); }
  };

  const tabs = [
    { id: 'overview', label: 'Overview', icon: TrendingUp },
    { id: 'users', label: 'Users', icon: Users },
    { id: 'withdrawals', label: `Withdrawals ${withdrawals.length ? `(${withdrawals.length})` : ''}`, icon: DollarSign },
    { id: 'fraud', label: 'Fraud Flags', icon: Shield },
    { id: 'suspicious', label: 'Suspicious', icon: AlertTriangle },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="space-y-6 animate-in">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2">
            <Shield className="w-6 h-6 text-brand-400" />
            Admin Panel
          </h1>
          <p className="text-slate-400 text-sm mt-1">Manage users, company revenue, admin referrals and withdrawals</p>
        </div>
        <button onClick={loadData} className="btn-secondary text-sm py-2 px-4">
          <RefreshCw className={clsx('w-4 h-4', loading && 'animate-spin')} />
          Refresh
        </button>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 overflow-x-auto border-b border-slate-800 pb-0">
        {tabs.map((tab) => (
          <button key={tab.id} onClick={() => setActiveTab(tab.id)}
            className={clsx(
              'flex items-center gap-2 px-4 py-3 text-sm font-medium whitespace-nowrap border-b-2 -mb-px transition-colors',
              activeTab === tab.id
                ? 'border-brand-500 text-brand-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            )}>
            <tab.icon className="w-4 h-4" />
            {tab.label}
          </button>
        ))}
      </div>

      {/* Overview */}
      {activeTab === 'overview' && stats && (
        <div className="space-y-6">

          {stats.includesSimulatedPayments && (
            <div className="p-3 rounded-lg bg-purple-500/10 border border-purple-500/30 text-purple-300 text-xs">Figures include SIMULATED demo payments. They are not real funds.</div>
          )}
          <FxNote fx={stats.fx} />
          {/* Banner: Total Business Funds */}
          <div className="p-6 bg-gradient-to-r from-emerald-950/60 via-dark-800 to-brand-950/40 border border-emerald-500/30 rounded-2xl shadow-xl">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <span className="text-xs font-semibold uppercase tracking-wider text-emerald-400 bg-emerald-500/10 px-3 py-1 rounded-full border border-emerald-500/20">
                  Total Business Funds Available
                </span>
                <h2 className="text-4xl font-extrabold text-white mt-2">
                  <Money amount={stats.totalBusinessFunds} size="lg" />
                </h2>
                <p className="text-slate-400 text-sm mt-1">
                  Authorized Admin Withdrawable Funds = Admin Referral Wallet ({stats.adminReferralWalletBalance?.usdt} USDT) + Company Revenue Balance ({stats.companyRevenueBalance?.usdt} USDT)
                </p>
              </div>
              <div className="flex items-center gap-3">
                <a href="/withdraw" className="btn-primary text-sm px-5 py-2.5 flex items-center gap-2">
                  <Wallet className="w-4 h-4" />
                  Withdraw Funds
                </a>
              </div>
            </div>
          </div>

          {/* Section 1: Company Revenue Accounting */}
          <div className="card space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                <PieChart className="w-5 h-5 text-emerald-400" />
                Refrix Company Revenue Accounting
              </h2>
              <span className="text-xs text-slate-400">Registration fees collected minus referral commissions paid (USDT ledger)</span>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-4 bg-dark-800 rounded-xl border border-slate-700/60">
                <p className="text-xs text-slate-400 mb-1">Gross Registration Revenue</p>
                <p className="text-xl font-bold text-white"><Money amount={stats.grossRevenue} size="lg" /></p>
                <p className="text-xs text-slate-500 mt-1">{stats.successfulRegistrations || 0} paid registrations (USDT TRC20)</p>
              </div>

              <div className="p-4 bg-dark-800 rounded-xl border border-slate-700/60">
                <p className="text-xs text-slate-400 mb-1">Level 1 Commissions Paid</p>
                <p className="text-xl font-bold text-amber-400"><Money amount={stats.totalLevel1Commissions} size="lg" /></p>
                <p className="text-xs text-slate-500 mt-1">Direct referrals (fixed USDT reward)</p>
              </div>

              <div className="p-4 bg-dark-800 rounded-xl border border-slate-700/60">
                <p className="text-xs text-slate-400 mb-1">Level 2 Commissions Paid</p>
                <p className="text-xl font-bold text-blue-400"><Money amount={stats.totalLevel2Commissions} size="lg" /></p>
                <p className="text-xs text-slate-500 mt-1">Indirect referrals (fixed USDT reward)</p>
              </div>

              <div className="p-4 bg-emerald-500/10 rounded-xl border border-emerald-500/30">
                <p className="text-xs text-emerald-400 font-medium mb-1">Company Revenue Balance</p>
                <p className="text-xl font-bold text-emerald-400"><Money amount={stats.companyRevenueBalance} size="lg" /></p>
                <p className="text-xs text-slate-400 mt-1">
                  Generated: {stats.companyRevenueGenerated?.usdt} USDT | Withdrawn: {stats.companyRevenueWithdrawn?.usdt} USDT
                </p>
              </div>
            </div>
          </div>

          {/* Section 2: Admin Personal Referral & Wallet Account */}
          <div className="card space-y-4 border border-brand-500/30">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <Share2 className="w-5 h-5 text-brand-400" />
                  Admin Personal Referral Account
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">Admin earns the same USDT Level 1 / Level 2 rewards as any valid referrer</p>
              </div>

              {/* Referral Link & Code Box */}
              {stats.adminPersonal?.referralCode && (
                <div className="flex items-center gap-2 bg-dark-800 p-2 rounded-xl border border-slate-700">
                  <span className="font-mono text-xs font-bold bg-brand-500/20 text-brand-400 px-2.5 py-1 rounded">
                    Code: {stats.adminPersonal.referralCode}
                  </span>
                  <button onClick={copyReferralLink} className="btn-primary text-xs py-1 px-3 flex items-center gap-1.5">
                    {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedLink ? 'Copied!' : 'Copy Admin Link'}
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-4 bg-dark-800 rounded-xl border border-slate-700/60">
                <p className="text-xs text-slate-400 mb-1">Admin Referral Wallet Balance</p>
                <p className="text-xl font-bold text-brand-400"><Money amount={stats.adminReferralWalletBalance} size="lg" /></p>
                <p className="text-xs text-slate-500 mt-1">Available referral earnings</p>
              </div>

              <div className="p-4 bg-dark-800 rounded-xl border border-slate-700/60">
                <p className="text-xs text-slate-400 mb-1">Total Admin Referral Earned</p>
                <p className="text-xl font-bold text-white"><Money amount={stats.adminReferralEarnings} size="lg" /></p>
                <p className="text-xs text-slate-500 mt-1">Lifetime referral earnings</p>
              </div>

              <div className="p-4 bg-dark-800 rounded-xl border border-slate-700/60">
                <p className="text-xs text-slate-400 mb-1">Qualified Referrals</p>
                <p className="text-xl font-bold text-white">{stats.adminPersonal?.qualifiedReferralsCount || 0}</p>
                <p className="text-xs text-slate-500 mt-1">Paid members referred by Admin</p>
              </div>

              <div className="p-4 bg-dark-800 rounded-xl border border-slate-700/60">
                <p className="text-xs text-slate-400 mb-1">Pending Referrals</p>
                <p className="text-xl font-bold text-yellow-400">{stats.adminPersonal?.pendingReferralsCount || 0}</p>
                <p className="text-xs text-slate-500 mt-1">Awaiting registration payment</p>
              </div>
            </div>
          </div>

          {/* Section 3: Platform Overview Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Total Users', value: stats.totalUsers, icon: Users, color: 'text-blue-400', bg: 'bg-blue-500/10' },
              { label: 'Paid Users', value: stats.paidUsers, icon: CheckCircle, color: 'text-brand-400', bg: 'bg-brand-500/10' },
              { label: 'Pending Withdrawals', value: stats.pendingWithdrawals, icon: Clock, color: 'text-yellow-400', bg: 'bg-yellow-500/10' },
              { label: 'Suspicious Accounts', value: stats.suspiciousAccounts, icon: AlertTriangle, color: 'text-red-400', bg: 'bg-red-500/10' },
            ].map((s) => (
              <div key={s.label} className="card-hover">
                <div className={`w-10 h-10 ${s.bg} rounded-lg flex items-center justify-center mb-3`}>
                  <s.icon className={`w-5 h-5 ${s.color}`} />
                </div>
                <p className="text-2xl font-bold text-white">{s.value}</p>
                <p className="text-slate-400 text-xs mt-1">{s.label}</p>
              </div>
            ))}
          </div>

          {/* Recent transactions */}
          <div className="card">
            <h2 className="font-semibold text-white mb-4">Recent Registrations</h2>
            <div className="space-y-2">
              {stats.recentTransactions?.map((tx) => (
                <div key={tx._id} className="flex items-center justify-between p-3 bg-dark-800 rounded-lg">
                  <div>
                    <p className="text-sm text-white">{tx.user?.fullName}</p>
                    <p className="text-xs text-slate-500">{tx.user?.phone}</p>
                  </div>
                  <div className="text-right">
                    <div className="text-sm font-bold text-brand-400">
                      {tx.currency === 'KES'
                        ? <span className="text-slate-300">KES {tx.amount?.usdt} <span className="text-xs text-slate-500">(legacy)</span></span>
                        : <Money amount={tx.amount} size="sm" />}
                    </div>
                    <span className={clsx('text-xs', tx.status === 'completed' ? 'text-brand-400' : tx.status === 'pending' ? 'text-yellow-400' : 'text-red-400')}>
                      {tx.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Users */}
      {activeTab === 'users' && (
        <div className="space-y-4">
          <div className="flex gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input className="input pl-9" placeholder="Search by name, email, or phone..."
                value={search} onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadData()} />
            </div>
            <button onClick={loadData} className="btn-primary px-5 py-3 text-sm">Search</button>
          </div>
          <div className="card overflow-hidden p-0">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-slate-800">
                    <th className="text-xs text-slate-500 font-medium px-6 py-4 text-left">User</th>
                    <th className="text-xs text-slate-500 font-medium px-4 py-4 text-left">Payout address (TRC20)</th>
                    <th className="text-xs text-slate-500 font-medium px-4 py-4 text-left">Status</th>
                    <th className="text-xs text-slate-500 font-medium px-4 py-4 text-left">Balance</th>
                    <th className="text-xs text-slate-500 font-medium px-4 py-4 text-left">Referrals</th>
                    <th className="text-xs text-slate-500 font-medium px-4 py-4 text-left">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u._id} className="border-b border-slate-800/50 hover:bg-dark-800/40">
                      <td className="px-6 py-4">
                        <p className="text-sm text-white">{u.fullName}</p>
                        <p className="text-xs text-slate-500">{u.email} · {u.phone}</p>
                      </td>
                      <td className="px-4 py-4 text-xs text-slate-300 font-mono">
                        {u.payoutAddress ? <span className="break-all">{u.payoutAddress}</span> : <span className="text-slate-500">Not set</span>}
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex flex-col gap-1">
                          {u.isBanned && <span className="badge-red">Banned</span>}
                          {u.isSuspicious && <span className="badge-yellow">Suspicious</span>}
                          {u.isPaid && !u.isBanned && <span className="badge-green">Active</span>}
                          {!u.isPaid && !u.isBanned && <span className="text-xs text-slate-500">Unpaid</span>}
                        </div>
                      </td>
                      <td className="px-4 py-4 text-sm font-semibold text-brand-400">
                        <Money amount={u.walletBalance} size="sm" />
                      </td>
                      <td className="px-4 py-4 text-sm text-slate-300">{u.qualifiedReferralsCount || 0}</td>
                      <td className="px-4 py-4">
                        {u.isBanned ? (
                          <button onClick={() => handleUnban(u._id)}
                            className="flex items-center gap-1.5 text-xs text-brand-400 hover:text-brand-300 font-medium">
                            <UserCheck className="w-3.5 h-3.5" /> Unban
                          </button>
                        ) : (
                          <button onClick={() => handleBan(u._id)}
                            className="flex items-center gap-1.5 text-xs text-red-400 hover:text-red-300 font-medium">
                            <Ban className="w-3.5 h-3.5" /> Ban
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!users.length && (
                <div className="py-12 text-center text-slate-400">No users found</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Withdrawals */}
      {activeTab === 'withdrawals' && (
        <div className="card overflow-hidden p-0">
          {!withdrawals.length ? (
            <div className="py-16 text-center">
              <CheckCircle className="w-12 h-12 text-slate-700 mx-auto mb-3" />
              <p className="text-slate-400">No pending withdrawals</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-slate-800">
                    <th className="text-xs text-slate-500 font-medium px-6 py-4 text-left">User</th>
                    <th className="text-xs text-slate-500 font-medium px-4 py-4 text-left">Amount</th>
                    <th className="text-xs text-slate-500 font-medium px-4 py-4 text-left">Payout address (TRC20)</th>
                    <th className="text-xs text-slate-500 font-medium px-4 py-4 text-left">Requested</th>
                    <th className="text-xs text-slate-500 font-medium px-4 py-4 text-left">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {withdrawals.map((w) => (
                    <tr key={w._id} className="border-b border-slate-800/50 hover:bg-dark-800/40">
                      <td className="px-6 py-4">
                        <p className="text-sm text-white">{w.user?.fullName}</p>
                        <p className="text-xs text-slate-500">{w.user?.email}</p>
                      </td>
                      <td className="px-4 py-4 text-sm font-bold text-brand-400">
                        {w.currency === 'KES'
                          ? <span className="text-slate-300">KES {w.amount?.usdt} <span className="text-xs text-slate-500">(legacy)</span></span>
                          : <Money amount={w.amount} size="sm" />}
                      </td>
                      <td className="px-4 py-4 text-sm font-mono text-slate-300">{w.payoutAddress ? <span className="break-all">{w.payoutAddress}</span> : (w.phoneNumber || '—')}</td>
                      <td className="px-4 py-4 text-xs text-slate-500">
                        {new Date(w.createdAt).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex gap-2">
                          <button onClick={() => handleApproveWithdrawal(w._id)}
                            className="flex items-center gap-1.5 text-xs bg-brand-500/10 text-brand-400 border border-brand-500/20 px-3 py-1.5 rounded-lg hover:bg-brand-500/20 transition-colors">
                            <CheckCircle className="w-3.5 h-3.5" /> Approve
                          </button>
                          <button onClick={() => handleRejectWithdrawal(w._id)}
                            className="btn-danger text-xs py-1.5 px-3">
                            <XCircle className="w-3.5 h-3.5" /> Reject
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Fraud Flags */}
      {activeTab === 'fraud' && (
        <FraudFlagsTab />
      )}

      {/* Suspicious */}
      {activeTab === 'suspicious' && (
        <SuspiciousTab />
      )}

      {/* Settings */}
      {activeTab === 'settings' && (
        <SettingsTab />
      )}
    </div>
  );
}

function SuspiciousTab() {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    adminAPI.users({ status: 'suspicious' })
      .then(({ data }) => setData(data.users || []))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="card overflow-hidden p-0">
      {loading ? (
        <div className="flex justify-center py-12">
          <div className="w-6 h-6 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
        </div>
      ) : !data.length ? (
        <div className="py-16 text-center">
          <Shield className="w-12 h-12 text-slate-700 mx-auto mb-3" />
          <p className="text-slate-400">No suspicious accounts</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-800">
                <th className="text-xs text-slate-500 font-medium px-6 py-4 text-left">User</th>
                <th className="text-xs text-slate-500 font-medium px-4 py-4 text-left">Reason</th>
                <th className="text-xs text-slate-500 font-medium px-4 py-4 text-left">IP</th>
                <th className="text-xs text-slate-500 font-medium px-4 py-4 text-left">Joined</th>
              </tr>
            </thead>
            <tbody>
              {data.map((u) => (
                <tr key={u._id} className="border-b border-slate-800/50">
                  <td className="px-6 py-4">
                    <p className="text-sm text-white">{u.fullName}</p>
                    <p className="text-xs text-slate-500">{u.email}</p>
                  </td>
                  <td className="px-4 py-4">
                    <span className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 px-2.5 py-1 rounded-full">
                      {u.suspiciousReason || 'Flagged'}
                    </span>
                  </td>
                  <td className="px-4 py-4 text-xs font-mono text-slate-400">{u.registrationIP || '—'}</td>
                  <td className="px-4 py-4 text-xs text-slate-500">{new Date(u.createdAt).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function FraudFlagsTab() {
  const [flags, setFlags] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadFlags = async () => {
    setLoading(true);
    try {
      const { data } = await adminAPI.fraudFlags();
      setFlags(data.flags || []);
    } catch {
      toast.error('Failed to load fraud flags.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadFlags(); }, []);

  const handleUpdateStatus = async (flagId, newStatus) => {
    const note = prompt(`Enter note for status update to '${newStatus}' (optional):`);
    try {
      await adminAPI.updateFraudFlagStatus(flagId, newStatus, note);
      toast.success(`Fraud flag updated to ${newStatus}.`);
      loadFlags();
    } catch {
      toast.error('Failed to update status.');
    }
  };

  return (
    <div className="card overflow-hidden p-0">
      {loading ? (
        <div className="flex justify-center py-12">
          <div className="w-6 h-6 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
        </div>
      ) : !flags.length ? (
        <div className="py-16 text-center">
          <Shield className="w-12 h-12 text-slate-700 mx-auto mb-3" />
          <p className="text-slate-400">No fraud flags found</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-800">
                <th className="text-xs text-slate-500 font-medium px-6 py-4 text-left">User</th>
                <th className="text-xs text-slate-500 font-medium px-4 py-4 text-left">Type</th>
                <th className="text-xs text-slate-500 font-medium px-4 py-4 text-left">Description</th>
                <th className="text-xs text-slate-500 font-medium px-4 py-4 text-left">Risk Status</th>
                <th className="text-xs text-slate-500 font-medium px-4 py-4 text-left">Actions</th>
              </tr>
            </thead>
            <tbody>
              {flags.map((f) => (
                <tr key={f._id} className="border-b border-slate-800/50">
                  <td className="px-6 py-4">
                    <p className="text-sm text-white">{f.user?.fullName}</p>
                    <p className="text-xs text-slate-500">{f.user?.email}</p>
                  </td>
                  <td className="px-4 py-4 text-xs font-mono text-slate-300">{f.type}</td>
                  <td className="px-4 py-4 text-xs text-slate-400">{f.description}</td>
                  <td className="px-4 py-4">
                    <span className={clsx(
                      'text-xs px-2.5 py-1 rounded-full font-medium',
                      f.riskStatus === 'resolved' || f.riskStatus === 'cleared' ? 'bg-brand-500/10 text-brand-400 border border-brand-500/20' : 'bg-yellow-500/10 text-yellow-400 border border-yellow-500/20'
                    )}>
                      {f.riskStatus}
                    </span>
                  </td>
                  <td className="px-4 py-4">
                    <div className="flex gap-2">
                      <button onClick={() => handleUpdateStatus(f._id, 'resolved')}
                        className="text-xs bg-brand-500/10 text-brand-400 border border-brand-500/20 px-2.5 py-1 rounded-lg hover:bg-brand-500/20">
                        Resolve
                      </button>
                      <button onClick={() => handleUpdateStatus(f._id, 'dismissed')}
                        className="text-xs bg-slate-800 text-slate-400 border border-slate-700 px-2.5 py-1 rounded-lg hover:bg-slate-700">
                        Dismiss
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function SettingsTab() {
  const [form, setForm] = useState(null);
  const [meta, setMeta] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = () => {
    setLoading(true);
    adminAPI.getSettings()
      .then(({ data }) => {
        const s = data.settings;
        setMeta(s);
        setForm({
          usdtEntryAmount: s.usdtEntryAmount ?? '',
          usdtLevel1Reward: s.usdtLevel1Reward ?? '',
          usdtLevel2Reward: s.usdtLevel2Reward ?? '',
          usdtMinWithdrawal: s.usdtMinWithdrawal ?? '',
          usdtWithdrawalFee: s.usdtWithdrawalFee ?? '',
          usdtMinWithdrawalBalance: s.usdtMinWithdrawalBalance ?? '',
          usdtMaxDailyWithdrawal: s.usdtMaxDailyWithdrawal ?? '',
          minQualifiedReferrals: String(s.minQualifiedReferrals ?? 3),
          maxWithdrawalsPerDay: String(s.maxWithdrawalsPerDay ?? 3),
          cryptoPaymentExpiryMinutes: String(s.cryptoPaymentExpiryMinutes ?? 30),
          cryptoConfirmationRequirement: String(s.cryptoConfirmationRequirement ?? 19),
          fxCacheTtlSeconds: String(s.fxCacheTtlSeconds ?? 300),
        });
      })
      .catch(() => toast.error('Failed to load settings.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        usdtEntryAmount: form.usdtEntryAmount,
        usdtLevel1Reward: form.usdtLevel1Reward,
        usdtLevel2Reward: form.usdtLevel2Reward,
        usdtMinWithdrawal: form.usdtMinWithdrawal === '' ? null : form.usdtMinWithdrawal,
        usdtWithdrawalFee: form.usdtWithdrawalFee === '' ? null : form.usdtWithdrawalFee,
        usdtMinWithdrawalBalance: form.usdtMinWithdrawalBalance === '' ? null : form.usdtMinWithdrawalBalance,
        usdtMaxDailyWithdrawal: form.usdtMaxDailyWithdrawal === '' ? null : form.usdtMaxDailyWithdrawal,
        minQualifiedReferrals: parseInt(form.minQualifiedReferrals, 10),
        maxWithdrawalsPerDay: parseInt(form.maxWithdrawalsPerDay, 10),
        cryptoPaymentExpiryMinutes: parseInt(form.cryptoPaymentExpiryMinutes, 10),
        cryptoConfirmationRequirement: parseInt(form.cryptoConfirmationRequirement, 10),
        fxCacheTtlSeconds: parseInt(form.fxCacheTtlSeconds, 10),
      };
      const { data } = await adminAPI.updateSettings(payload);
      setMeta(data.settings);
      toast.success('USDT settings saved.');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  if (loading || !form) {
    return (
      <div className="flex justify-center py-12">
        <div className="w-6 h-6 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="card space-y-4">
        <div>
          <h2 className="font-semibold text-white">Confirmed USDT Financial Settings</h2>
          <p className="text-xs text-slate-400 mt-1">
            Accounting currency: <span className="text-brand-400 font-semibold">{meta.accountingCurrency}</span> · Display currency: {meta.displayCurrency} (approximate only)
          </p>
        </div>

        {!meta.usdtMinWithdrawal && (
          <div className="p-3 rounded-lg bg-yellow-500/10 border border-yellow-500/30 text-yellow-300 text-xs">
            <strong>Minimum withdrawal (USDT) is not configured yet.</strong> User withdrawals stay disabled until you set an approved USDT minimum below.
            {meta.legacyMinWithdrawal && (
              <span className="block text-yellow-400/80 mt-1">
                Read-only legacy KES values from the previous rail: min withdrawal = KES {meta.legacyMinWithdrawal}, min balance = KES {meta.legacyMinWithdrawalBalance}. Do not reuse KES numbers as USDT.
              </span>
            )}
          </div>
        )}

        <div className="grid sm:grid-cols-3 gap-4">
          <div>
            <label className="label">Registration Fee (USDT)</label>
            <input className="input font-mono" value={form.usdtEntryAmount}
              onChange={(e) => setForm({ ...form, usdtEntryAmount: e.target.value })} required />
          </div>
          <div>
            <label className="label">Level 1 Bonus (USDT)</label>
            <input className="input font-mono" value={form.usdtLevel1Reward}
              onChange={(e) => setForm({ ...form, usdtLevel1Reward: e.target.value })} required />
          </div>
          <div>
            <label className="label">Level 2 Bonus (USDT)</label>
            <input className="input font-mono" value={form.usdtLevel2Reward}
              onChange={(e) => setForm({ ...form, usdtLevel2Reward: e.target.value })} required />
          </div>
        </div>
      </div>

      <div className="card space-y-4">
        <h2 className="font-semibold text-white">Withdrawal Limits (USDT)</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="label">Min Withdrawal (USDT)</label>
            <input className="input font-mono" placeholder="Unset (owner approval needed)" value={form.usdtMinWithdrawal}
              onChange={(e) => setForm({ ...form, usdtMinWithdrawal: e.target.value })} />
          </div>
          <div>
            <label className="label">Network / Withdrawal Fee (USDT)</label>
            <input className="input font-mono" placeholder="Optional" value={form.usdtWithdrawalFee}
              onChange={(e) => setForm({ ...form, usdtWithdrawalFee: e.target.value })} />
          </div>
          <div>
            <label className="label">Min Wallet Balance (USDT)</label>
            <input className="input font-mono" placeholder="Optional" value={form.usdtMinWithdrawalBalance}
              onChange={(e) => setForm({ ...form, usdtMinWithdrawalBalance: e.target.value })} />
          </div>
          <div>
            <label className="label">Max Daily Withdrawal (USDT)</label>
            <input className="input font-mono" placeholder="Optional" value={form.usdtMaxDailyWithdrawal}
              onChange={(e) => setForm({ ...form, usdtMaxDailyWithdrawal: e.target.value })} />
          </div>
          <div>
            <label className="label">Min Qualified Referrals</label>
            <input type="number" min="0" className="input" value={form.minQualifiedReferrals}
              onChange={(e) => setForm({ ...form, minQualifiedReferrals: e.target.value })} />
          </div>
          <div>
            <label className="label">Max Withdrawals / 24h</label>
            <input type="number" min="1" className="input" value={form.maxWithdrawalsPerDay}
              onChange={(e) => setForm({ ...form, maxWithdrawalsPerDay: e.target.value })} />
          </div>
        </div>
      </div>

      <div className="card space-y-4">
        <h2 className="font-semibold text-white">Crypto &amp; Exchange-Rate Cache</h2>
        <div className="grid sm:grid-cols-3 gap-4">
          <div>
            <label className="label">Payment Expiry (minutes)</label>
            <input type="number" min="5" className="input" value={form.cryptoPaymentExpiryMinutes}
              onChange={(e) => setForm({ ...form, cryptoPaymentExpiryMinutes: e.target.value })} />
          </div>
          <div>
            <label className="label">Required Confirmations</label>
            <input type="number" min="1" className="input" value={form.cryptoConfirmationRequirement}
              onChange={(e) => setForm({ ...form, cryptoConfirmationRequirement: e.target.value })} />
          </div>
          <div>
            <label className="label">FX Cache TTL (seconds)</label>
            <input type="number" min="30" className="input" value={form.fxCacheTtlSeconds}
              onChange={(e) => setForm({ ...form, fxCacheTtlSeconds: e.target.value })} />
          </div>
        </div>
        <div className="p-3 rounded-lg bg-dark-800 text-xs text-slate-400 space-y-1">
          <div>
            Current KES/USDT rate:{' '}
            {meta.fx
              ? <span className="text-white font-semibold">1 USDT ≈ KES {meta.fx.kesPerUsdt} ({meta.fx.source}, fetched {new Date(meta.fx.fetchedAt).toLocaleString()})</span>
              : <span className="text-yellow-400">Unavailable (set FX_RATE_URL on the backend)</span>}
          </div>
          {meta.fxRateKesPerUsdt && (
            <div>Persisted DB snapshot: 1 USDT = KES {meta.fxRateKesPerUsdt} ({meta.fxRateSource || 'unknown'})</div>
          )}
        </div>
      </div>

      <button type="submit" disabled={saving} className="btn-primary px-6 py-2.5 text-sm">
        {saving ? 'Saving…' : 'Save Settings'}
      </button>
    </form>
  );
}
