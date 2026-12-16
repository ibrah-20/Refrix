'use client';
import { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { Copy, CheckCircle, Clock, CreditCard, AlertTriangle } from 'lucide-react';
import { paymentAPI } from '../lib/api';
import Money, { FxNote } from './Money';
import AddressQr from './AddressQr';

const FAIL = ['expired', 'failed', 'underpaid', 'overpaid', 'suspicious', 'refunded'];

export default function CryptoPaymentCard({ fee, onPaid }) {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(Date.now());

  const start = async () => {
    setLoading(true);
    try {
      const { data } = await paymentAPI.initiateCrypto();
      setSession(data.session);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not start payment.');
    } finally { setLoading(false); }
  };

  const poll = useCallback(async () => {
    if (!session) return;
    try {
      const { data } = await paymentAPI.queryCrypto(session.reference);
      setSession(data.session);
      if (data.isPaid) { toast.success('Payment verified. Account activated.'); onPaid && onPaid(); }
    } catch (_) {}
  }, [session?.reference, onPaid]);

  useEffect(() => {
    if (!session || session.status === 'completed' || FAIL.includes(session.status)) return undefined;
    const t = setInterval(poll, 5000);
    const c = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(t); clearInterval(c); };
  }, [session?.reference, session?.status, poll]);

  const copy = () => {
    navigator.clipboard.writeText(session.depositAddress);
    setCopied(true); toast.success('Address copied'); setTimeout(() => setCopied(false), 2000);
  };

  if (!session) {
    return (
      <div className="p-5 bg-yellow-500/10 border border-yellow-500/30 rounded-xl flex flex-col sm:flex-row sm:items-center gap-4">
        <AlertTriangle className="w-6 h-6 text-yellow-400 flex-shrink-0" />
        <div className="flex-1">
          <p className="text-yellow-300 font-semibold">Account Not Activated</p>
          <p className="text-yellow-400/70 text-sm">
            Pay the one-time registration fee in USDT (BNB Smart Chain BEP20) to activate your account and start earning.
          </p>
          <div className="mt-2"><Money amount={fee} size="lg" /></div>
        </div>
        <button onClick={start} disabled={loading}
          className="btn-primary bg-yellow-500 hover:bg-yellow-600 text-black whitespace-nowrap text-sm py-2.5 px-5">
          {loading ? 'Creating…' : <><CreditCard className="w-4 h-4" /> Pay with Crypto</>}
        </button>
      </div>
    );
  }

  const left = Math.max(0, Math.floor((new Date(session.expiresAt).getTime() - now) / 1000));
  const mm = String(Math.floor(left / 60)).padStart(2, '0'); const ss = String(left % 60).padStart(2, '0');
  const failed = FAIL.includes(session.status);

  return (
    <div className="card border border-yellow-500/30 space-y-4">
      {session.simulated && (
        <div className="p-3 rounded-lg bg-purple-500/10 border border-purple-500/30 text-purple-300 text-xs">
          <strong>SIMULATED (demo mode).</strong> This address is fake. Do not send real funds. The payment confirms automatically after a few seconds.
        </div>
      )}
      <div className="flex flex-col sm:flex-row gap-5 items-center sm:items-start">
        <AddressQr value={session.depositAddress} />
        <div className="flex-1 w-full min-w-0 space-y-3">
          <div>
            <p className="text-xs text-slate-400">Refrix must receive (net)</p>
            <Money amount={session.amount} size="xl" />
          </div>
          <div className="text-xs text-slate-400">
            Network: <span className="text-white font-semibold">BNB Smart Chain (BEP20)</span> · Chain ID: <span className="text-white font-semibold">{session.chainId || 56}</span> · Token: <span className="text-white font-semibold">USDT</span>
          </div>
          <div>
            <p className="text-xs text-slate-400 mb-1">Deposit address</p>
            <div className="flex gap-2">
              <input readOnly value={session.depositAddress} className="input font-mono text-xs flex-1 min-w-0" />
              <button onClick={copy} className={`btn-primary px-3 ${copied ? 'bg-emerald-600' : ''}`} aria-label="Copy address">
                {copied ? <CheckCircle className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              </button>
            </div>
          </div>
          {!failed && session.status !== 'completed' && (
            <p className="text-sm text-yellow-300 flex items-center gap-2">
              <Clock className="w-4 h-4 animate-pulse" />
              {session.status === 'confirming' ? 'Payment detected, waiting for confirmations…' : 'Waiting for payment…'}
              <span className="text-slate-400 ml-auto">Expires in {mm}:{ss}</span>
            </p>
          )}
          {session.status === 'completed' && <p className="text-emerald-400 text-sm">Payment verified.</p>}
          {failed && (
            <p className="text-red-400 text-sm">
              Payment {session.status}. {session.status === 'expired' ? 'Start a new payment.' : 'It was flagged for review; contact support with reference ' + session.reference + '.'}
            </p>
          )}
        </div>
      </div>
      <p className="text-xs text-slate-500">
        Send only USDT on BNB Smart Chain (BEP20). Add any exchange withdrawal fee so Refrix receives the exact net amount shown. Other tokens or networks cannot be recovered. Reference: <span className="font-mono">{session.reference}</span>
      </p>
      <FxNote fx={session.fx} />
      {failed && <button onClick={() => setSession(null)} className="btn-primary text-sm py-2 px-4">Start over</button>}
    </div>
  );
}
