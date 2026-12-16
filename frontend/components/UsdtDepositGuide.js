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
      title: 'Step 1: Open Your Crypto Wallet',
      body: 'Open any cryptocurrency wallet or exchange that supports USDT withdrawals through BNB Smart Chain (BEP20) — for example, Binance, Trust Wallet, or another compatible wallet or exchange.',
    },
    {
      num: '2',
      icon: Coins,
      title: 'Step 2: Make Sure You Have USDT',
      body: 'Ensure you have enough USDT to cover the Refrix registration payment and any applicable network withdrawal fees.',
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
      badge: 'BNB Smart Chain (BEP20)',
      body: 'Choose BNB Smart Chain (BEP20) as the withdrawal network.',
      importantNote: 'IMPORTANT: Do not select TRC20, ERC20, Solana or another unsupported network.',
      highlight: true,
    },
    {
      num: '5',
      icon: Copy,
      title: 'Step 5: Enter the Refrix Deposit Address',
      body: 'Copy the official Refrix BEP20 deposit address displayed on the registration payment page. Paste it into the recipient address field and carefully verify it before proceeding.',
    },
    {
      num: '6',
      icon: Calculator,
      title: 'Step 6: Enter the Registration Amount',
      body: `The required registration payment is ${feeDisplay} NET RECEIVED by Refrix. Exchanges may deduct network fees from the entered amount.`,
      exampleRows: [
        { label: 'Required amount received', value: feeDisplay },
        { label: 'Illustrative exchange network fee (e.g., Binance)', value: '0.01 USDT' },
        { label: 'Amount to enter if that fee is deducted', value: exampleEnterDisplay },
        { label: 'Expected amount received', value: feeDisplay, emphasize: true },
      ],
      importantNote:
        'IMPORTANT: This is an illustrative calculation. Network fees change and must not be hardcoded. Users should check the actual amount they will receive before confirming.',
      highlight: true,
    },
    {
      num: '7',
      icon: CheckCircle2,
      title: 'Step 7: Confirm and Send',
      body: 'Review the recipient address, USDT amount and BNB Smart Chain (BEP20) network. Confirm the transaction in your wallet or exchange.',
    },
    {
      num: '8',
      icon: Hash,
      title: 'Step 8: Copy Your Transaction ID (TXID)',
      body: 'After sending, open the transaction details and copy the BNB Smart Chain transaction hash.',
    },
    {
      num: '9',
      icon: Upload,
      title: 'Step 9: Submit Your Payment on Refrix',
      bullets: [
        'Paste your transaction hash into the payment submission field.',
        'Upload your payment confirmation screenshot if requested.',
        'Submit the payment for verification.',
      ],
    },
    {
      num: '10',
      icon: ShieldCheck,
      title: 'Step 10: Wait for Verification',
      body: 'Your registration payment will remain pending until Refrix verifies the actual transaction on BNB Smart Chain. Once approved, your account will be activated, your referral code generated and your member dashboard unlocked.',
    },
  ];

  const warnings = [
    'Only send supported USDT through BNB Smart Chain (BEP20).',
    'Never send funds to an address obtained outside the official Refrix payment page.',
    'Always verify the network and receiving address before confirming.',
    'Never share your wallet password, private key or recovery phrase.',
    'A screenshot or submitted transaction hash does not automatically confirm payment.',
    'Blockchain transfers are generally irreversible. Double-check all details before sending.',
  ];

  return (
    <section id="how-to-pay-usdt" className="card space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-brand-400 bg-brand-500/10 border border-brand-500/20 px-2.5 py-1 rounded-full mb-2">
            Step-by-Step Guide
          </span>
          <h2 className="text-lg sm:text-xl font-bold text-white">How to Pay Using USDT (BEP20 — BNB Smart Chain)</h2>
          <p className="text-xs text-slate-400 mt-1">
            Follow these 10 steps carefully to send your registration payment safely on BNB Smart Chain (BEP20).
          </p>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="btn-secondary text-xs py-2 px-3 flex-shrink-0 self-start"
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
                      ? 'p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2.5'
                      : 'p-4 rounded-xl bg-dark-800 border border-slate-800 space-y-2'
                  }
                >
                  <div className="flex items-center gap-2.5">
                    <div
                      className={
                        step.highlight
                          ? 'w-8 h-8 rounded-lg bg-brand-500/20 text-brand-400 border border-brand-500/30 flex items-center justify-center flex-shrink-0'
                          : 'w-8 h-8 rounded-lg bg-brand-500/15 text-brand-400 flex items-center justify-center flex-shrink-0'
                      }
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <h3 className="text-sm font-semibold text-white break-words">{step.title}</h3>
                  </div>

                  {step.badge && (
                    <div className="pl-0 sm:pl-10">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-300 bg-brand-500/15 border border-brand-500/30 px-2.5 py-1 rounded-full">
                        {step.badge}
                      </span>
                    </div>
                  )}

                  {step.body && (
                    <p className="text-xs text-slate-300 leading-relaxed pl-0 sm:pl-10 break-words">{step.body}</p>
                  )}

                  {step.exampleRows && (
                    <div className="pl-0 sm:pl-10">
                      <div className="rounded-lg bg-dark-900/75 border border-slate-700/80 p-3 space-y-1.5 text-xs">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Example</p>
                        {step.exampleRows.map((row) => (
                          <div key={row.label} className="flex items-center justify-between gap-2">
                            <span className="text-slate-300">{row.label}:</span>
                            <span
                              className={
                                row.emphasize
                                  ? 'font-mono font-bold text-brand-400 whitespace-nowrap'
                                  : 'font-mono text-white whitespace-nowrap'
                              }
                            >
                              {row.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {step.importantNote && (
                    <p className="text-xs font-medium text-amber-200 leading-relaxed pl-0 sm:pl-10 break-words">
                      {step.importantNote}
                    </p>
                  )}

                  {step.bullets && (
                    <ul className="list-disc list-inside text-xs text-slate-300 space-y-1 pl-0 sm:pl-10 break-words">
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
            <ul className="list-disc list-inside space-y-1.5 text-xs text-red-200/90 leading-relaxed">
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
