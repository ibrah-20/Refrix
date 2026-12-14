'use client';
import { useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { Zap, ArrowLeft, Mail, CheckCircle } from 'lucide-react';
import { authAPI } from '../../../lib/api';
import { OFFICIAL_SUPPORT_EMAIL } from '../../../lib/constants';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      const msg = 'Please enter a valid registered email address.';
      setError(msg);
      return toast.error(msg);
    }

    setLoading(true);
    try {
      await authAPI.forgotPassword(cleanEmail);
      setSubmitted(true);
    } catch (err) {
      const msg =
        err.response?.data?.message ||
        'We could not process your request right now. Please try again in a few minutes.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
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
          <h1 className="text-2xl font-bold text-white">Forgot your password?</h1>
          <p className="text-slate-400 mt-1 text-sm">
            Enter your registered email address to receive a secure password recovery link.
          </p>
        </div>

        <div className="card space-y-5">
          {submitted ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-brand-500/10 border border-brand-500/30 flex items-start gap-3">
                <CheckCircle className="w-5 h-5 text-brand-400 flex-shrink-0 mt-0.5" />
                <div className="text-sm text-slate-200 space-y-1">
                  <p className="font-semibold text-white">Check your email inbox</p>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    If an account with that email address exists, we have sent password reset instructions.
                    For your security, reset links expire after 30 minutes and can only be used once.
                  </p>
                </div>
              </div>
              <p className="text-xs text-slate-400">
                Didn&apos;t receive anything? Check your spam or promotions folder, or try again with your registered email.
              </p>
              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setSubmitted(false);
                    setError('');
                  }}
                  className="btn-secondary flex-1 text-sm py-2.5"
                >
                  Try another email
                </button>
                <Link href="/auth/login" className="btn-primary flex-1 text-sm py-2.5">
                  Return to Sign In
                </Link>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              {error && (
                <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
                  {error}
                </div>
              )}

              <div>
                <label className="label" htmlFor="recoveryEmail">Registered Email Address</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="recoveryEmail"
                    name="email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="input pl-10"
                    placeholder="john@example.com"
                    required
                  />
                </div>
              </div>

              <button type="submit" disabled={loading} className="btn-primary w-full">
                {loading ? (
                  <span className="flex items-center gap-2">
                    <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
                    </svg>
                    Sending recovery link...
                  </span>
                ) : (
                  'Send Password Reset Link'
                )}
              </button>
            </form>
          )}
        </div>

        <div className="mt-6 text-center space-y-2">
          <Link
            href="/auth/login"
            className="inline-flex items-center gap-1.5 text-sm text-brand-400 hover:text-brand-300 font-medium"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Sign In
          </Link>
          <p className="text-xs text-slate-500">
            Still locked out?{' '}
            <Link href="/support" className="text-slate-300 hover:text-white underline">
              Contact Support
            </Link>{' '}
            at{' '}
            <a href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`} className="text-brand-400 hover:text-brand-300">
              {OFFICIAL_SUPPORT_EMAIL}
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}
