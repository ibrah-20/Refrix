'use client';
import { useState } from 'react';
import {
  Wallet,
  Coins,
  Send,
  Network,
  Copy,
  Calculator,
  CheckCircle2,
  Hash,
  Upload,
  ShieldCheck,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

export default function UsdtDepositGuide({ fee }) {
  const [expanded, setExpanded] = useState(true);
  const parsedFee = Number(fee);
  const netUsdtNum = Number.isFinite(parsedFee) && parsedFee > 0 ? parsedFee : 4;
  const feeDisplay = `${netUsdtNum.toFixed(2)} USDT`;
  const exampleEnterDisplay = `${(netUsdtNum + 0.01).toFixed(2)} USDT`;

  const steps = [
    {
      num: '1',
      icon: Wallet,
      title: 'Step 1: Open Your Crypto Wallet or Exchange',
      body: 'Open Binance, Trust Wallet, MetaMask, or another wallet/exchange that supports USDT withdrawals on the BNB Smart Chain (BEP20) network.',
    },
    {
      num: '2',
      icon: Coins,
      title: 'Step 2: Make Sure You Have USDT',
      body: 'Ensure you have enough USDT to cover the Refrix registration fee plus any withdrawal fee shown by your exchange or wallet.',
    },
    {
      num: '3',
      icon: Send,
      title: 'Step 3: Select Send or Withdraw',
      body: 'Open your USDT balance and select Send, Transfer or Withdraw, depending on your wallet or exchange.',
    },
    {
      num: '4',
      icon: Network,
      title: 'Step 4: Select BNB Smart Chain (BEP20)',
      body: 'In Binance (or your wallet), select "BNB Smart Chain (BEP20)" as the withdrawal network. Important: Do NOT select TRON (TRC20), Ethereum (ERC20), or another network — sending on the wrong network can result in permanent loss of funds.',
      highlight: true,
    },
    {
      num: '5',
      icon: Copy,
      title: 'Step 5: Enter & Verify the Refrix Address',
      body: 'Copy the official Refrix 0x... BNB Smart Chain receiving address displayed on the registration payment page and paste it into the recipient address field. Double-check the first and last characters before continuing.',
    },
    {
      num: '6',
      icon: Calculator,
      title: 'Step 6: Ensure Refrix Receives the Exact Net Amount',
      body: `Refrix must receive ${feeDisplay} NET in our wallet. On exchanges such as Binance, the withdrawal fee is often deducted from the amount you enter — check the "Receive Amount" before sending. Illustrative example: assuming a 0.01 USDT fee, enter ${exampleEnterDisplay} so Refrix receives ${feeDisplay} net (fees can change; always confirm the live Receive Amount shown by your exchange). Underpaid transfers such as 3.99 USDT will not be accepted.`,
      highlight: true,
    },
    {
      num: '7',
      icon: CheckCircle2,
      title: 'Step 7: Confirm and Send',
      body: `Review the 0x recipient address, verify the Receive Amount shows ${feeDisplay} net, and confirm the BNB Smart Chain (BEP20) network in Binance or your wallet.`,
    },
    {
      num: '8',
      icon: Hash,
      title: 'Step 8: Copy Your Transaction Hash (TXID)',
      body: 'Once sent, open your withdrawal details or BscScan and copy the 66-character 0x... transaction hash (TXID).',
    },
    {
      num: '9',
      icon: Upload,
      title: 'Step 9: Submit Your Payment on Refrix',
      bullets: [
        'Paste your TXID into the payment submission field.',
        'Upload your payment confirmation screenshot.',
        'Submit your payment for administrator verification.',
      ],
    },
    {
      num: '10',
      icon: ShieldCheck,
      title: 'Step 10: Wait for Verification',
      body: 'Your registration payment stays pending until the BNB Smart Chain transaction is verified on-chain (confirming USDT BEP20 token contract, official recipient, exact amount, and confirmations). Once verified, your account activates and your referral code unlocks.',
    },
  ];

  const warnings = [
    'Only send USDT (Binance-Peg BSC-USD) through BNB Smart Chain (BEP20).',
    `Refrix must receive the full ${feeDisplay} NET. If your exchange deducts its withdrawal fee from the entered amount, add the fee so the Receive Amount equals ${feeDisplay}.`,
    'Never send funds via TRON (TRC20), Ethereum (ERC20), or to an address obtained outside the official Refrix payment page.',
    'Never share your wallet password, private key or recovery phrase.',
    'A screenshot alone does not confirm payment — the blockchain transaction must be verified on BNB Smart Chain.',
    'Blockchain transfers are irreversible. Double-check the address, Receive Amount, and network before sending.',
  ];

  return (
    <section id="how-to-pay-usdt" className="card space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-brand-400 bg-brand-500/10 border border-brand-500/20 px-2.5 py-1 rounded-full mb-2">
            Step-by-Step Guide
          </span>
          <h2 className="text-xl font-bold text-white">How to Pay Using USDT (BEP20 — BNB Smart Chain)</h2>
          <p className="text-xs text-slate-400 mt-1">
            Follow these 10 steps carefully to withdraw USDT from Binance or your wallet on BNB Smart Chain (BEP20).
          </p>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="btn-secondary text-xs py-2 px-3 flex-shrink-0"
        >
          {expanded ? (
            <>
              Hide Guide <ChevronUp className="w-4 h-4" />
            </>
          ) : (
            <>
              Show Guide <ChevronDown className="w-4 h-4" />
            </>
          )}
        </button>
      </div>

      {expanded && (
        <div className="space-y-5">
          <ol className="grid sm:grid-cols-2 gap-3.5">
            {steps.map((step) => {
              const Icon = step.icon;
              return (
                <li
                  key={step.num}
                  className={
                    step.highlight
                      ? 'p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2'
                      : 'p-4 rounded-xl bg-dark-800 border border-slate-800 space-y-2'
                  }
                >
                  <div className="flex items-center gap-2.5">
                    <div
                      className={
                        step.highlight
                          ? 'w-8 h-8 rounded-lg bg-amber-500/20 text-amber-300 flex items-center justify-center flex-shrink-0'
                          : 'w-8 h-8 rounded-lg bg-brand-500/15 text-brand-400 flex items-center justify-center flex-shrink-0'
                      }
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <h3 className="text-sm font-semibold text-white">{step.title}</h3>
                  </div>

                  {step.body && (
                    <p className="text-xs text-slate-300 leading-relaxed pl-10">{step.body}</p>
                  )}

                  {step.bullets && (
                    <ul className="list-disc list-inside text-xs text-slate-300 space-y-1 pl-10">
                      {step.bullets.map((b) => (
                        <li key={b}>{b}</li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ol>

          <div className="p-4 sm:p-5 rounded-xl bg-red-500/10 border border-red-500/30 space-y-2.5">
            <h3 className="text-sm font-bold text-red-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-400 flex-shrink-0" />
              Important Payment Warnings
            </h3>
            <ul className="list-disc list-inside space-y-1.5 text-xs text-red-200/90">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
