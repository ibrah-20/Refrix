'use client';
import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Zap, CheckCircle, XCircle, ArrowRight } from 'lucide-react';
import { authAPI } from '../../../lib/api';
import useAuthStore from '../../../lib/store';
import { OFFICIAL_SUPPORT_EMAIL } from '../../../lib/constants';

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const token = (searchParams.get('token') || '').trim();
  const { user, setUser } = useAuthStore();

  const [status, setStatus] = useState('verifying'); // verifying | success | error
  const [message, setMessage] = useState('');
  const [verifiedUser, setVerifiedUser] = useState(null);
  const submittedTokenRef = useRef('');

  useEffect(() => {
    let alive = true;
    if (!token) {
      setStatus('error');
      setMessage('Missing email verification token. Please open the link from your verification email.');
      return;
    }

    if (submittedTokenRef.current === token) {
      return;
    }
    submittedTokenRef.current = token;

    authAPI
      .verifyEmail(token)
      .then(({ data }) => {
        if (!alive) return;
        setStatus('success');
        setMessage(data.message || 'Email address confirmed.');
        if (data.user) {
          setVerifiedUser(data.user);
          if (user && user.id === data.user.id) {
            setUser({ ...user, ...data.user, emailVerified: true });
          }
        }
      })
      .catch((err) => {
        if (!alive) return;
        setStatus('error');
        setMessage(
          err.response?.data?.message || 'This verification link is invalid or has expired.'
        );
      });

    return () => {
      alive = false;
    };
  }, [token]);

  const isActivated = verifiedUser ? (verifiedUser.role === 'admin' || (verifiedUser.accountStatus === 'active' && verifiedUser.isPaid)) : false;

  return (
    <div className="min-h-screen bg-dark-950 flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md animate-in">
        <div className="text-center mb-8">
          <Link href="/" className="inline-flex items-center gap-2 mb-6">
            <div className="w-9 h-9 bg-brand-500 rounded-xl flex items-center justify-center">
              <Zap className="w-5 h-5 text-white" />
            </div>
            <span className="text-2xl font-bold text-white">
              Ref<span className="text-brand-400">rix</span>
            </span>
          </Link>
          <h1 className="text-2xl font-bold text-white">Email Verification</h1>
        </div>

        <div className="card space-y-5 text-center">
          {status === 'verifying' && (
            <div className="py-8 flex flex-col items-center gap-3">
              <div className="w-8 h-8 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
              <p className="text-sm text-slate-400">Confirming your email address...</p>
            </div>
          )}

          {status === 'success' && (
            <div className="space-y-4">
              <div className="w-12 h-12 rounded-full bg-brand-500/15 border border-brand-500/30 flex items-center justify-center mx-auto">
                <CheckCircle className="w-6 h-6 text-brand-400" />
              </div>
              <h2 className="text-lg font-semibold text-white">Email Confirmed</h2>
              <p className="text-sm text-slate-300 leading-relaxed">{message}</p>
              {!isActivated && verifiedUser && (
                <div className="p-3 rounded-xl bg-yellow-500/10 border border-yellow-500/30 text-xs text-yellow-200 text-left">
                  <strong>Next step:</strong> Your account is still in <strong>Pending Payment</strong> status until you submit your USDT (BEP20 — BNB Smart Chain) registration payment and an administrator verifies it.
                </div>
              )}
              <div className="flex flex-col sm:flex-row gap-3 pt-1">
                <Link
                  href={isActivated ? '/dashboard' : '/payment'}
                  className="btn-primary flex-1 text-sm py-2.5"
                >
                  {isActivated ? 'Go to Dashboard' : 'Complete Payment'} <ArrowRight className="w-4 h-4" />
                </Link>
                <Link href="/auth/login" className="btn-secondary flex-1 text-sm py-2.5">
                  Sign In
                </Link>
              </div>
            </div>
          )}

          {status === 'error' && (
            <div className="space-y-4">
              <div className="w-12 h-12 rounded-full bg-red-500/15 border border-red-500/30 flex items-center justify-center mx-auto">
                <XCircle className="w-6 h-6 text-red-400" />
              </div>
              <h2 className="text-lg font-semibold text-white">Verification Failed</h2>
              <p className="text-sm text-slate-300">{message}</p>
              <div className="flex flex-col sm:flex-row gap-3 pt-1">
                <Link href="/auth/login" className="btn-primary flex-1 text-sm py-2.5">
                  Sign In to Resend
                </Link>
                <Link href="/support" className="btn-secondary flex-1 text-sm py-2.5">
                  Contact Support
                </Link>
              </div>
            </div>
          )}
        </div>

        <p className="text-center text-xs text-slate-500 mt-6">
          Refrix Support:{' '}
          <a href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`} className="text-brand-400 hover:text-brand-300">
            {OFFICIAL_SUPPORT_EMAIL}
          </a>
        </p>
      </div>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-dark-950 flex items-center justify-center">
          <div className="w-8 h-8 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
        </div>
      }
    >
      <VerifyEmailContent />
    </Suspense>
  );
}
