// Dual-currency display. USDT is the authoritative amount; KES is a smaller, approximate, display-only equivalent.
const sizes = {
  sm: 'text-sm font-semibold',
  md: 'text-base font-bold',
  lg: 'text-2xl font-bold',
  xl: 'text-3xl font-extrabold',
};

export default function Money({ amount, size = 'md', sign = '', className = '', align = '' }) {
  if (!amount) return <span className="text-slate-500">—</span>;
  return (
    <span className={`inline-block ${align} ${className}`}>
      <span className={`${sizes[size]} text-white whitespace-nowrap`}>
        {sign}{amount.usdt} <span className="text-brand-400">USDT</span>
      </span>
      {amount.kesApprox !== null && amount.kesApprox !== undefined && (
        <span
          className="block text-xs text-slate-400 font-normal whitespace-nowrap"
          title="Approximate equivalent for reference only. Your balance is held in USDT."
        >
          ≈ KES {amount.kesApprox.toLocaleString()}
        </span>
      )}
    </span>
  );
}

export function FxNote({ fx }) {
  if (!fx) {
    return <p className="text-xs text-slate-500">KES equivalents are unavailable right now. All amounts are in USDT.</p>;
  }
  return (
    <p className="text-xs text-slate-500">
      KES figures are approximate (1 USDT ≈ KES {Number(fx.kesPerUsdt).toLocaleString(undefined, { maximumFractionDigits: 2 })}
      {fx.demo ? ', DEMO rate' : ''}; source: {fx.source}; {new Date(fx.fetchedAt).toLocaleString()}
      {fx.stale ? ', rate may be out of date' : ''}). Balances and payments are always in USDT.
    </p>
  );
}
