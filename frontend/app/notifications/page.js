'use client';
import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import {
  Bell,
  Mail,
  LifeBuoy,
  Check,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  CheckCircle,
  Clock,
  XCircle,
} from 'lucide-react';
import { notificationAPI, supportAPI } from '../../lib/api';
import {
  NOTIFICATION_TYPE_LABELS,
  OFFICIAL_SUPPORT_EMAIL,
  SUPPORT_STATUS_META,
} from '../../lib/constants';
import clsx from 'clsx';

export default function NotificationsPage() {
  const [activeTab, setActiveTab] = useState('in_app');
  const [filterUnread, setFilterUnread] = useState(false);
  const [inApp, setInApp] = useState([]);
  const [emails, setEmails] = useState([]);
  const [tickets, setTickets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [notifRes, emailRes, ticketRes] = await Promise.all([
        notificationAPI.myNotifications(),
        notificationAPI.emailHistory().catch(() => ({ data: { emails: [] } })),
        supportAPI.myTickets().catch(() => ({ data: { tickets: [] } })),
      ]);
      setInApp(notifRes.data.notifications || []);
      setEmails(emailRes.data.emails || []);
      setTickets(ticketRes.data.tickets || []);
    } catch {
      toast.error('Failed to load notifications.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleMarkRead = async (notif) => {
    setExpandedId((prev) => (prev === notif.id ? null : notif.id));
    if (notif.read) return;
    try {
      await notificationAPI.markAsRead(notif.id);
      setInApp((prev) =>
        prev.map((n) => (n.id === notif.id ? { ...n, read: true, readAt: new Date().toISOString() } : n))
      );
    } catch (_) {}
  };

  const handleMarkAllRead = async () => {
    try {
      await notificationAPI.markAllAsRead();
      setInApp((prev) => prev.map((n) => ({ ...n, read: true })));
      toast.success('All in-app notifications marked as read.');
    } catch {
      toast.error('Could not update notifications.');
    }
  };

  const unreadCount = inApp.filter((n) => !n.read).length;
  const visibleInApp = filterUnread ? inApp.filter((n) => !n.read) : inApp;

  return (
    <div className="space-y-6 animate-in">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2">
            <Bell className="w-6 h-6 text-brand-400" />
            Notifications &amp; Support History
          </h1>
          <p className="text-slate-400 text-sm mt-1">
            View your in-app alerts, transactional email delivery history, and support tickets.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/support" className="btn-secondary text-sm py-2 px-4">
            <LifeBuoy className="w-4 h-4" /> Contact Support
          </Link>
          <button onClick={loadAll} className="btn-secondary text-sm py-2 px-3" aria-label="Refresh">
            <RefreshCw className={clsx('w-4 h-4', loading && 'animate-spin')} />
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 overflow-x-auto border-b border-slate-800">
        <button
          onClick={() => setActiveTab('in_app')}
          className={clsx(
            'flex items-center gap-2 px-4 py-3 text-sm font-medium whitespace-nowrap border-b-2 -mb-px transition-colors',
            activeTab === 'in_app'
              ? 'border-brand-500 text-brand-400'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          )}
        >
          <Bell className="w-4 h-4" />
          In-App Alerts {unreadCount > 0 && <span className="badge-green">{unreadCount}</span>}
        </button>

        <button
          onClick={() => setActiveTab('email')}
          className={clsx(
            'flex items-center gap-2 px-4 py-3 text-sm font-medium whitespace-nowrap border-b-2 -mb-px transition-colors',
            activeTab === 'email'
              ? 'border-brand-500 text-brand-400'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          )}
        >
          <Mail className="w-4 h-4" />
          Email History ({emails.length})
        </button>

        <button
          onClick={() => setActiveTab('tickets')}
          className={clsx(
            'flex items-center gap-2 px-4 py-3 text-sm font-medium whitespace-nowrap border-b-2 -mb-px transition-colors',
            activeTab === 'tickets'
              ? 'border-brand-500 text-brand-400'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          )}
        >
          <LifeBuoy className="w-4 h-4" />
          Support Tickets ({tickets.length})
        </button>
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <div className="w-8 h-8 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
        </div>
      ) : activeTab === 'in_app' ? (
        <div className="card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setFilterUnread(false)}
                className={clsx(
                  'px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors',
                  !filterUnread
                    ? 'bg-brand-500/15 text-brand-400 border-brand-500/30'
                    : 'bg-dark-800 text-slate-400 border-slate-700'
                )}
              >
                All ({inApp.length})
              </button>
              <button
                onClick={() => setFilterUnread(true)}
                className={clsx(
                  'px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors',
                  filterUnread
                    ? 'bg-brand-500/15 text-brand-400 border-brand-500/30'
                    : 'bg-dark-800 text-slate-400 border-slate-700'
                )}
              >
                Unread ({unreadCount})
              </button>
            </div>
            {unreadCount > 0 && (
              <button
                onClick={handleMarkAllRead}
                className="text-xs text-brand-400 hover:text-brand-300 inline-flex items-center gap-1"
              >
                <Check className="w-3.5 h-3.5" /> Mark all as read
              </button>
            )}
          </div>

          {!visibleInApp.length ? (
            <div className="py-12 text-center">
              <Bell className="w-10 h-10 text-slate-700 mx-auto mb-3" />
              <p className="text-slate-400 text-sm">
                {filterUnread ? 'No unread in-app notifications.' : 'No in-app notifications yet.'}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {visibleInApp.map((n) => {
                const isExpanded = expandedId === n.id;
                const meta = n.metadata && typeof n.metadata === 'object' ? n.metadata : null;
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => handleMarkRead(n)}
                    className={clsx(
                      'w-full text-left p-4 rounded-xl border transition-colors',
                      n.read
                        ? 'bg-dark-800/60 border-slate-800 hover:border-slate-700'
                        : 'bg-brand-500/5 border-brand-500/25 hover:border-brand-500/40'
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-white">{n.title}</span>
                          {!n.read && <span className="w-2 h-2 rounded-full bg-brand-400" />}
                          <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-dark-900 text-slate-400 border border-slate-800">
                            In-App · {n.type}
                          </span>
                        </div>
                        <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">{n.message}</p>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0 text-xs text-slate-500">
                        <span>{new Date(n.createdAt).toLocaleString()}</span>
                        {meta && (isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />)}
                      </div>
                    </div>

                    {isExpanded && meta && (
                      <div className="mt-3 pt-3 border-t border-slate-800 grid sm:grid-cols-2 gap-2 text-xs">
                        {Object.entries(meta)
                          .filter(([, v]) => v !== null && v !== undefined && v !== '')
                          .map(([k, v]) => (
                            <div key={k} className="bg-dark-900/70 px-3 py-2 rounded-lg">
                              <span className="text-slate-500 uppercase text-[10px] block">{k}</span>
                              <span className="text-slate-200 font-mono break-all">
                                {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                              </span>
                            </div>
                          ))}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : activeTab === 'email' ? (
        <div className="card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-400">
              Official transactional emails sent to your registered inbox (distinct from in-app alerts).
            </p>
            <span className="text-xs text-slate-500">Support: {OFFICIAL_SUPPORT_EMAIL}</span>
          </div>

          {!emails.length ? (
            <div className="py-12 text-center">
              <Mail className="w-10 h-10 text-slate-700 mx-auto mb-3" />
              <p className="text-slate-400 text-sm">No transactional email logs recorded yet.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {emails.map((e) => {
                const isExpanded = expandedId === e.id;
                return (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => setExpandedId((prev) => (prev === e.id ? null : e.id))}
                    className="w-full text-left p-4 rounded-xl border border-slate-800 bg-dark-800/60 hover:border-slate-700 transition-colors"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-white">{e.subject}</span>
                          {e.status === 'sent' ? (
                            <span className="badge-green inline-flex items-center gap-1">
                              <CheckCircle className="w-3 h-3" /> Sent
                            </span>
                          ) : e.status === 'failed' ? (
                            <span className="badge-red inline-flex items-center gap-1">
                              <XCircle className="w-3 h-3" /> Delivery Issue
                            </span>
                          ) : (
                            <span className="badge-yellow inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" /> Pending
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-400">
                          Type: <span className="text-slate-200">{NOTIFICATION_TYPE_LABELS[e.notificationType] || e.notificationType}</span>
                          {e.referenceId ? ` · Ref: ${e.referenceId}` : ''}
                        </p>
                      </div>
                      <div className="text-xs text-slate-500 flex items-center gap-2">
                        <span>{new Date(e.sentAt || e.createdAt).toLocaleString()}</span>
                        {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="mt-3 pt-3 border-t border-slate-800 grid sm:grid-cols-3 gap-2 text-xs">
                        <div className="bg-dark-900/70 px-3 py-2 rounded-lg">
                          <span className="text-slate-500 block">Recipient</span>
                          <span className="text-slate-200 break-all">{e.recipientEmail}</span>
                        </div>
                        <div className="bg-dark-900/70 px-3 py-2 rounded-lg">
                          <span className="text-slate-500 block">Reference ID</span>
                          <span className="text-slate-200 font-mono break-all">{e.referenceId || '—'}</span>
                        </div>
                        <div className="bg-dark-900/70 px-3 py-2 rounded-lg">
                          <span className="text-slate-500 block">Channel</span>
                          <span className="text-slate-200">Email ({e.provider})</span>
                        </div>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-400">Support inquiries submitted from your account.</p>
            <Link href="/support" className="btn-primary text-xs py-2 px-3">
              New Support Ticket
            </Link>
          </div>

          {!tickets.length ? (
            <div className="py-12 text-center">
              <LifeBuoy className="w-10 h-10 text-slate-700 mx-auto mb-3" />
              <p className="text-slate-400 text-sm">You have not submitted any support tickets yet.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {tickets.map((t) => {
                const stMeta = SUPPORT_STATUS_META[t.status] || SUPPORT_STATUS_META.open;
                return (
                  <div key={t.id} className="p-4 rounded-xl bg-dark-800/70 border border-slate-800 space-y-2">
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
                        Category: {t.categoryLabel}
                        {t.transactionReference ? ` · Ref: ${t.transactionReference}` : ''}
                      </span>
                      <span>Submitted {new Date(t.createdAt).toLocaleString()}</span>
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
}
