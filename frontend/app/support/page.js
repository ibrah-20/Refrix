'use client';
import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import {
  LifeBuoy,
  Mail,
  CheckCircle,
  Send,
  Zap,
  ArrowLeft,
  Clock,
  ShieldCheck,
} from 'lucide-react';
import useAuthStore from '../../lib/store';
import { supportAPI } from '../../lib/api';
import Sidebar from '../../components/Sidebar';
import {
  OFFICIAL_SUPPORT_EMAIL,
  SUPPORT_CATEGORIES,
  SUPPORT_STATUS_META,
} from '../../lib/constants';

export default function SupportPage() {
  const { user, token, isLoading, hydrate } = useAuthStore();

  const [form, setForm] = useState({
    name: '',
    email: '',
    category: 'registration_payment',
    subject: '',
    transactionReference: '',
    message: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [submittedTicket, setSubmittedTicket] = useState(null);
  const [myTickets, setMyTickets] = useState([]);
  const [loadingTickets, setLoadingTickets] = useState(false);

  useEffect(() => {
    hydrate();
  }, []);

  useEffect(() => {
    if (user) {
      setForm((prev) => ({
        ...prev,
        name: prev.name || user.fullName || '',
        email: prev.email || user.email || '',
      }));
    }
  }, [user]);

  const loadMyTickets = useCallback(async () => {
    if (!token) return;
    setLoadingTickets(true);
    try {
      const { data } = await supportAPI.myTickets();
      setMyTickets(data.tickets || []);
    } catch (_) {
    } finally {
      setLoadingTickets(false);
    }
  }, [token]);

  useEffect(() => {
    if (!isLoading && token) {
      loadMyTickets();
    }
  }, [isLoading, token, loadMyTickets]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return toast.error('Please enter your full name.');
    if (!form.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      return toast.error('Please enter a valid email address.');
    }
    if (form.subject.trim().length < 3) {
      return toast.error('Subject must be at least 3 characters.');
    }
    if (form.message.trim().length < 10) {
      return toast.error('Please provide at least 10 characters describing your issue.');
    }

    setSubmitting(true);
    try {
      const { data } = await supportAPI.submitTicket({
        name: form.name.trim(),
        email: form.email.trim(),
        category: form.category,
        subject: form.subject.trim(),
        transactionReference: form.transactionReference.trim() || undefined,
        message: form.message.trim(),
      });
      setSubmittedTicket(data.ticket);
      toast.success(`Support ticket ${data.ticket.ticketNumber} submitted!`);
      setForm((prev) => ({
        ...prev,
        subject: '',
        transactionReference: '',
        message: '',
      }));
      if (token) {
        loadMyTickets();
      }
    } catch (err) {
      toast.error(
        err.response?.data?.message ||
          `Could not submit ticket right now. Email ${OFFICIAL_SUPPORT_EMAIL} directly.`
      );
    } finally {
      setSubmitting(false);
    }
  };

  const content = (
    <div className="space-y-6 animate-in">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2">
            <LifeBuoy className="w-6 h-6 text-brand-400" />
            Refrix Customer Support
          </h1>
          <p className="text-slate-400 text-sm mt-1">
            Contact our support team for help with account access, registration payments, withdrawals, or referrals.
          </p>
        </div>
        <a
          href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`}
          className="btn-secondary text-sm py-2 px-4 self-start"
        >
          <Mail className="w-4 h-4 text-brand-400" />
          {OFFICIAL_SUPPORT_EMAIL}
        </a>
      </div>

      {/* Info cards */}
      <div className="grid sm:grid-cols-3 gap-4">
        <div className="card p-4 space-y-1.5">
          <p className="text-xs font-semibold text-brand-400 uppercase tracking-wider">Official Support Email</p>
          <a
            href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`}
            className="text-sm font-semibold text-white hover:text-brand-300 break-all block"
          >
            {OFFICIAL_SUPPORT_EMAIL}
          </a>
          <p className="text-xs text-slate-400">All ticket updates and replies come from Refrix Support.</p>
        </div>

        <div className="card p-4 space-y-1.5">
          <p className="text-xs font-semibold text-yellow-400 uppercase tracking-wider">Payment &amp; Withdrawal Help</p>
          <p className="text-xs text-slate-300 leading-relaxed">
            Include your 0x BNB Smart Chain (BEP20) transaction hash or withdrawal ID in the reference field for faster review.
          </p>
        </div>

        <div className="card p-4 space-y-1.5">
          <p className="text-xs font-semibold text-blue-400 uppercase tracking-wider flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" /> Security Guarantee
          </p>
          <p className="text-xs text-slate-300 leading-relaxed">
            Refrix Support will never ask for your password or private wallet seed phrase.
          </p>
        </div>
      </div>

      {/* Ticket confirmation */}
      {submittedTicket && (
        <div className="p-5 rounded-xl bg-brand-500/10 border border-brand-500/30 space-y-3">
          <div className="flex items-start gap-3">
            <CheckCircle className="w-6 h-6 text-brand-400 flex-shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-white">Support Ticket Submitted</h2>
              <p className="text-xs text-slate-200 leading-relaxed">
                Your inquiry has been logged and forwarded to{' '}
                <strong className="text-white">{OFFICIAL_SUPPORT_EMAIL}</strong>. A confirmation email has been sent to{' '}
                <strong className="text-white">{submittedTicket.email}</strong>.
              </p>
              <div className="pt-2 flex flex-wrap items-center gap-3">
                <span className="text-xs text-slate-400">Ticket Reference:</span>
                <span className="font-mono text-sm font-bold text-brand-300 bg-dark-900 border border-brand-500/30 px-3 py-1 rounded-lg">
                  {submittedTicket.ticketNumber}
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSubmittedTicket(null)}
            className="text-xs text-brand-400 hover:text-brand-300 underline"
          >
            Submit another inquiry
          </button>
        </div>
      )}

      {/* Support Form */}
      <form onSubmit={handleSubmit} className="card space-y-5">
        <div>
          <h2 className="text-lg font-semibold text-white">Send a Support Inquiry</h2>
          <p className="text-xs text-slate-400 mt-1">
            Receive a unique ticket reference immediately and track progress from your account.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="label" htmlFor="supportName">Your Name *</label>
            <input
              id="supportName"
              name="name"
              value={form.name}
              onChange={handleChange}
              className="input"
              placeholder="Jane Doe"
              required
            />
          </div>

          <div>
            <label className="label" htmlFor="supportEmail">Registered Email Address *</label>
            <input
              id="supportEmail"
              name="email"
              type="email"
              value={form.email}
              onChange={handleChange}
              className="input"
              placeholder="jane@example.com"
              required
            />
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="label" htmlFor="supportCategory">Issue Category *</label>
            <select
              id="supportCategory"
              name="category"
              value={form.category}
              onChange={handleChange}
              className="input"
              required
            >
              {SUPPORT_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="label" htmlFor="supportTxRef">Transaction / Payment Reference (Optional)</label>
            <input
              id="supportTxRef"
              name="transactionReference"
              value={form.transactionReference}
              onChange={handleChange}
              className="input font-mono text-sm"
              placeholder="0x... BSC TXID or withdrawal ID"
            />
          </div>
        </div>

        <div>
          <label className="label" htmlFor="supportSubject">Subject *</label>
          <input
            id="supportSubject"
            name="subject"
            value={form.subject}
            onChange={handleChange}
            className="input"
            placeholder="Brief summary of your question or issue"
            maxLength={200}
            required
          />
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <label className="label mb-0" htmlFor="supportMessage">Message *</label>
            <span className="text-xs text-slate-500">{form.message.length}/5000</span>
          </div>
          <textarea
            id="supportMessage"
            name="message"
            rows={5}
            value={form.message}
            onChange={handleChange}
            className="input resize-y"
            placeholder="Describe what happened, including any dates, amounts, or error messages..."
            maxLength={5000}
            required
          />
        </div>

        <button type="submit" disabled={submitting} className="btn-primary w-full sm:w-auto">
          {submitting ? (
            'Submitting Support Request...'
          ) : (
            <>
              <Send className="w-4 h-4" /> Submit Support Request
            </>
          )}
        </button>
      </form>

      {/* Authenticated user's ticket history */}
      {token && (
        <div className="card space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-brand-400" />
              My Support Tickets
            </h2>
            <Link href="/notifications" className="text-xs text-brand-400 hover:text-brand-300 underline">
              Notifications Center →
            </Link>
          </div>

          {loadingTickets ? (
            <div className="flex justify-center py-8">
              <div className="w-6 h-6 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
            </div>
          ) : !myTickets.length ? (
            <p className="text-xs text-slate-400 py-4 text-center">
              You have not submitted any support tickets yet.
            </p>
          ) : (
            <div className="space-y-3">
              {myTickets.map((t) => {
                const stMeta = SUPPORT_STATUS_META[t.status] || SUPPORT_STATUS_META.open;
                return (
                  <div key={t.id} className="p-4 bg-dark-800 rounded-xl border border-slate-800 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-brand-400 bg-brand-500/10 border border-brand-500/20 px-2 py-0.5 rounded">
                          {t.ticketNumber}
                        </span>
                        <span className="text-sm font-semibold text-white">{t.subject}</span>
                      </div>
                      <span className={stMeta.badge}>{stMeta.label}</span>
                    </div>
                    <p className="text-xs text-slate-300 whitespace-pre-line">{t.message}</p>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span>
                        {t.categoryLabel}
                        {t.transactionReference ? ` · Ref: ${t.transactionReference}` : ''}
                      </span>
                      <span>{new Date(t.createdAt).toLocaleString()}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );

  if (token) {
    return (
      <div className="flex min-h-screen bg-dark-950">
        <Sidebar />
        <main className="flex-1 lg:overflow-auto pt-16 lg:pt-0">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8">{content}</div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-dark-950">
      <nav className="border-b border-slate-800/60 bg-dark-950/90 backdrop-blur-sm sticky top-0 z-50">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2">
            <div className="w-8 h-8 bg-brand-500 rounded-lg flex items-center justify-center">
              <Zap className="w-4 h-4 text-white" />
            </div>
            <span className="text-xl font-bold text-white">
              Ref<span className="text-brand-400">rix</span>
            </span>
          </Link>
          <div className="flex items-center gap-3">
            <Link href="/auth/login" className="text-slate-400 hover:text-white text-sm px-3 py-2 inline-flex items-center gap-1.5">
              <ArrowLeft className="w-4 h-4" /> Sign In
            </Link>
            <Link href="/auth/register" className="btn-primary text-sm py-2 px-4">
              Register
            </Link>
          </div>
        </div>
      </nav>
      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8">{content}</main>
    </div>
  );
}
