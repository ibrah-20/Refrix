'use client';
import { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import {
  CheckCircle,
  XCircle,
  Clock,
  Loader2,
  Copy,
  ExternalLink,
  Search,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import { adminAPI } from '../../lib/api';
import { isValidBscTxHash, explorerTxUrl } from '../../lib/bsc';
import Money from '../Money';
import clsx from 'clsx';

const STATUS_FILTERS = [
  { id: 'pending', label: 'Pending' },
  { id: 'approved', label: 'Approved' },
  { id: 'processing', label: 'Processing' },
  { id: 'paid', label: 'Paid' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'all', label: 'All History' },
];

const STATUS_META = {
  pending: { label: 'Pending', cls: 'badge-yellow' },
  approved: { label: 'Approved', cls: 'inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-500/10 text-blue-400 border border-blue-500/20' },
  processing: { label: 'Processing', cls: 'badge-yellow' },
  paid: { label: 'Paid', cls: 'badge-green' },
  processed: { label: 'Paid', cls: 'badge-green' },
  rejected: { label: 'Rejected', cls: 'badge-red' },
};

export default function WithdrawalManagementTab({ onUpdated }) {
  const [status, setStatus] = useState('pending');
  const [search, setSearch] = useState('');
  const [withdrawals, setWithdrawals] = useState([]);
  const [counts, setCounts] = useState({});
  const [loading, setLoading] = useState(true);

  const [modal, setModal] = useState(null); // { type: 'pay'|'reject'|'approve'|'processing', item }
  const [txHash, setTxHash] = useState('');
  const [paymentConfirmed, setPaymentConfirmed] = useState(false);
  const [noteOrReason, setNoteOrReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [payoutReport, setPayoutReport] = useState(null);
  const [verifyingPayout, setVerifyingPayout] = useState(false);

  const loadWithdrawals = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await adminAPI.withdrawals({ status, search });
      setWithdrawals(data.withdrawals || []);
      setCounts(data.counts || {});
    } catch {
      toast.error('Failed to load withdrawals.');
    } finally {
      setLoading(false);
    }
  }, [status, search]);

  useEffect(() => {
    loadWithdrawals();
  }, [loadWithdrawals]);

  const openModal = (type, item) => {
    setModal({ type, item });
    setTxHash(item?.txHash || '');
    setPaymentConfirmed(false);
    setNoteOrReason('');
    setPayoutReport(item?.onchainVerificationData || null);
  };

  const closeModal = () => {
    setModal(null);
    setTxHash('');
    setPaymentConfirmed(false);
    setNoteOrReason('');
    setPayoutReport(null);
  };

  const handleVerifyPayoutOnChain = async () => {
    if (!modal?.item) return;
    const cleanTx = txHash.trim();
    if (!isValidBscTxHash(cleanTx)) {
      return toast.error('Enter a valid 66-character BNB Smart Chain payout hash starting with 0x.');
    }
    setVerifyingPayout(true);
    try {
      const { data } = await adminAPI.verifyWithdrawalPayoutOnChain(modal.item._id, cleanTx);
      setPayoutReport(data.report);
      if (data.report?.verifiedAll) {
        toast.success('Outgoing BEP20 payout verified on BNB Smart Chain!');
      } else if (data.report?.automatedAvailable) {
        toast.error(data.report?.message || 'BSC payout verification failed.');
      } else {
        toast(data.report?.message || 'RPC unavailable — verify manually on BscScan.');
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not verify payout on BNB Smart Chain.');
    } finally {
      setVerifyingPayout(false);
    }
  };

  const handleConfirm = async (e) => {
    e.preventDefault();
    if (!modal) return;
    const { type, item } = modal;
    setSubmitting(true);
    try {
      if (type === 'approve') {
        await adminAPI.approveWithdrawal(item._id, noteOrReason.trim() || null);
        toast.success('Withdrawal approved and queued for payout.');
      } else if (type === 'processing') {
        await adminAPI.markWithdrawalProcessing(item._id, noteOrReason.trim() || null);
        toast.success('Withdrawal marked as processing.');
      } else if (type === 'pay') {
        const cleanTx = txHash.trim();
        if (!isValidBscTxHash(cleanTx)) {
          setSubmitting(false);
          return toast.error('Enter a valid 66-character BNB Smart Chain payout TXID starting with 0x.');
        }
        if (!paymentConfirmed) {
          setSubmitting(false);
          return toast.error('Confirm that the USDT transfer has been sent on BNB Smart Chain (BEP20).');
        }
        await adminAPI.markWithdrawalPaid(item._id, {
          txHash: cleanTx,
          paymentConfirmed: true,
          adminNote: noteOrReason.trim() || null,
        });
        toast.success('Withdrawal verified & marked as paid.');
      } else if (type === 'reject') {
        if (!noteOrReason.trim()) {
          setSubmitting(false);
          return toast.error('Rejection reason is required.');
        }
        await adminAPI.rejectWithdrawal(item._id, noteOrReason.trim());
        toast.success('Withdrawal rejected and refunded to wallet.');
      }
      closeModal();
      await loadWithdrawals();
      onUpdated && onUpdated();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Action failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const copyAddr = (addr) => {
    navigator.clipboard.writeText(addr);
    toast.success('Copied.');
  };

  return (
    <div className="space-y-4">
      <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200">
        <strong>BNB Smart Chain (BEP20) Gas Notice:</strong> Outgoing BEP20 USDT payouts are sent manually from the company Trust Wallet and verified on-chain before marking as paid. Ensure the sending wallet holds a small BNB balance for BSC gas fees.
      </div>

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {STATUS_FILTERS.map((f) => {
            const count = f.id === 'all' ? undefined : counts[f.id] || 0;
            return (
              <button
                key={f.id}
                onClick={() => setStatus(f.id)}
                className={clsx(
                  'px-3.5 py-2 rounded-lg text-xs font-medium transition-colors',
                  status === f.id
                    ? 'bg-brand-500/20 text-brand-400 border border-brand-500/30'
                    : 'bg-dark-800 text-slate-400 border border-slate-700 hover:text-white'
                )}
              >
                {f.label}
                {count !== undefined ? ` (${count})` : ''}
              </button>
            );
          })}
        </div>

        <div className="flex gap-2">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              className="input pl-9 py-2 text-sm"
              placeholder="Search member, address, TXID..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadWithdrawals()}
            />
          </div>
          <button onClick={loadWithdrawals} className="btn-secondary py-2 px-4 text-xs">
            <RefreshCw className={clsx('w-3.5 h-3.5', loading && 'animate-spin')} /> Search
          </button>
        </div>
      </div>

      <div className="card overflow-hidden p-0">
        {loading ? (
          <div className="flex justify-center py-14">
            <div className="w-6 h-6 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
          </div>
        ) : !withdrawals.length ? (
          <div className="py-16 text-center">
            <CheckCircle className="w-12 h-12 text-slate-700 mx-auto mb-3" />
            <p className="text-slate-400">No withdrawals found in this status</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-800 text-left">
                  <th className="text-xs text-slate-500 font-medium px-6 py-4">Member</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-4">Amount</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-4">Payout Address (BEP20)</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-4">Requested</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-4">Status / TXID</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-4">Actions</th>
                </tr>
              </thead>
              <tbody>
                {withdrawals.map((w) => {
                  const meta = STATUS_META[w.status] || { label: w.status, cls: 'badge-yellow' };
                  return (
                    <tr key={w._id} className="border-b border-slate-800/50 hover:bg-dark-800/40">
                      <td className="px-6 py-4">
                        <p className="text-sm text-white font-medium">{w.user?.fullName}</p>
                        <p className="text-xs text-slate-500">{w.user?.email}</p>
                      </td>
                      <td className="px-4 py-4">
                        {w.currency === 'KES' ? (
                          <span className="text-slate-300 text-sm">
                            KES {w.amount?.usdt} <span className="text-xs text-slate-500">(legacy)</span>
                          </span>
                        ) : (
                          <Money amount={w.amount} size="sm" />
                        )}
                      </td>
                      <td className="px-4 py-4 max-w-[240px]">
                        {w.payoutAddress ? (
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-xs text-slate-300 break-all">{w.payoutAddress}</span>
                            <button onClick={() => copyAddr(w.payoutAddress)} className="text-slate-400 hover:text-white flex-shrink-0" aria-label="Copy address">
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">{w.phoneNumber || '—'}</span>
                        )}
                      </td>
                      <td className="px-4 py-4 text-xs text-slate-400">
                        {new Date(w.createdAt).toLocaleString()}
                      </td>
                      <td className="px-4 py-4 space-y-1">
                        <span className={meta.cls}>{meta.label}</span>
                        {w.txHash && (
                          <div className="flex items-center gap-1 text-[11px] font-mono text-emerald-300">
                            <span>{w.txHash.slice(0, 10)}...</span>
                            <a
                              href={w.explorerUrl || explorerTxUrl(w.txHash, w.network || 'BEP20')}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-brand-400 hover:text-brand-300"
                              aria-label={w.network === 'TRC20' ? 'Open on TronScan' : 'Open on BscScan'}
                            >
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                        )}
                        {w.rejectionReason && (
                          <p className="text-[11px] text-red-300 max-w-[200px] truncate" title={w.rejectionReason}>
                            {w.rejectionReason}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-4">
                        {(() => {
                          const isRetiredTrc20 = w.network === 'TRC20' || w.rail === 'usdt_trc20';
                          return (
                            <div className="flex flex-wrap gap-1.5">
                              {!isRetiredTrc20 && w.status === 'pending' && (
                                <button
                                  onClick={() => openModal('approve', w)}
                                  className="text-xs bg-blue-500/10 text-blue-300 border border-blue-500/20 px-2.5 py-1.5 rounded-lg hover:bg-blue-500/20 flex items-center gap-1"
                                >
                                  <CheckCircle className="w-3.5 h-3.5" /> Approve
                                </button>
                              )}
                              {!isRetiredTrc20 && ['pending', 'approved'].includes(w.status) && (
                                <button
                                  onClick={() => openModal('processing', w)}
                                  className="text-xs bg-amber-500/10 text-amber-300 border border-amber-500/20 px-2.5 py-1.5 rounded-lg hover:bg-amber-500/20 flex items-center gap-1"
                                >
                                  <Loader2 className="w-3.5 h-3.5" /> Processing
                                </button>
                              )}
                              {!isRetiredTrc20 && ['approved', 'processing'].includes(w.status) && (
                                <button
                                  onClick={() => openModal('pay', w)}
                                  className="text-xs bg-brand-500/10 text-brand-400 border border-brand-500/20 px-2.5 py-1.5 rounded-lg hover:bg-brand-500/20 flex items-center gap-1"
                                >
                                  <Send className="w-3.5 h-3.5" /> Mark Paid
                                </button>
                              )}
                              {['pending', 'approved', 'processing'].includes(w.status) && (
                                <button
                                  onClick={() => openModal('reject', w)}
                                  className="btn-danger text-xs py-1.5 px-2.5"
                                >
                                  <XCircle className="w-3.5 h-3.5" /> {isRetiredTrc20 ? 'Reject (TRC20 Retired)' : 'Reject'}
                                </button>
                              )}
                            </div>
                          );
                        })()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Withdrawal Action Modal */}
      {modal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleConfirm} className="bg-dark-900 border border-slate-700 rounded-2xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white">
                  {modal.type === 'approve' && 'Approve Withdrawal Request'}
                  {modal.type === 'processing' && 'Mark Withdrawal as Processing'}
                  {modal.type === 'pay' && 'Confirm BEP20 Payout & Record BSC TXID'}
                  {modal.type === 'reject' && 'Reject & Refund Withdrawal'}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {modal.item.user?.fullName} · {modal.item.amount?.usdt} USDT
                </p>
              </div>
              <button type="button" onClick={closeModal} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 bg-dark-800 rounded-xl text-xs space-y-1">
              <p className="text-slate-400">Member Payout Address ({modal.item.network || 'BEP20'}):</p>
              <p className="font-mono text-brand-300 break-all">{modal.item.payoutAddress || '—'}</p>
            </div>

            {modal.type === 'pay' && (
              <>
                <div>
                  <label className="label" htmlFor="payoutTxHash">Blockchain Payout TXID (0x + 64 hex chars) *</label>
                  <div className="flex gap-2">
                    <input
                      id="payoutTxHash"
                      className="input font-mono text-xs flex-1"
                      placeholder="0x... (BNB Smart Chain transaction hash)"
                      value={txHash}
                      onChange={(e) => {
                        setTxHash(e.target.value);
                        setPayoutReport(null);
                      }}
                      required
                    />
                    <button
                      type="button"
                      onClick={handleVerifyPayoutOnChain}
                      disabled={verifyingPayout || !isValidBscTxHash(txHash)}
                      className="btn-secondary text-xs px-3 whitespace-nowrap"
                    >
                      {verifyingPayout ? 'Checking…' : 'Verify BSC'}
                    </button>
                  </div>
                </div>
                {payoutReport && (
                  <div className="p-3 rounded-xl bg-dark-800 border border-slate-700 text-xs space-y-1">
                    {payoutReport.automatedAvailable ? (
                      <p className={payoutReport.verifiedAll ? 'text-emerald-400 font-semibold' : 'text-red-300 font-semibold'}>
                        {payoutReport.verifiedAll
                          ? `Verified on BSC (${payoutReport.observed?.amountUsdt || modal.item.amount?.usdt} USDT to ${payoutReport.observed?.to})`
                          : `${payoutReport.failureCode}: ${payoutReport.message}`}
                      </p>
                    ) : (
                      <p className="text-yellow-300">{payoutReport.message}</p>
                    )}
                  </div>
                )}
                <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={paymentConfirmed}
                    onChange={(e) => setPaymentConfirmed(e.target.checked)}
                    className="mt-0.5 rounded border-slate-600 bg-dark-900 text-brand-500"
                  />
                  <span>
                    I confirm that {modal.item.netAmount?.usdt || modal.item.amount?.usdt} USDT (BNB Smart Chain BEP20) has been sent on-chain to the member&apos;s address above.
                  </span>
                </label>
              </>
            )}

            <div>
              <label className="label" htmlFor="wdNoteReason">
                {modal.type === 'reject' ? 'Rejection Reason (Required) *' : 'Admin Note (Optional)'}
              </label>
              <textarea
                id="wdNoteReason"
                rows={3}
                className="input text-xs"
                value={noteOrReason}
                onChange={(e) => setNoteOrReason(e.target.value)}
                required={modal.type === 'reject'}
                placeholder={
                  modal.type === 'reject'
                    ? 'Explain why this request was rejected (funds will be refunded to member wallet)...'
                    : 'Optional note...'
                }
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={closeModal} className="btn-secondary text-xs py-2 px-4">
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className={clsx(modal.type === 'reject' ? 'btn-danger' : 'btn-primary', 'text-xs py-2 px-4')}
              >
                {submitting ? 'Saving…' : 'Confirm'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
