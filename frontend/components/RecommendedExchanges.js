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
];

const REMINDER_ITEMS = [
  'Select USDT.',
  'Select BNB Smart Chain (BEP20).',
  'Use the official Refrix receiving address.',
  "Check the exchange's minimum withdrawal and network fee.",
  'Confirm the address and network before sending.',
];

export default function RecommendedExchanges() {
  return (
    <section id="recommended-exchanges" className="card space-y-4">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
            <Building2 className="w-4 h-4 text-brand-400 flex-shrink-0" />
            Recommended Exchanges for USDT (BEP20)
          </h2>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-brand-400 bg-brand-500/10 border border-brand-500/20 px-2.5 py-0.5 rounded-full">
            USDT · BEP20
          </span>
        </div>
        <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
          Need to purchase or transfer USDT? You can use any of the supported exchanges below. Make sure you select{' '}
          <strong className="text-white">USDT</strong> and{' '}
          <strong className="text-white">BNB Smart Chain (BEP20)</strong> when withdrawing.
        </p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        {VERIFIED_EXCHANGES.map((exchange) => (
          <div
            key={exchange.name}
            className="p-3 rounded-xl bg-dark-800 border border-slate-800 flex items-center gap-2.5 min-w-0"
          >
            <div
              aria-hidden="true"
              className={`w-8 h-8 rounded-lg border flex items-center justify-center text-xs font-bold flex-shrink-0 ${exchange.accent}`}
            >
              {exchange.monogram}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white truncate">{exchange.name}</p>
              <p className="text-[10px] font-medium text-brand-400 truncate">USDT · BEP20</p>
            </div>
          </div>
        ))}
      </div>

      <div className="grid sm:grid-cols-2 gap-3 text-xs">
        <div className="p-3.5 rounded-xl bg-dark-800 border border-slate-800 space-y-2">
          <h3 className="font-semibold text-white flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-brand-400 flex-shrink-0" />
            Before You Send
          </h3>
          <ul className="space-y-1 text-slate-300">
            {REMINDER_ITEMS.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-brand-400 mt-1.5 flex-shrink-0" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 space-y-1.5 flex flex-col justify-center">
          <p className="font-semibold text-red-200 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-red-400 flex-shrink-0" />
            Important Network Warning
          </p>
          <p className="text-red-100/90 leading-relaxed">
            Do <strong>not</strong> use <strong>TRC20, ERC20, Solana</strong>, or other unsupported networks. Sending USDT through an unsupported network can result in permanent loss of funds.
          </p>
          <p className="text-red-100/80 leading-relaxed">
            Withdrawal fees, minimums, and processing times can change — always check the latest withdrawal requirements inside your exchange before confirming.
          </p>
        </div>
      </div>
    </section>
  );
}
