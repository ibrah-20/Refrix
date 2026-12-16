'use client';
import { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import {
  Search,
  ExternalLink,
  CheckCircle,
  XCircle,
  RefreshCw,
  Eye,
  Copy,
  ShieldCheck,
  AlertTriangle,
  X,
} from 'lucide-react';
import { adminAPI } from '../../lib/api';
import { explorerTxUrl, BSC_USDT_CONTRACT } from '../../lib/bsc';
import Money from '../Money';
import clsx from 'clsx';

const STATUS_FILTERS = [
  { id: 'pending_review', label: 'Pending Review' },
  { id: 'resubmission_requested', label: 'Resubmission' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'all', label: 'All History' },
];

const STATUS_BADGE = {
  pending_review: { label: 'Pending Review', cls: 'badge-yellow' },
  resubmission_requested: { label: 'Resubmission Requested', cls: 'badge-yellow' },
  approved: { label: 'Approved', cls: 'badge-green' },
  rejected: { label: 'Rejected', cls: 'badge-red' },
};

const CHECKLIST_ITEMS = [
  { key: 'contractVerified', label: `Correct USDT token contract (${BSC_USDT_CONTRACT.slice(0, 8)}...${BSC_USDT_CONTRACT.slice(-6)})` },
  { key: 'networkVerified', label: 'Correct BNB Smart Chain (BEP20) network (Chain ID 56)' },
  { key: 'amountVerified', label: 'Exact registration payment amount received' },
  { key: 'recipientVerified', label: 'Sent to official platform deposit wallet address' },
  { key: 'statusAndConfirmationsVerified', label: 'Successful on-chain status & confirmations' },
  { key: 'notPreviouslyCredited', label: 'Transaction has not been previously credited' },
];

const EMPTY_CHECKLIST = {
  contractVerified: false,
  networkVerified: false,
  amountVerified: false,
  recipientVerified: false,
  statusAndConfirmationsVerified: false,
  notPreviouslyCredited: false,
};

export default function PaymentVerificationTab({ onUpdated }) {
  const [status, setStatus] = useState('pending_review');
  const [search, setSearch] = useState('');
  const [payments, setPayments] = useState([]);
  const [counts, setCounts] = useState({});
  const [loading, setLoading] = useState(true);

  const [selected, setSelected] = useState(null);
  const [evidenceSrc, setEvidenceSrc] = useState('');
  const [loadingEvidence, setLoadingEvidence] = useState(false);

  const [checklist, setChecklist] = useState({ ...EMPTY_CHECKLIST });
  const [adminNote, setAdminNote] = useState('');
  const [actionMode, setActionMode] = useState(null); // null | 'reject' | 'resubmit'
  const [reason, setReason] = useState('');
  const [onchainReport, setOnchainReport] = useState(null);
  const [checkingChain, setCheckingChain] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const loadPayments = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await adminAPI.payments({ status, search });
      setPayments(data.payments || []);
      setCounts(data.counts || {});
    } catch {
      toast.error('Failed to load registration payments.');
    } finally {
      setLoading(false);
    }
  }, [status, search]);

  useEffect(() => {
    loadPayments();
  }, [loadPayments]);

  useEffect(() => {
    if (!selected) return undefined;
    let alive = true;
    let createdUrl = '';
    setLoadingEvidence(true);
    setEvidenceSrc('');
    adminAPI
      .paymentEvidenceBlob(selected.id)
      .then((res) => {
        if (!alive) return;
        createdUrl = URL.createObjectURL(res.data);
        setEvidenceSrc(createdUrl);
      })
      .catch(() => {
        if (alive) toast.error('Could not load screenshot evidence.');
      })
      .finally(() => {
        if (alive) setLoadingEvidence(false);
      });

    return () => {
      alive = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [selected?.id]);

  const openModal = (p) => {
    setSelected(p);
    setChecklist(p.verificationChecklist || { ...EMPTY_CHECKLIST });
    setAdminNote(p.adminNote || '');
    setActionMode(null);
    setReason('');
    setOnchainReport(p.onchainVerificationData || null);
  };

  const closeModal = () => {
    setSelected(null);
    setEvidenceSrc('');
    setActionMode(null);
    setReason('');
    setOnchainReport(null);
  };

  const handleCheckOnChain = async () => {
    if (!selected) return;
    setCheckingChain(true);
    try {
      const { data } = await adminAPI.verifyPaymentOnChain(selected.id);
      setOnchainReport(data.report);
      if (data.report?.automatedAvailable && data.report?.checks) {
        setChecklist((prev) => ({
          ...prev,
          contractVerified: !!data.report.checks.contractVerified,
          networkVerified: !!data.report.checks.networkVerified,
          amountVerified: !!data.report.checks.amountVerified,
          recipientVerified: !!data.report.checks.recipientVerified,
          statusAndConfirmationsVerified: !!data.report.checks.statusAndConfirmationsVerified,
        }));
      }
      toast.success(
        data.report?.automatedAvailable
          ? data.report?.verifiedAll
            ? 'BNB Smart Chain verification passed — all checks matched.'
            : `BSC check completed: ${data.report?.failureCode || 'verification mismatch'}.`
          : 'Manual verification required — inspect transaction on BscScan.'
      );
    } catch {
      toast.error('Failed to query BNB Smart Chain verification service.');
    } finally {
      setCheckingChain(false);
    }
  };

  const allChecked = CHECKLIST_ITEMS.every((item) => checklist[item.key] === true);

  const handleApprove = async () => {
    if (!selected || !allChecked) return;
    setSubmitting(true);
    try {
      const { data } = await adminAPI.approvePayment(selected.id, {
        verificationChecklist: checklist,
        adminNote,
      });
      toast.success(`Approved! Activated account with referral code ${data.user?.referralCode}.`);
      closeModal();
      await loadPayments();
      onUpdated && onUpdated();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Approval failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReasonSubmit = async (e) => {
    e.preventDefault();
    if (!selected || !reason.trim()) return toast.error('Please enter a reason.');
    setSubmitting(true);
    try {
      if (actionMode === 'reject') {
        await adminAPI.rejectPayment(selected.id, { reason: reason.trim(), adminNote });
        toast.success('Payment rejected.');
      } else {
        await adminAPI.requestPaymentResubmission(selected.id, { reason: reason.trim(), adminNote });
        toast.success('Resubmission requested from member.');
      }
      closeModal();
      await loadPayments();
      onUpdated && onUpdated();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Action failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const copyTx = (tx) => {
    navigator.clipboard.writeText(tx);
    toast.success('TXID copied.');
  };

  return (
    <div className="space-y-4">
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
              placeholder="Search user or TXID..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadPayments()}
            />
          </div>
          <button onClick={loadPayments} className="btn-secondary py-2 px-4 text-xs">
            <RefreshCw className={clsx('w-3.5 h-3.5', loading && 'animate-spin')} /> Search
          </button>
        </div>
      </div>

      <div className="card overflow-hidden p-0">
        {loading ? (
          <div className="flex justify-center py-14">
            <div className="w-6 h-6 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
          </div>
        ) : !payments.length ? (
          <div className="py-16 text-center">
            <ShieldCheck className="w-12 h-12 text-slate-700 mx-auto mb-3" />
            <p className="text-slate-400">No registration payments in this view</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-800 text-left">
                  <th className="text-xs text-slate-500 font-medium px-6 py-4">Member</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-4">Amount</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-4">TXID</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-4">Submitted</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-4">Status</th>
                  <th className="text-xs text-slate-500 font-medium px-4 py-4">Actions</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => {
                  const badge = STATUS_BADGE[p.status] || { label: p.status, cls: 'badge-yellow' };
                  return (
                    <tr key={p.id} className="border-b border-slate-800/50 hover:bg-dark-800/40">
                      <td className="px-6 py-4">
                        <p className="text-sm text-white font-medium">{p.user?.fullName}</p>
                        <p className="text-xs text-slate-500">{p.user?.email} · {p.user?.phone}</p>
                      </td>
                      <td className="px-4 py-4">
                        <Money amount={p.amount} size="sm" />
                        <span className="text-[11px] text-slate-500 block">{p.network}</span>
                      </td>
                      <td className="px-4 py-4 max-w-[220px]">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs text-slate-300 truncate" title={p.txHash}>
                            {p.txHash.slice(0, 10)}...{p.txHash.slice(-8)}
                          </span>
                          <button onClick={() => copyTx(p.txHash)} className="text-slate-400 hover:text-white" aria-label="Copy TXID">
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <a
                            href={p.explorerUrl || explorerTxUrl(p.txHash, p.network || 'BEP20')}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-brand-400 hover:text-brand-300"
                            aria-label={p.network === 'TRC20' ? 'Open on TronScan' : 'Open on BscScan'}
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      </td>
                      <td className="px-4 py-4 text-xs text-slate-400">
                        {new Date(p.createdAt).toLocaleString()}
                      </td>
                      <td className="px-4 py-4">
                        <span className={badge.cls}>{badge.label}</span>
                      </td>
                      <td className="px-4 py-4">
                        <button
                          onClick={() => openModal(p)}
                          className="btn-secondary text-xs py-1.5 px-3"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          {p.status === 'pending_review' ? 'Verify' : 'Details'}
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

      {/* Verification & Evidence Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true">
          <div className="bg-dark-900 border border-slate-700 rounded-2xl max-w-4xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
              <div>
                <h3 className="text-lg font-bold text-white">Registration Payment Verification</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {selected.user?.fullName} ({selected.user?.email}) · Submitted {new Date(selected.createdAt).toLocaleString()}
                </p>
              </div>
              <button onClick={closeModal} className="text-slate-400 hover:text-white" aria-label="Close modal">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 bg-yellow-500/10 border border-yellow-500/30 rounded-xl text-xs text-yellow-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-yellow-400 flex-shrink-0 mt-0.5" />
              <span>
                <strong>Security requirement:</strong> A screenshot alone is never sufficient. Verify the TXID via BNB Smart Chain (BEP20) RPC or BscScan and confirm every check below before approving.
              </span>
            </div>

            {selected.network === 'TRC20' && (
              <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-400 flex-shrink-0 mt-0.5" />
                <span>
                  <strong>TRON (TRC20) Retired:</strong> Refrix now accepts only BNB Smart Chain (BEP20) payments. Legacy TRC20 submissions are retained for audit history and cannot be verified on BSC or approved — request resubmission or reject instead.
                </span>
              </div>
            )}

            <div className="grid lg:grid-cols-2 gap-6">
              {/* Left: Screenshot evidence + details */}
              <div className="space-y-4">
                <div className="p-3 bg-dark-800 rounded-xl border border-slate-700 space-y-2 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-400">Expected Amount</span>
                    <span className="text-white font-semibold">{selected.rawAmount} USDT ({selected.network || 'BEP20'})</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Expected Deposit Address</span>
                    <span className="font-mono text-brand-300 break-all">{selected.depositAddress}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Expected USDT Contract</span>
                    <span className="font-mono text-slate-300 break-all">{selected.tokenContract}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Submitted TXID</span>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="font-mono text-white break-all flex-1">{selected.txHash}</span>
                      <button onClick={() => copyTx(selected.txHash)} className="text-slate-400 hover:text-white">
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <a
                    href={selected.explorerUrl || explorerTxUrl(selected.txHash, selected.network || 'BEP20')}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-secondary text-xs py-2 px-3"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Open in {selected.network === 'TRC20' ? 'TronScan' : 'BscScan'}
                  </a>
                  {selected.network !== 'TRC20' && (
                    <button
                      type="button"
                      onClick={handleCheckOnChain}
                      disabled={checkingChain}
                      className="btn-secondary text-xs py-2 px-3"
                    >
                      <RefreshCw className={clsx('w-3.5 h-3.5', checkingChain && 'animate-spin')} />
                      {checkingChain ? 'Checking BSC RPC…' : 'Verify on BSC'}
                    </button>
                  )}
                </div>

                {onchainReport && (
                  <div className="p-3 bg-dark-800 rounded-xl border border-slate-700 text-xs space-y-1.5">
                    <p className="font-semibold text-white">On-Chain Check Result</p>
                    {onchainReport.automatedAvailable ? (
                      <div className="space-y-1 text-slate-300">
                        <p>
                          Result:{' '}
                          {onchainReport.verifiedAll ? (
                            <span className="text-emerald-400 font-semibold">All automated BSC checks matched</span>
                          ) : (
                            <span className="text-yellow-400 font-semibold">
                              {onchainReport.failureCode || 'Mismatch / incomplete'} — {onchainReport.message}
                            </span>
                          )}
                        </p>
                        {onchainReport.observed && (
                          <div className="font-mono text-[11px] break-all space-y-0.5 text-slate-300">
                            <p>
                              Status: {onchainReport.observed.status || '—'} · Confirmations:{' '}
                              {onchainReport.confirmations ?? onchainReport.observed.confirmations ?? 0}/
                              {onchainReport.requiredConfirmations ?? 15}
                            </p>
                            <p>
                              Amount: {onchainReport.observed.amountUsdt ?? onchainReport.observed.amount ?? '—'} USDT · Contract:{' '}
                              {onchainReport.observed.tokenContract || '—'}
                            </p>
                            <p>
                              To: {onchainReport.observed.to || onchainReport.observed.recipient || '—'}
                            </p>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-slate-400">{onchainReport.message || onchainReport.error}</p>
                    )}
                  </div>
                )}

                <div className="p-3 bg-dark-800 rounded-xl border border-slate-700">
                  <p className="text-xs text-slate-400 mb-2">Uploaded Payment Screenshot</p>
                  {loadingEvidence ? (
                    <div className="py-12 flex justify-center">
                      <div className="w-6 h-6 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
                    </div>
                  ) : evidenceSrc ? (
                    <img src={evidenceSrc} alt="Payment evidence" className="max-h-72 rounded-lg object-contain mx-auto" />
                  ) : (
                    <p className="text-xs text-red-400 py-6 text-center">Unable to load screenshot.</p>
                  )}
                </div>
              </div>

              {/* Right: 6-point verification checklist & actions */}
              <div className="space-y-4">
                <div className="p-4 bg-dark-800 rounded-xl border border-slate-700 space-y-3">
                  <h4 className="text-sm font-semibold text-white">Mandatory Blockchain Verification Checklist</h4>
                  <div className="space-y-2.5">
                    {CHECKLIST_ITEMS.map((item) => (
                      <label key={item.key} className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={selected.status !== 'pending_review'}
                          checked={!!checklist[item.key]}
                          onChange={(e) => setChecklist((c) => ({ ...c, [item.key]: e.target.checked }))}
                          className="mt-0.5 rounded border-slate-600 bg-dark-900 text-brand-500 focus:ring-brand-500"
                        />
                        <span>{item.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="label" htmlFor="adminPaymentNote">Admin Verification Note (Optional)</label>
                  <textarea
                    id="adminPaymentNote"
                    rows={2}
                    disabled={selected.status !== 'pending_review'}
                    value={adminNote}
                    onChange={(e) => setAdminNote(e.target.value)}
                    className="input text-xs"
                    placeholder="Optional audit note (e.g. block number or BscScan reference)"
                  />
                </div>

                {selected.rejectionReason && (
                  <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl text-xs text-red-200">
                    <strong>Decision reason:</strong> {selected.rejectionReason}
                  </div>
                )}

                {selected.status === 'pending_review' && !actionMode && (
                  <div className="space-y-2 pt-2">
                    {selected.network !== 'TRC20' && (
                      <>
                        <button
                          type="button"
                          disabled={!allChecked || submitting}
                          onClick={handleApprove}
                          className="btn-primary w-full text-sm py-2.5"
                        >
                          <CheckCircle className="w-4 h-4" />
                          {submitting ? 'Approving & Activating…' : 'Approve Payment & Activate Account'}
                        </button>
                        {!allChecked && (
                          <p className="text-[11px] text-slate-400 text-center">
                            Confirm all 6 blockchain checks above to enable approval.
                          </p>
                        )}
                      </>
                    )}
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setActionMode('resubmit')}
                        className="btn-secondary text-xs py-2 px-3"
                      >
                        <RefreshCw className="w-3.5 h-3.5" /> Request Resubmission
                      </button>
                      <button
                        type="button"
                        onClick={() => setActionMode('reject')}
                        className="btn-danger text-xs py-2 px-3"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Reject Payment
                      </button>
                    </div>
                  </div>
                )}

                {selected.status === 'pending_review' && actionMode && (
                  <form onSubmit={handleReasonSubmit} className="p-4 bg-dark-800 rounded-xl border border-slate-700 space-y-3">
                    <p className="text-xs font-semibold text-white">
                      {actionMode === 'reject' ? 'Reject Payment' : 'Request Payment Resubmission'}
                    </p>
                    <textarea
                      rows={3}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      className="input text-xs"
                      placeholder={
                        actionMode === 'reject'
                          ? 'Explain why this payment is rejected (shown to member)...'
                          : 'Explain what screenshot or TXID correction is needed (shown to member)...'
                      }
                      required
                    />
                    <div className="flex gap-2">
                      <button type="submit" disabled={submitting} className="btn-primary text-xs py-2 px-4">
                        {submitting ? 'Saving…' : actionMode === 'reject' ? 'Confirm Reject' : 'Send Request'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActionMode(null);
                          setReason('');
                        }}
                        className="btn-secondary text-xs py-2 px-4"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
