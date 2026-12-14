'use client';
import { useMemo } from 'react';
import { makeQrMatrix } from '../lib/qr';

export default function AddressQr({ value, size = 168 }) {
  const m = useMemo(() => { try { return makeQrMatrix(value); } catch (_) { return null; } }, [value]);
  if (!m) return null;
  const n = m.length; const quiet = 4;
  const cells = [];
  m.forEach((row, y) => row.forEach((d, x) => { if (d) cells.push(`M${x + quiet},${y + quiet}h1v1h-1z`); }));
  return (
    <svg role="img" aria-label="QR code of the deposit address" width={size} height={size}
      viewBox={`0 0 ${n + quiet * 2} ${n + quiet * 2}`} shapeRendering="crispEdges" className="rounded-lg bg-white">
      <rect width="100%" height="100%" fill="#fff" />
      <path d={cells.join('')} fill="#000" />
    </svg>
  );
}
