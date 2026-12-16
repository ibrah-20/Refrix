'use client';
import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import {
  Copy,
  CheckCircle,
  Clock,
  AlertTriangle,
  Upload,
  ExternalLink,
  XCircle,
  RefreshCw,
  ShieldCheck,
  ArrowRight,
  Image as ImageIcon,
} from 'lucide-react';
import useAuthStore from '../../lib/store';
import { authAPI, paymentAPI } from '../../lib/api';
import { isValidBscTxHash, explorerTxUrl } from '../../lib/bsc';
import { OFFICIAL_SUPPORT_EMAIL } from '../../lib/constants';
import Money, { FxNote } from '../../components/Money';
import AddressQr from '../../components/AddressQr';
import UsdtDepositGuide from '../../components/UsdtDepositGuide';
import RecommendedExchanges from '../../components/RecommendedExchanges';
import clsx from 'clsx';

const STATUS_META = {
  pending_review: {
    label: 'Pending Verification',
    badge: 'badge-yellow',
    title: 'Payment Submitted — Awaiting BNB Smart Chain Verification',
    desc: 'Your transaction hash and screenshot are in the verification queue. Refrix verifies transactions on BNB Smart Chain (BEP20) before activating your account.',
    boxClass: 'bg-yellow-500/10 border-yellow-500/30 text-yellow-200',
    icon: Clock,
  },
  resubmission_requested: {
    label: 'Resubmission Requested',
    badge: 'badge-yellow',
    title: 'Action Required — Please Resubmit Payment Evidence',
    desc: 'An administrator reviewed your submission and requested updated proof.',
    boxClass: 'bg-amber-500/10 border-amber-500/30 text-amber-200',
    icon: RefreshCw,
  },
  rejected: {
    label: 'Rejected',
    badge: 'badge-red',
    title: 'Registration Payment Rejected',
    desc: 'Your previous payment submission could not be verified. Review the reason below and submit a valid BEP20 transaction.',
    boxClass: 'bg-red-500/10 border-red-500/30 text-red-200',
    icon: XCircle,
  },
  approved: {
    label: 'Approved',
    badge: 'badge-green',
    title: 'Account Activated',
    desc: 'Your payment has been verified on BNB Smart Chain (BEP20). Your referral code and dashboard are now unlocked.',
    boxClass: 'bg-brand-500/10 border-brand-500/30 text-brand-200',
    icon: CheckCircle,
  },
};

function makeIdempotencyKey() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `pay_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

export default function RegistrationPaymentPage() {
  const { user, setUser } = useAuthStore();
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [copiedAddr, setCopiedAddr] = useState(false);

  const [txHash, setTxHash] = useState('');
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(makeIdempotencyKey);

  const [evidenceUrls, setEvidenceUrls] = useState({});
  const [resendingEmail, setResendingEmail] = useState(false);

  const handleResendVerification = async () => {
    setResendingEmail(true);
    try {
      const { data } = await authAPI.resendVerification();
      toast.success(data.message || 'Verification email sent.');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not send verification email.');
    } finally {
      setResendingEmail(false);
    }
  };

  const loadInfo = useCallback(async () => {
    setLoading(true);
    try {
      const [meRes, infoRes] = await Promise.all([
        authAPI.getMe().catch(() => null),
        paymentAPI.getRegistrationInfo(),
      ]);
      if (meRes?.data?.user) setUser(meRes.data.user);
      setInfo(infoRes.data);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load registration payment details.');
    } finally {
      setLoading(false);
    }
  }, [setUser]);

  useEffect(() => {
    loadInfo();
  }, [loadInfo]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    let active = true;
    const created = [];
    const latest = info?.latestPayment;
    if (latest?.id && !evidenceUrls[latest.id]) {
      paymentAPI
        .getEvidenceBlob(latest.id)
        .then((res) => {
          if (!active) return;
          const url = URL.createObjectURL(res.data);
          created.push(url);
          setEvidenceUrls((prev) => ({ ...prev, [latest.id]: url }));
        })
        .catch(() => {});
    }
    return () => {
      active = false;
      created.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [info?.latestPayment?.id]);

  const handleCopyAddress = () => {
    if (!info?.depositAddress) return;
    navigator.clipboard.writeText(info.depositAddress);
    setCopiedAddr(true);
    toast.success('BNB Smart Chain (BEP20) deposit address copied!');
    setTimeout(() => setCopiedAddr(false), 2000);
  };

  const handleFileChange = (e) => {
    const selected = e.target.files?.[0];
    if (!selected) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(selected.type)) {
      toast.error('Please upload a PNG, JPEG, or WebP screenshot.');
      return;
    }
    if (selected.size > 5 * 1024 * 1024) {
      toast.error('Screenshot must be 5 MB or smaller.');
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(selected);
    setPreviewUrl(URL.createObjectURL(selected));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const cleanTx = txHash.trim();
    if (!isValidBscTxHash(cleanTx)) {
      return toast.error('Enter a valid 66-character BNB Smart Chain transaction hash starting with 0x.');
    }
    if (!file) {
      return toast.error('Please attach your payment confirmation screenshot.');
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('txHash', cleanTx);
      formData.append('screenshot', file);
      formData.append('idempotencyKey', idempotencyKey);

      await paymentAPI.submitRegistrationPayment(formData, idempotencyKey);
      toast.success('Payment evidence submitted for admin verification.');
      setTxHash('');
      setFile(null);
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        setPreviewUrl('');
      }
      setIdempotencyKey(makeIdempotencyKey());
      await loadInfo();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not submit payment evidence.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-8 h-8 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin" />
      </div>
    );
  }

  const isAdmin = user?.role === 'admin' || info?.isAdmin;
  const isActivated = isAdmin || (user?.accountStatus === 'active' && user?.isPaid) || info?.isPaid;
  const latest = info?.latestPayment;
  const hasPendingReview = latest?.status === 'pending_review';
  const canSubmit = !isActivated && !hasPendingReview && info?.depositAddressConfigured;

  const statusMeta = latest ? STATUS_META[latest.status] : null;
  const StatusIcon = statusMeta?.icon || AlertTriangle;

  return (
    <div className="space-y-6 animate-in">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Registration Payment Verification</h1>
          <p className="text-slate-400 text-sm mt-1">
            Pay the one-time activation fee in USDT on BNB Smart Chain (BEP20) to unlock your referral link and wallet.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 self-start">
          {!isActivated && (
            <a href="#how-to-pay-usdt" className="btn-secondary text-sm py-2 px-4">
              How to Pay Using USDT (BEP20)
            </a>
          )}
          <button onClick={loadInfo} className="btn-secondary text-sm py-2 px-4">
            <RefreshCw className="w-4 h-4" /> Refresh Status
          </button>
        </div>
      </div>

      {/* Activated banner */}
      {isActivated && (
        <div className="p-5 bg-brand-500/10 border border-brand-500/30 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <CheckCircle className="w-6 h-6 text-brand-400 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-brand-300">
                {isAdmin ? 'Administrator Account (Exempt from Registration Fee)' : 'Your Account Is Activated'}
              </p>
              <p className="text-sm text-slate-300 mt-1">
                {user?.referralCode
                  ? `Your referral code is ${user.referralCode}. Full dashboard, referral earnings, and withdrawal tools are unlocked.`
                  : 'Full platform access is unlocked.'}
              </p>
            </div>
          </div>
          <Link href={isAdmin ? '/admin' : '/dashboard'} className="btn-primary text-sm py-2.5 px-5 whitespace-nowrap">
            Go to {isAdmin ? 'Admin Panel' : 'Dashboard'} <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      )}

      {/* Unactivated status banner */}
      {!isActivated && !latest && (
        <div className="p-4 bg-yellow-500/10 border border-yellow-500/30 rounded-xl flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-yellow-400 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-yellow-300">Account Status: Pending Payment</p>
            <p className="text-xs text-yellow-200/80 mt-1">
              Send the exact registration fee below, then submit your 0x BNB Smart Chain transaction hash (TXID) and confirmation screenshot. Your referral code will be generated immediately once verified on-chain.
            </p>
          </div>
        </div>
      )}

      {!isActivated && latest && statusMeta && (
        <div className={clsx('p-5 border rounded-xl space-y-2', statusMeta.boxClass)}>
          <div className="flex items-start gap-3">
            <StatusIcon className="w-5 h-5 flex-shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold text-sm">{statusMeta.title}</p>
                <span className={statusMeta.badge}>{statusMeta.label}</span>
              </div>
              <p className="text-xs opacity-90 mt-1">{statusMeta.desc}</p>
              {latest.rejectionReason && (
                <div className="mt-3 p-3 rounded-lg bg-dark-950/60 border border-white/10 text-xs">
                  <span className="font-semibold text-white">Reviewer note / reason: </span>
                  <span className="text-slate-200">{latest.rejectionReason}</span>
                </div>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-4 text-xs">
                <span className="font-mono break-all text-slate-300">TXID: {latest.txHash}</span>
                <a
                  href={latest.explorerUrl || explorerTxUrl(latest.txHash, latest.network || 'BEP20')}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-brand-400 hover:text-brand-300 underline"
                >
                  View on {latest.network === 'TRC20' ? 'TronScan' : 'BscScan'} <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Payment instructions & official platform wallet */}
      {!isActivated && (
        <div className="card space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <p className="text-xs text-slate-400 uppercase tracking-wider">Required Registration Fee (Net Received)</p>
              <div className="mt-1 flex flex-wrap items-baseline gap-2">
                <Money amount={info?.registrationFee} size="xl" />
                <span className="text-xs font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 rounded-full">
                  Net amount Refrix must receive
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <span className="px-3 py-1 rounded-full text-xs font-semibold bg-brand-500/15 text-brand-400 border border-brand-500/30">
                Currency: {info?.currency || 'USDT'}
              </span>
              <span className="px-3 py-1 rounded-full text-xs font-semibold bg-blue-500/15 text-blue-300 border border-blue-500/30">
                Network: {info?.networkName || `BNB Smart Chain (${info?.network || 'BEP20'})`}
              </span>
            </div>
          </div>

          {!info?.depositAddressConfigured ? (
            <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-xl text-sm text-red-300">
              Official platform deposit wallet address is not configured yet. Please contact an administrator before sending funds.
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row gap-6 items-center sm:items-start">
              <AddressQr value={info.depositAddress} />
              <div className="flex-1 w-full min-w-0 space-y-4">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                    <label className="label mb-0">Official Refrix Deposit Wallet Address</label>
                    <span className="text-[11px] font-semibold text-amber-300 bg-amber-500/10 border border-amber-500/25 px-2 py-0.5 rounded-full">
                      BNB Smart Chain (BEP20) Only
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      readOnly
                      value={info.depositAddress}
                      className="input font-mono text-xs sm:text-sm flex-1 min-w-0 text-brand-300"
                    />
                    <button
                      type="button"
                      onClick={handleCopyAddress}
                      className={clsx('btn-primary px-4 py-2.5 text-sm', copiedAddr && 'bg-emerald-600')}
                      aria-label="Copy wallet address"
                    >
                      {copiedAddr ? <CheckCircle className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      <span className="hidden sm:inline">{copiedAddr ? 'Copied' : 'Copy Address'}</span>
                    </button>
                  </div>
                  <p className="text-xs text-amber-300/90 mt-1.5">
                    This is Refrix&apos;s official receiving wallet for registration fees. Send <strong>USDT on BNB Smart Chain (BEP20)</strong> only from any compatible wallet or exchange — sending on the wrong network can result in permanent loss of funds.
                  </p>
                </div>

                <div className="text-xs text-slate-400 space-y-1">
                  <p className="text-slate-300 leading-relaxed">{info.instructions}</p>
                </div>

                <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-100 space-y-1.5">
                  <p className="font-semibold text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                    Important: Send Enough to Deliver {info.registrationFee?.usdt || '4.00'} USDT Net
                  </p>
                  <p className="leading-relaxed text-amber-100/90">
                    Refrix requires a full <strong className="text-white">{info.registrationFee?.usdt || '4.00'} USDT NET</strong> received in the platform wallet.
                    You can send USDT from any compatible wallet or exchange that supports BNB Smart Chain (BEP20). Some exchanges (for example, Binance) deduct their withdrawal fee from the amount you enter instead of adding it on top.
                  </p>
                  <p className="leading-relaxed text-amber-100/90">
                    <strong className="text-white">Illustrative example:</strong> If your exchange shows a{' '}
                    <span className="font-mono">0.01 USDT</span> network fee deducted from the entered amount, enter{' '}
                    <strong className="text-white font-mono">
                      {(Number(info.registrationFee?.usdt || 4) + 0.01).toFixed(2)} USDT
                    </strong>{' '}
                    so the exchange&apos;s <em>Receive Amount</em> displays{' '}
                    <strong className="text-white font-mono">
                      {Number(info.registrationFee?.usdt || 4).toFixed(2)} USDT
                    </strong>
                    . Always verify the live fee and Receive Amount shown by your exchange before confirming (exchange fees can change). Transfers underpaying (such as <span className="font-mono">3.99 USDT</span> received) cannot be approved.
                  </p>
                </div>

                <div className="p-3 rounded-lg bg-dark-800 border border-slate-700/70 text-xs text-slate-300 space-y-1.5">
                  <p className="font-semibold text-white flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-brand-400" /> Payment Instructions
                  </p>
                  <ol className="list-decimal list-inside space-y-1 text-slate-400">
                    <li>
                      Ensure Refrix receives exactly <strong className="text-white">{info.registrationFee?.usdt} USDT NET</strong> using the{' '}
                      <strong className="text-white">BNB Smart Chain (BEP20)</strong> network from any compatible wallet or exchange (add your wallet or exchange&apos;s withdrawal fee if it is deducted from the entered amount).
                    </li>
                    <li>Copy the 66-character <strong className="text-white">0x...</strong> transaction hash (TXID) from your wallet or exchange (for example, Binance, Trust Wallet, or BscScan).</li>
                    <li>Take a clear screenshot of the completed transfer confirmation and upload both below.</li>
                  </ol>
                </div>
              </div>
            </div>
          )}

          <FxNote fx={info?.fx} />
        </div>
      )}

      {/* Recommended BEP20-Compatible Exchanges (immediately below deposit wallet, above proof form) */}
      {!isActivated && <RecommendedExchanges />}

      {/* Submission form */}
      {canSubmit && (
        <form onSubmit={handleSubmit} className="card space-y-5">
          <div>
            <h2 className="text-lg font-semibold text-white">Submit Payment Proof</h2>
            <p className="text-xs text-slate-400 mt-1">
              Each blockchain TXID can only be submitted once. Screenshots alone are never approved without on-chain TXID verification.
            </p>
          </div>

          <div>
            <label className="label" htmlFor="txHash">Blockchain Transaction ID (TXID) *</label>
            <input
              id="txHash"
              name="txHash"
              value={txHash}
              onChange={(e) => setTxHash(e.target.value)}
              placeholder="0x... (66-character BNB Smart Chain transaction hash)"
              className="input font-mono text-sm"
              required
            />
            {txHash && !isValidBscTxHash(txHash) && (
              <p className="text-xs text-yellow-400 mt-1">Must be a valid 66-character BNB Smart Chain hash starting with 0x.</p>
            )}
          </div>

          <div>
            <label className="label" htmlFor="screenshot">Payment Confirmation Screenshot (PNG, JPEG, WebP · max 5 MB) *</label>
            <label
              htmlFor="screenshot"
              className="mt-1 flex flex-col items-center justify-center border-2 border-dashed border-slate-700 hover:border-brand-500/50 rounded-xl p-6 bg-dark-800/60 cursor-pointer transition-colors"
            >
              <Upload className="w-7 h-7 text-brand-400 mb-2" />
              <span className="text-sm text-white font-medium">
                {file ? file.name : 'Click to select payment confirmation screenshot'}
              </span>
              <span className="text-xs text-slate-500 mt-1">
                {file ? `${(file.size / 1024).toFixed(1)} KB` : 'PNG, JPG, or WebP up to 5 MB'}
              </span>
              <input
                id="screenshot"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>

            {previewUrl && (
              <div className="mt-3 p-3 bg-dark-800 rounded-xl border border-slate-700">
                <p className="text-xs text-slate-400 mb-2">Screenshot preview</p>
                <img src={previewUrl} alt="Payment confirmation preview" className="max-h-64 rounded-lg object-contain mx-auto" />
              </div>
            )}
          </div>

          <button type="submit" disabled={submitting} className="btn-primary w-full">
            {submitting ? 'Uploading & Submitting…' : 'Submit Payment for Verification'}
          </button>
        </form>
      )}

      {/* Step-by-Step USDT (BEP20) Deposit Guide */}
      {!isActivated && <UsdtDepositGuide fee={info?.registrationFee?.usdt} />}

      {/* Email verification & Payment support */}
      {user && user.emailVerified === false && (
        <div className="p-4 rounded-xl bg-blue-500/10 border border-blue-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-slate-200">
            Please confirm your email (<span className="font-mono text-white">{user.email}</span>) so you receive payment verification updates.
          </p>
          <button
            type="button"
            disabled={resendingEmail}
            onClick={handleResendVerification}
            className="btn-secondary text-xs py-1.5 px-3 whitespace-nowrap"
          >
            {resendingEmail ? 'Sending...' : 'Resend Email Link'}
          </button>
        </div>
      )}

      <div className="card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-slate-800">
        <p className="text-xs text-slate-400">
          Need help with your registration payment or verification? Contact Refrix Support at{' '}
          <a href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`} className="text-brand-400 hover:text-brand-300 font-medium">
            {OFFICIAL_SUPPORT_EMAIL}
          </a>
          .
        </p>
        <Link href="/support" className="btn-secondary text-xs py-1.5 px-3 whitespace-nowrap self-start sm:self-auto">
          Contact Support
        </Link>
      </div>

      {/* Latest uploaded evidence preview */}
      {latest && evidenceUrls[latest.id] && (
        <div className="card space-y-3">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <ImageIcon className="w-4 h-4 text-brand-400" /> Submitted Payment Screenshot
          </h2>
          <div className="p-3 bg-dark-800 rounded-xl border border-slate-800">
            <img
              src={evidenceUrls[latest.id]}
              alt="Submitted registration payment evidence"
              className="max-h-80 rounded-lg object-contain mx-auto"
            />
          </div>
        </div>
      )}

      {/* Submission history */}
      {info?.paymentHistory?.length > 0 && (
        <div className="card space-y-4">
          <h2 className="font-semibold text-white">Submission History</h2>
          <div className="space-y-3">
            {info.paymentHistory.map((p) => {
              const meta = STATUS_META[p.status] || { label: p.status, badge: 'badge-yellow' };
              return (
                <div key={p.id} className="p-4 bg-dark-800 rounded-xl border border-slate-800 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Money amount={p.amount} size="sm" />
                    <span className={meta.badge}>{meta.label}</span>
                  </div>
                  <div className="text-xs text-slate-400 font-mono break-all">
                    TXID: {p.txHash}
                  </div>
                  {p.rejectionReason && (
                    <p className="text-xs text-red-300">Reason: {p.rejectionReason}</p>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                    <span>Submitted {new Date(p.createdAt).toLocaleString()}</span>
                    <a
                      href={p.explorerUrl || explorerTxUrl(p.txHash, p.network || 'BEP20')}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-brand-400 hover:text-brand-300 inline-flex items-center gap-1"
                    >
                      {p.network === 'TRC20' ? 'TronScan' : 'BscScan'} <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
