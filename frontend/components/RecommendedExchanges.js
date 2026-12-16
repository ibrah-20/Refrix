'use client';
import { Building2, CheckCircle2, AlertTriangle } from 'lucide-react';

const VERIFIED_EXCHANGES = [
  {
    name: 'MEXC',
    monogram: 'MX',
    accent: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  {
    name: 'HTX',
    monogram: 'HT',
    accent: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  {
    name: 'BingX',
    monogram: 'BX',
    accent: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
  },
  {
    name: 'Gate.io',
    monogram: 'GT',
    accent: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  },
  {
    name: 'Bitget',
    monogram: 'BG',
    accent: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
  },
  {
    name: 'Binance',
    monogram: 'BN',
    accent: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
];

const CHECKLIST_STEPS = [
  'Select USDT as the withdrawal asset.',
  'Select BNB Smart Chain (BEP20) as the network.',
  'Enter the official Refrix receiving address shown on the deposit page.',
  'Confirm the network and address before sending.',
  "Check the exchange's current minimum withdrawal and transaction fee before proceeding.",
];

export default function RecommendedExchanges() {
  return (
    <section id="recommended-exchanges" className="card space-y-5">
      <div>
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-brand-400 bg-brand-500/10 border border-brand-500/20 px-2.5 py-1 rounded-full mb-2">
          <Building2 className="w-3.5 h-3.5" /> Supported Exchanges
        </span>
        <h2 className="text-lg sm:text-xl font-bold text-white">
          Recommended Exchanges for USDT (BEP20)
        </h2>
        <p className="text-xs sm:text-sm text-slate-300 mt-1.5 leading-relaxed">
          You can purchase USDT from a supported exchange and transfer it to your Refrix wallet using the{' '}
          <strong className="text-white">BNB Smart Chain (BEP20)</strong> network.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {VERIFIED_EXCHANGES.map((exchange) => (
          <div
            key={exchange.name}
            className="p-3.5 rounded-xl bg-dark-800 border border-slate-800 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div
                aria-hidden="true"
                className={`w-9 h-9 rounded-lg border flex items-center justify-center text-xs font-bold flex-shrink-0 ${exchange.accent}`}
              >
                {exchange.monogram}
              </div>
              <span className="text-sm font-semibold text-white truncate">{exchange.name}</span>
            </div>
            <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-brand-500/15 text-brand-400 border border-brand-500/30 whitespace-nowrap flex-shrink-0">
              USDT · BEP20
            </span>
          </div>
        ))}
      </div>

      <p className="text-xs text-slate-400 leading-relaxed">
        You may also use any other compatible cryptocurrency wallet or exchange that supports USDT withdrawals on{' '}
        <strong className="text-slate-200">BNB Smart Chain (BEP20)</strong>.
      </p>

      <div className="p-4 rounded-xl bg-dark-800 border border-slate-800 space-y-2.5">
        <h3 className="text-sm font-semibold text-white flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-brand-400 flex-shrink-0" />
          Before You Withdraw from Your Exchange
        </h3>
        <ul className="space-y-1.5 text-xs text-slate-300">
          {CHECKLIST_STEPS.map((item) => (
            <li key={item} className="flex items-start gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-brand-400 mt-1.5 flex-shrink-0" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 space-y-1.5 text-xs">
        <p className="font-semibold text-red-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-red-400 flex-shrink-0" />
          Important Network &amp; Fee Warning
        </p>
        <p className="text-red-100/90 leading-relaxed">
          Do <strong>not</strong> select <strong>TRC20, ERC20, Solana</strong>, or any other unsupported network — sending USDT through the wrong network can result in permanent loss of funds.
        </p>
        <p className="text-red-100/80 leading-relaxed">
          Exchange withdrawal fees, minimum withdrawal amounts, and transfer processing times vary by platform and can change at any time. Always verify the live details shown on your exchange before confirming your transfer.
        </p>
      </div>
    </section>
  );
}
