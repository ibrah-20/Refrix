'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import useAuthStore from '../../lib/store';
import { authAPI } from '../../lib/api';
import Sidebar from '../../components/Sidebar';

export default function DashboardLayout({ children }) {
  const router = useRouter();
  const { user, token, isLoading, hydrate, setUser } = useAuthStore();
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    hydrate();
  }, []);

  useEffect(() => {
    if (isLoading) return;
    if (!token) {
      router.replace('/auth/login');
      return;
    }
    let alive = true;
    authAPI
      .getMe()
      .then(({ data }) => {
        if (!alive) return;
        const fresh = data.user;
        setUser(fresh);
        if (fresh.role !== 'admin' && (fresh.accountStatus !== 'active' || !fresh.isPaid)) {
          router.replace('/payment');
        } else {
          setChecked(true);
        }
      })
      .catch(() => {
        if (!alive) return;
        if (user && user.role !== 'admin' && (user.accountStatus !== 'active' || !user.isPaid)) {
          router.replace('/payment');
        } else {
          setChecked(true);
        }
      });
    return () => {
      alive = false;
    };
  }, [isLoading, token]);

  const isActivated = user?.role === 'admin' || (user?.accountStatus === 'active' && !!user?.isPaid);

  if (isLoading || !token || !checked || !isActivated) {
    return (
      <div className="min-h-screen bg-dark-950 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
          <p className="text-slate-400 text-sm">Loading...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-dark-950">
      <Sidebar />
      <main className="flex-1 lg:overflow-auto pt-16 lg:pt-0">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8">
          {children}
        </div>
      </main>
    </div>
  );
}
