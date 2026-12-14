'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Eye, EyeOff, Zap, ArrowRight } from 'lucide-react';
import { authAPI } from '../../../lib/api';
import useAuthStore from '../../../lib/store';
import { OFFICIAL_SUPPORT_EMAIL } from '../../../lib/constants';

export default function LoginPage() {
  const router = useRouter();
  const { setAuth } = useAuthStore();
  const [form, setForm] = useState({ email: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleChange = (e) => setForm((f) => ({ ...f, [e.target.name]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const { data } = await authAPI.login(form);
      setAuth(data.user, data.token);
      toast.success(`Welcome back, ${data.user.fullName.split(' ')[0]}!`);
      if (data.user.role === 'admin') {
        router.push('/admin');
      } else if (data.user.accountStatus === 'active' && data.user.isPaid) {
        router.push('/dashboard');
      } else {
        router.push('/payment');
      }
    } catch (err) {
      let msg = 'Login failed.';
      if (!err.response) {
        msg = 'Network error. Please ensure the backend server is running.';
      } else {
        msg = err.response?.data?.message || err.response?.data?.errors?.[0]?.msg || 'Login failed.';
      }
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-dark-950 flex items-center justify-center px-4">
      <div className="w-full max-w-md animate-in">
        <div className="text-center mb-8">
          <Link href="/" className="inline-flex items-center gap-2 mb-6">
            <div className="w-9 h-9 bg-brand-500 rounded-xl flex items-center justify-center">
              <Zap className="w-5 h-5 text-white" />
            </div>
            <span className="text-2xl font-bold text-white">Ref<span className="text-brand-400">rix</span></span>
          </Link>
          <h1 className="text-2xl font-bold text-white">Welcome back</h1>
          <p className="text-slate-400 mt-1 text-sm">Sign in to your Refrix account</p>
        </div>

        <form onSubmit={handleSubmit} className="card space-y-5">
          <div>
            <label className="label">Email Address</label>
            <input name="email" type="email" value={form.email} onChange={handleChange}
              className="input" placeholder="john@example.com" required />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="label mb-0" htmlFor="loginPassword">Password</label>
              <Link
                href="/auth/forgot-password"
                className="text-xs font-medium text-brand-400 hover:text-brand-300 transition-colors"
              >
                Forgot Password?
              </Link>
            </div>
            <div className="relative">
              <input id="loginPassword" name="password" type={showPassword ? 'text' : 'password'}
                value={form.password} onChange={handleChange}
                className="input pr-12" placeholder="Your password" required />
              <button type="button" onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200">
                {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
              </button>
            </div>
          </div>

          <button type="submit" disabled={loading} className="btn-primary w-full">
            {loading ? (
              <span className="flex items-center gap-2">
                <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
                </svg>
                Signing in...
              </span>
            ) : (
              <>Sign In <ArrowRight className="w-4 h-4" /></>
            )}
          </button>
        </form>

        <p className="text-center text-slate-400 text-sm mt-6">
          Don&apos;t have an account?{' '}
          <Link href="/auth/register" className="text-brand-400 hover:text-brand-300 font-medium">
            Register
          </Link>
        </p>

        <p className="text-center text-slate-500 text-xs mt-3">
          Need account assistance?{' '}
          <Link href="/support" className="text-slate-300 hover:text-white underline">
            Contact Support
          </Link>{' '}
          or email{' '}
          <a href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`} className="text-brand-400 hover:text-brand-300">
            {OFFICIAL_SUPPORT_EMAIL}
          </a>
        </p>
      </div>
    </div>
  );
}
