'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import toast from 'react-hot-toast';
import {
  Mail,
  Search,
  RefreshCw,
  RotateCcw,
  Eye,
  CheckCircle,
  XCircle,
  Clock,
  X,
} from 'lucide-react';
import { adminAPI } from '../../lib/api';
import { NOTIFICATION_TYPE_LABELS } from '../../lib/constants';
import clsx from 'clsx';

const STATUS_OPTIONS = [
  { id: 'all', label: 'All Statuses' },
  { id: 'sent', label: 'Sent' },
  { id: 'failed', label: 'Failed' },
  { id: 'pending', label: 'Pending' },
];

export default function EmailNotificationsTab({ onUpdated }) {
  const [notifications, setNotifications] = useState([]);
  const [counts, setCounts] = useState({ total: 0, sent: 0, failed: 0, pending: 0 });
  const [status, setStatus] = useState('all');
  const [type, setType] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [retryingId, setRetryingId] = useState(null);
  const [selectedDetail, setSelectedDetail] = useState(null);
  const dialogRef = useRef(null);

  const loadEmails = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await adminAPI.emailNotifications({ status, type, search, limit: 30 });
      setNotifications(data.notifications || []);
      setCounts(data.counts || { total: 0, sent: 0, failed: 0, pending: 0 });
    } catch {
      toast.error('Failed to load email notification logs.');
    } finally {
      setLoading(false);
    }
  }, [status, type, search]);

  useEffect(() => {
    loadEmails();
  }, [loadEmails]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (selectedDetail && !dialog.open) {
      dialog.showModal();
    } else if (!selectedDetail && dialog.open) {
      dialog.close();
    }
  }, [selectedDetail]);

  const handleInspect = async (id) => {
    try {
      const { data } = await adminAPI.emailNotificationDetail(id);
      setSelectedDetail(data.notification);
    } catch {
      toast.error('Could not load email details.');
    }
  };

  const handleRetry = async (id) => {
    setRetryingId(id);
    try {
      const { data } = await adminAPI.retryEmailNotification(id);
      toast.success(data.message || 'Email notification retried.');
      await loadEmails();
      if (selectedDetail?.id === id && data.notification) {
        setSelectedDetail((prev) => ({ ...prev, ...data.notification }));
      }
      onUpdated && onUpdated();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Retry failed.');
      await loadEmails();
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Summary cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Total Logged', value: counts.total, cls: 'text-white' },
          { label: 'Delivered (Sent)', value: counts.sent, cls: 'text-brand-400' },
          { label: 'Failed Delivery', value: counts.failed, cls: 'text-red-400' },
          { label: 'Pending', value: counts.pending, cls: 'text-yellow-400' },
        ].map((c) => (
          <div key={c.label} className="card p-4">
            <p className="text-xs text-slate-400">{c.label}</p>
            <p className={clsx('text-2xl font-bold mt-1', c.cls)}>{c.value}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="card p-4 space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              className="input pl-9 text-sm"
              placeholder="Search recipient email, user name, subject, or reference..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadEmails()}
            />
          </div>
          <select
            className="input md:w-56 text-sm"
            value={type}
            onChange={(e) => setType(e.target.value)}
            aria-label="Filter by notification type"
          >
            <option value="all">All Notification Types</option>
            {Object.entries(NOTIFICATION_TYPE_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          <select
            className="input md:w-44 text-sm"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            aria-label="Filter by delivery status"
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
          <button onClick={loadEmails} className="btn-secondary text-sm py-2.5 px-4">
            <RefreshCw className={clsx('w-4 h-4', loading && 'animate-spin')} /> Refresh
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="card overflow-hidden p-0">
        {loading ? (
          <div className="flex justify-center py-12">
            <div className="w-6 h-6 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
          </div>
        ) : !notifications.length ? (
          <div className="py-16 text-center">
            <Mail className="w-12 h-12 text-slate-700 mx-auto mb-3" />
            <p className="text-slate-400">No email notifications match your filters</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-800">
                  <th className="text-xs text-slate-500 font-medium px-5 py-3.5 text-left">Recipient</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-3.5 text-left">Type &amp; Subject</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-3.5 text-left">Reference</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-3.5 text-left">Status</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-3.5 text-left">Timestamps</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-3.5 text-left">Actions</th>
                </tr>
              </thead>
              <tbody>
                {notifications.map((n) => (
                  <tr key={n.id} className="border-b border-slate-800/50 hover:bg-dark-800/40">
                    <td className="px-5 py-3.5">
                      <p className="text-sm text-white">{n.userName || 'System / External'}</p>
                      <p className="text-xs text-slate-400 break-all">{n.recipientEmail}</p>
                    </td>
                    <td className="px-4 py-3.5 max-w-xs">
                      <span className="inline-block text-[11px] font-mono px-2 py-0.5 rounded bg-dark-800 border border-slate-700 text-slate-300 mb-1">
                        {NOTIFICATION_TYPE_LABELS[n.notificationType] || n.notificationType}
                      </span>
                      <p className="text-xs text-slate-200 truncate" title={n.subject}>
                        {n.subject}
                      </p>
                      {n.errorMessage && (
                        <p className="text-[11px] text-red-400 truncate mt-0.5" title={n.errorMessage}>
                          {n.errorMessage}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-xs font-mono text-slate-400 max-w-[160px] truncate" title={n.referenceId || ''}>
                      {n.referenceId || '—'}
                    </td>
                    <td className="px-4 py-3.5">
                      {n.status === 'sent' ? (
                        <span className="badge-green inline-flex items-center gap-1">
                          <CheckCircle className="w-3 h-3" /> Sent
                        </span>
                      ) : n.status === 'failed' ? (
                        <span className="badge-red inline-flex items-center gap-1">
                          <XCircle className="w-3 h-3" /> Failed ({n.attempts})
                        </span>
                      ) : (
                        <span className="badge-yellow inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" /> Pending
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-xs text-slate-400 whitespace-nowrap">
                      <div>Created: {new Date(n.createdAt).toLocaleString()}</div>
                      {n.sentAt && <div className="text-slate-500">Sent: {new Date(n.sentAt).toLocaleString()}</div>}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleInspect(n.id)}
                          className="text-xs px-2.5 py-1.5 rounded-lg bg-dark-800 border border-slate-700 text-slate-200 hover:bg-slate-700 inline-flex items-center gap-1"
                        >
                          <Eye className="w-3.5 h-3.5" /> Inspect
                        </button>
                        {n.status !== 'sent' && n.canRetry && (
                          <button
                            type="button"
                            disabled={retryingId === n.id}
                            onClick={() => handleRetry(n.id)}
                            className="text-xs px-2.5 py-1.5 rounded-lg bg-brand-500/15 border border-brand-500/30 text-brand-300 hover:bg-brand-500/25 inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            <RotateCcw className={clsx('w-3.5 h-3.5', retryingId === n.id && 'animate-spin')} />
                            Retry
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Inspection Dialog */}
      <dialog
        ref={dialogRef}
        onClose={() => setSelectedDetail(null)}
        className="admin-dialog bg-dark-900 border border-slate-700 rounded-2xl p-0 max-w-xl w-full text-slate-100 shadow-2xl"
      >
        {selectedDetail && (
          <div className="p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-white">Email Notification Details</h3>
                <p className="text-xs text-slate-400 mt-0.5">{selectedDetail.subject}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                className="text-slate-400 hover:text-white p-1"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 bg-dark-800 rounded-lg">
                <span className="text-slate-500 block">Recipient</span>
                <span className="text-white break-all">{selectedDetail.recipientEmail}</span>
              </div>
              <div className="p-3 bg-dark-800 rounded-lg">
                <span className="text-slate-500 block">Notification Type</span>
                <span className="text-white">{NOTIFICATION_TYPE_LABELS[selectedDetail.notificationType] || selectedDetail.notificationType}</span>
              </div>
              <div className="p-3 bg-dark-800 rounded-lg">
                <span className="text-slate-500 block">Delivery Status</span>
                <span className="text-white uppercase">{selectedDetail.status} (Attempts: {selectedDetail.attempts})</span>
              </div>
              <div className="p-3 bg-dark-800 rounded-lg">
                <span className="text-slate-500 block">Provider Message ID</span>
                <span className="text-white font-mono break-all">{selectedDetail.providerMessageId || '—'}</span>
              </div>
              <div className="p-3 bg-dark-800 rounded-lg sm:col-span-2">
                <span className="text-slate-500 block">Related Reference</span>
                <span className="text-white font-mono break-all">{selectedDetail.referenceId || '—'}</span>
              </div>
            </div>

            {selectedDetail.errorMessage && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
                <strong className="block mb-1">Failure Reason:</strong>
                {selectedDetail.errorMessage}
              </div>
            )}

            {selectedDetail.templateData && Object.keys(selectedDetail.templateData).length > 0 && (
              <div className="p-3 bg-dark-800 rounded-lg text-xs">
                <span className="text-slate-400 font-semibold block mb-1.5">Sanitized Template Payload</span>
                <pre className="text-slate-300 overflow-x-auto whitespace-pre-wrap break-words font-mono text-[11px]">
                  {JSON.stringify(selectedDetail.templateData, null, 2)}
                </pre>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              {selectedDetail.status !== 'sent' && selectedDetail.canRetry && (
                <button
                  type="button"
                  disabled={retryingId === selectedDetail.id}
                  onClick={() => handleRetry(selectedDetail.id)}
                  className="btn-primary text-xs py-2 px-4"
                >
                  <RotateCcw className={clsx('w-3.5 h-3.5', retryingId === selectedDetail.id && 'animate-spin')} />
                  Retry Delivery
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                className="btn-secondary text-xs py-2 px-4"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
