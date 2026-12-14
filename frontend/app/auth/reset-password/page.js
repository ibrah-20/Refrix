'use client';
import { Suspense, useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import { Zap, Eye, EyeOff, CheckCircle, XCircle, Lock, ArrowRight } from 'lucide-react';
import { authAPI } from '../../../lib/api';
import { OFFICIAL_SUPPORT_EMAIL } from '../../../lib/constants';
import clsx from 'clsx';

function ResetPasswordContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = (searchParams.get('token') || '').trim();

  const [checking, setChecking] = useState(true);
  const [tokenValid, setTokenValid] = useState(false);
  const [tokenError, setTokenError] = useState('');

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState(false);

  useEffect(() => {
    let alive = true;
    if (!token) {
      setTokenValid(false);
      setTokenError('Missing password reset token. Please request a new password reset link.');
      setChecking(false);
      return;
    }

    setChecking(true);
    authAPI
      .validateResetToken(token)
      .then(() => {
        if (!alive) return;
        setTokenValid(true);
        setTokenError('');
      })
      .catch((err) => {
        if (!alive) return;
        setTokenValid(false);
        setTokenError(
          err.response?.data?.message || 'This password reset link is invalid or has expired.'
        );
      })
      .finally(() => {
        if (alive) setChecking(false);
      });

    return () => {
      alive = false;
    };
  }, [token]);

  const rules = [
    { label: 'At least 8 characters', met: password.length >= 8 },
    { label: 'One uppercase letter (A-Z)', met: /[A-Z]/.test(password) },
    { label: 'One lowercase letter (a-z)', met: /[a-z]/.test(password) },
    { label: 'One number (0-9)', met: /[0-9]/.test(password) },
  ];
  const strengthMet = rules.every((r) => r.met);
  const passwordsMatch = Boolean(password) && password === confirmPassword;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!strengthMet) {
      return toast.error('Please meet all password strength requirements.');
    }
    if (!passwordsMatch) {
      return toast.error('Passwords do not match.');
    }

    setSubmitting(true);
    try {
      await authAPI.resetPassword({ token, password, confirmPassword });
      setCompleted(true);
      toast.success('Password reset successfully!');
      setTimeout(() => {
        router.push('/auth/login');
      }, 2500);
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to reset password.';
      toast.error(msg);
      if (['TOKEN_INVALID', 'TOKEN_USED', 'TOKEN_EXPIRED'].includes(err.response?.data?.code)) {
        setTokenValid(false);
        setTokenError(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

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
          <h1 className="text-2xl font-bold text-white">Set a new password</h1>
          <p className="text-slate-400 mt-1 text-sm">Choose a strong password for your Refrix account</p>
        </div>

        <div className="card space-y-5">
          {checking ? (
            <div className="py-10 flex flex-col items-center gap-3">
              <div className="w-8 h-8 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
              <p className="text-sm text-slate-400">Verifying recovery link...</p>
            </div>
          ) : completed ? (
            <div className="space-y-4 text-center py-2">
              <div className="w-12 h-12 rounded-full bg-brand-500/15 border border-brand-500/30 flex items-center justify-center mx-auto">
                <CheckCircle className="w-6 h-6 text-brand-400" />
              </div>
              <h2 className="text-lg font-semibold text-white">Password Updated</h2>
              <p className="text-sm text-slate-300">
                Your password has been changed successfully. Redirecting you to Sign In...
              </p>
              <Link href="/auth/login" className="btn-primary w-full">
                Sign In Now <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          ) : !tokenValid ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 flex items-start gap-3">
                <XCircle className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-red-300">Invalid or Expired Reset Link</p>
                  <p className="text-xs text-red-200/80 mt-1">{tokenError}</p>
                </div>
              </div>
              <div className="flex flex-col sm:flex-row gap-3">
                <Link href="/auth/forgot-password" className="btn-primary flex-1 text-sm py-2.5">
                  Request New Link
                </Link>
                <Link href="/auth/login" className="btn-secondary flex-1 text-sm py-2.5">
                  Back to Login
                </Link>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <label className="label" htmlFor="newPassword">New Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="newPassword"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="input pl-10 pr-12"
                    placeholder="Create a strong password"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                  >
                    {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
                <ul className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                  {rules.map((rule) => (
                    <li
                      key={rule.label}
                      className={clsx(
                        'flex items-center gap-1.5',
                        rule.met ? 'text-brand-400' : 'text-slate-500'
                      )}
                    >
                      <CheckCircle className="w-3.5 h-3.5 flex-shrink-0" />
                      <span>{rule.label}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <label className="label" htmlFor="confirmPassword">Confirm New Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="confirmPassword"
                    type={showConfirm ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="input pl-10 pr-12"
                    placeholder="Re-enter your new password"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm((v) => !v)}
                    aria-label={showConfirm ? 'Hide confirmation password' : 'Show confirmation password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                  >
                    {showConfirm ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
                {confirmPassword && !passwordsMatch && (
                  <p className="text-xs text-red-400 mt-1">Passwords do not match.</p>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting || !strengthMet || !passwordsMatch}
                className="btn-primary w-full"
              >
                {submitting ? 'Updating Password...' : 'Save New Password'}
              </button>
            </form>
          )}
        </div>

        <p className="text-center text-xs text-slate-500 mt-6">
          Need help? Email{' '}
          <a href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`} className="text-brand-400 hover:text-brand-300">
            {OFFICIAL_SUPPORT_EMAIL}
          </a>
        </p>
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-dark-950 flex items-center justify-center">
          <div className="w-8 h-8 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
        </div>
      }
    >
      <ResetPasswordContent />
    </Suspense>
  );
}
