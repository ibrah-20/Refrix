'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import toast from 'react-hot-toast';
import { LifeBuoy, Search, RefreshCw, Eye, Mail, X } from 'lucide-react';
import { adminAPI } from '../../lib/api';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_STATUS_META,
  OFFICIAL_SUPPORT_EMAIL,
} from '../../lib/constants';
import clsx from 'clsx';

const STATUS_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'open', label: 'Open' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'closed', label: 'Closed' },
];

export default function SupportTicketsTab({ onUpdated }) {
  const [tickets, setTickets] = useState([]);
  const [counts, setCounts] = useState({ total: 0, open: 0, in_progress: 0, resolved: 0, closed: 0 });
  const [status, setStatus] = useState('all');
  const [category, setCategory] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const [selected, setSelected] = useState(null);
  const [editStatus, setEditStatus] = useState('open');
  const [editNotes, setEditNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const dialogRef = useRef(null);

  const loadTickets = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await adminAPI.supportTickets({ status, category, search, limit: 30 });
      setTickets(data.tickets || []);
      setCounts(data.counts || { total: 0, open: 0, in_progress: 0, resolved: 0, closed: 0 });
    } catch {
      toast.error('Failed to load support tickets.');
    } finally {
      setLoading(false);
    }
  }, [status, category, search]);

  useEffect(() => {
    loadTickets();
  }, [loadTickets]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (selected && !dialog.open) {
      dialog.showModal();
    } else if (!selected && dialog.open) {
      dialog.close();
    }
  }, [selected]);

  const openTicketModal = (ticket) => {
    setSelected(ticket);
    setEditStatus(ticket.status);
    setEditNotes(ticket.adminNotes || '');
  };

  const handleSaveTicket = async (e) => {
    e.preventDefault();
    if (!selected) return;
    setSaving(true);
    try {
      const { data } = await adminAPI.updateSupportTicket(selected.id, {
        status: editStatus,
        adminNotes: editNotes,
      });
      toast.success('Support ticket updated.');
      setSelected(data.ticket);
      await loadTickets();
      onUpdated && onUpdated();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not update support ticket.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Status filter pills */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {STATUS_FILTERS.map((f) => {
            const count = f.id === 'all' ? counts.total : counts[f.id] || 0;
            return (
              <button
                key={f.id}
                onClick={() => setStatus(f.id)}
                className={clsx(
                  'px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors',
                  status === f.id
                    ? 'bg-brand-500/15 text-brand-400 border-brand-500/30'
                    : 'bg-dark-900 text-slate-400 border-slate-800 hover:text-white'
                )}
              >
                {f.label} ({count})
              </button>
            );
          })}
        </div>
        <span className="text-xs text-slate-400">
          Official Support Inbox:{' '}
          <a href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`} className="text-brand-400">
            {OFFICIAL_SUPPORT_EMAIL}
          </a>
        </span>
      </div>

      {/* Search & category */}
      <div className="card p-4 flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            className="input pl-9 text-sm"
            placeholder="Search ticket number, name, email, subject, or TX reference..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && loadTickets()}
          />
        </div>
        <select
          className="input md:w-56 text-sm"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          aria-label="Filter by support category"
        >
          <option value="all">All Categories</option>
          {SUPPORT_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        <button onClick={loadTickets} className="btn-secondary text-sm py-2.5 px-4">
          <RefreshCw className={clsx('w-4 h-4', loading && 'animate-spin')} /> Refresh
        </button>
      </div>

      {/* Table */}
      <div className="card overflow-hidden p-0">
        {loading ? (
          <div className="flex justify-center py-12">
            <div className="w-6 h-6 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
          </div>
        ) : !tickets.length ? (
          <div className="py-16 text-center">
            <LifeBuoy className="w-12 h-12 text-slate-700 mx-auto mb-3" />
            <p className="text-slate-400">No support tickets found</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-800">
                  <th className="text-xs text-slate-500 font-medium px-5 py-3.5 text-left">Ticket</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-3.5 text-left">User</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-3.5 text-left">Category &amp; Subject</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-3.5 text-left">Status</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-3.5 text-left">Submitted</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-3.5 text-left">Actions</th>
                </tr>
              </thead>
              <tbody>
                {tickets.map((t) => {
                  const stMeta = SUPPORT_STATUS_META[t.status] || SUPPORT_STATUS_META.open;
                  return (
                    <tr key={t.id} className="border-b border-slate-800/50 hover:bg-dark-800/40">
                      <td className="px-5 py-3.5">
                        <span className="font-mono text-xs text-brand-400 bg-brand-500/10 border border-brand-500/20 px-2 py-0.5 rounded">
                          {t.ticketNumber}
                        </span>
                        {t.transactionReference && (
                          <p className="text-[11px] font-mono text-slate-500 mt-1 max-w-[140px] truncate" title={t.transactionReference}>
                            Ref: {t.transactionReference}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="text-sm text-white">{t.name}</p>
                        <p className="text-xs text-slate-400">{t.email}</p>
                      </td>
                      <td className="px-4 py-3.5 max-w-xs">
                        <span className="text-[11px] text-slate-400 block">{t.categoryLabel}</span>
                        <p className="text-xs text-white font-medium truncate" title={t.subject}>
                          {t.subject}
                        </p>
                      </td>
                      <td className="px-4 py-3.5">
                        <span className={stMeta.badge}>{stMeta.label}</span>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-400 whitespace-nowrap">
                        {new Date(t.createdAt).toLocaleString()}
                      </td>
                      <td className="px-4 py-3.5">
                        <button
                          type="button"
                          onClick={() => openTicketModal(t)}
                          className="text-xs px-3 py-1.5 rounded-lg bg-dark-800 border border-slate-700 text-slate-200 hover:bg-slate-700 inline-flex items-center gap-1"
                        >
                          <Eye className="w-3.5 h-3.5" /> Manage
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Ticket Management Dialog */}
      <dialog
        ref={dialogRef}
        onClose={() => setSelected(null)}
        className="admin-dialog bg-dark-900 border border-slate-700 rounded-2xl p-0 max-w-xl w-full text-slate-100 shadow-2xl"
      >
        {selected && (
          <form onSubmit={handleSaveTicket} className="p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="font-mono text-xs text-brand-400">{selected.ticketNumber}</span>
                <h3 className="text-lg font-bold text-white mt-0.5">{selected.subject}</h3>
                <p className="text-xs text-slate-400">
                  From {selected.name} ({selected.email}) · {selected.categoryLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="text-slate-400 hover:text-white p-1"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {selected.transactionReference && (
              <div className="p-3 rounded-lg bg-dark-800 text-xs">
                <span className="text-slate-500 block">Transaction / Payment Reference</span>
                <span className="text-white font-mono break-all">{selected.transactionReference}</span>
              </div>
            )}

            <div className="p-4 rounded-xl bg-dark-800 border border-slate-700 space-y-1.5">
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">User Message</p>
              <p className="text-sm text-slate-200 whitespace-pre-wrap break-words">{selected.message}</p>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="label" htmlFor="ticketStatusSelect">Ticket Status</label>
                <select
                  id="ticketStatusSelect"
                  className="input text-sm"
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value)}
                >
                  <option value="open">Open</option>
                  <option value="in_progress">In Progress</option>
                  <option value="resolved">Resolved</option>
                  <option value="closed">Closed</option>
                </select>
              </div>
              <div className="flex items-end">
                <a
                  href={`mailto:${encodeURIComponent(selected.email)}?subject=${encodeURIComponent(`Re: [${selected.ticketNumber}] ${selected.subject}`)}`}
                  className="btn-secondary w-full text-xs py-3"
                >
                  <Mail className="w-4 h-4 text-brand-400" /> Reply via Email
                </a>
              </div>
            </div>

            <div>
              <label className="label" htmlFor="ticketAdminNotes">Internal Admin Notes</label>
              <textarea
                id="ticketAdminNotes"
                rows={3}
                className="input text-sm"
                placeholder="Record resolution steps or investigation notes..."
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="btn-secondary text-xs py-2 px-4"
              >
                Cancel
              </button>
              <button type="submit" disabled={saving} className="btn-primary text-xs py-2 px-5">
                {saving ? 'Saving...' : 'Update Ticket'}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
}
