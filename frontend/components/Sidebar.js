'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  Users,
  Wallet,
  ArrowDownCircle,
  LogOut,
  Zap,
  Menu,
  X,
  Settings,
  CreditCard,
  Lock,
  Bell,
  LifeBuoy,
} from 'lucide-react';
import useAuthStore from '../lib/store';
import usePublicConfig from '../lib/useConfig';
import { useState } from 'react';
import clsx from 'clsx';

const memberNavItems = [
  { href: '/dashboard', icon: LayoutDashboard, label: 'Dashboard' },
  { href: '/referrals', icon: Users, label: 'My Referrals' },
  { href: '/withdraw', icon: ArrowDownCircle, label: 'Withdraw' },
];

export default function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuthStore();
  const config = usePublicConfig();
  const [mobileOpen, setMobileOpen] = useState(false);

  const isAdmin = user?.role === 'admin';
  const isActivated = isAdmin || (user?.accountStatus === 'active' && !!user?.isPaid);
  const usdtBal = Number(user?.walletBalance || 0);
  const kesRate = config?.fx?.kesPerUsdt ? Number(config.fx.kesPerUsdt) : null;
  const kesApprox = kesRate ? Math.round(usdtBal * kesRate) : null;

  const handleLogout = () => {
    logout();
    router.push('/auth/login');
  };

  const NavLinks = () => (
    <nav className="flex-1 space-y-1">
      {!isActivated && (
        <Link
          href="/payment"
          onClick={() => setMobileOpen(false)}
          className={clsx(
            'flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium transition-all duration-150',
            pathname === '/payment'
              ? 'bg-yellow-500/15 text-yellow-300 border border-yellow-500/30'
              : 'text-yellow-300/80 hover:text-yellow-200 hover:bg-yellow-500/10'
          )}
        >
          <CreditCard className="w-5 h-5 flex-shrink-0" />
          Activate Account
        </Link>
      )}

      {memberNavItems.map(({ href, icon: Icon, label }) =>
        isActivated ? (
          <Link
            key={href}
            href={href}
            onClick={() => setMobileOpen(false)}
            className={clsx(
              'flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium transition-all duration-150',
              pathname === href
                ? 'bg-brand-500/15 text-brand-400 border border-brand-500/20'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
            )}
          >
            <Icon className="w-5 h-5 flex-shrink-0" />
            {label}
          </Link>
        ) : (
          <div
            key={href}
            title="Complete payment verification to unlock"
            className="flex items-center justify-between gap-3 px-4 py-3 rounded-lg text-sm font-medium text-slate-600 cursor-not-allowed"
          >
            <span className="flex items-center gap-3">
              <Icon className="w-5 h-5 flex-shrink-0" />
              {label}
            </span>
            <Lock className="w-3.5 h-3.5" />
          </div>
        )
      )}

      {isAdmin && (
        <Link
          href="/admin"
          onClick={() => setMobileOpen(false)}
          className={clsx(
            'flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium transition-all duration-150',
            pathname.startsWith('/admin')
              ? 'bg-brand-500/15 text-brand-400 border border-brand-500/20'
              : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
          )}
        >
          <Settings className="w-5 h-5 flex-shrink-0" />
          Admin Panel
        </Link>
      )}

      <div className="pt-2 mt-2 border-t border-slate-800/80 space-y-1">
        <Link
          href="/notifications"
          onClick={() => setMobileOpen(false)}
          className={clsx(
            'flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium transition-all duration-150',
            pathname === '/notifications'
              ? 'bg-brand-500/15 text-brand-400 border border-brand-500/20'
              : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
          )}
        >
          <Bell className="w-5 h-5 flex-shrink-0" />
          Notifications
        </Link>

        <Link
          href="/support"
          onClick={() => setMobileOpen(false)}
          className={clsx(
            'flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium transition-all duration-150',
            pathname === '/support'
              ? 'bg-brand-500/15 text-brand-400 border border-brand-500/20'
              : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
          )}
        >
          <LifeBuoy className="w-5 h-5 flex-shrink-0" />
          Contact Support
        </Link>
      </div>
    </nav>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex flex-col w-64 bg-dark-900 border-r border-slate-800 min-h-screen p-4">
        <Link href="/" className="flex items-center gap-2 px-2 py-3 mb-6">
          <div className="w-8 h-8 bg-brand-500 rounded-lg flex items-center justify-center">
            <Zap className="w-4 h-4 text-white" />
          </div>
          <span className="text-lg font-bold text-white">
            Ref<span className="text-brand-400">rix</span>
          </span>
        </Link>

        {/* User card */}
        <div className="mb-6 p-3 bg-dark-800 rounded-xl border border-slate-700">
          <div className="w-10 h-10 bg-brand-500/20 rounded-full flex items-center justify-center mb-2">
            <span className="text-brand-400 font-bold text-sm">
              {user?.fullName?.charAt(0).toUpperCase()}
            </span>
          </div>
          <p className="text-white font-medium text-sm truncate">{user?.fullName}</p>
          <p className="text-slate-400 text-xs truncate">{user?.email}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {isActivated && user?.referralCode && (
              <span className="font-mono text-xs bg-dark-900 text-brand-400 border border-brand-500/20 px-2 py-0.5 rounded">
                {user.referralCode}
              </span>
            )}
            {isActivated ? (
              <span className="badge-green text-xs">Active</span>
            ) : (
              <span className="badge-yellow text-xs">Pending Payment</span>
            )}
          </div>
        </div>

        <NavLinks />

        <div className="mt-auto pt-4 border-t border-slate-800">
          <div className="flex items-center justify-between px-2 mb-3">
            <div>
              <p className="text-xs text-slate-500">Wallet</p>
              <p className="text-brand-400 font-bold">{usdtBal.toFixed(2)} USDT</p>
              {kesApprox !== null && (
                <p className="text-xs text-slate-400">≈ KES {kesApprox.toLocaleString()}</p>
              )}
            </div>
            <Wallet className="w-5 h-5 text-slate-500" />
          </div>
          <button
            onClick={handleLogout}
            className="flex items-center gap-3 px-4 py-3 rounded-lg text-sm text-slate-400 hover:text-red-400 hover:bg-red-500/5 w-full transition-colors"
          >
            <LogOut className="w-5 h-5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile top bar */}
      <div className="lg:hidden fixed top-0 left-0 right-0 z-50 bg-dark-900 border-b border-slate-800 px-4 py-3 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2">
          <div className="w-7 h-7 bg-brand-500 rounded-lg flex items-center justify-center">
            <Zap className="w-4 h-4 text-white" />
          </div>
          <span className="font-bold text-white">Refrix</span>
        </Link>
        <div className="flex items-center gap-3">
          <span className="text-brand-400 font-bold text-sm">{usdtBal.toFixed(2)} USDT</span>
          <button onClick={() => setMobileOpen(!mobileOpen)} className="text-slate-400 hover:text-white" aria-label="Toggle navigation menu">
            {mobileOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
        </div>
      </div>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-40 bg-black/60" onClick={() => setMobileOpen(false)}>
          <div
            className="absolute left-0 top-0 bottom-0 w-72 bg-dark-900 border-r border-slate-800 p-4 pt-16 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-6 mt-2 p-3 bg-dark-800 rounded-xl border border-slate-700">
              <p className="text-white font-medium text-sm">{user?.fullName}</p>
              <p className="text-slate-400 text-xs">{user?.email}</p>
              <div className="mt-2">
                {isActivated ? (
                  <span className="badge-green text-xs">Active</span>
                ) : (
                  <span className="badge-yellow text-xs">Pending Payment</span>
                )}
              </div>
            </div>
            <NavLinks />
            <button
              onClick={handleLogout}
              className="mt-auto flex items-center gap-3 px-4 py-3 rounded-lg text-sm text-slate-400 hover:text-red-400"
            >
              <LogOut className="w-5 h-5" />
              Sign Out
            </button>
          </div>
        </div>
      )}
    </>
  );
}
