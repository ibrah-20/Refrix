'use client';
import { useEffect, useState } from 'react';
import { walletAPI } from './api';

// Public, server-provided financial config (fee, rewards, FX display rate). Never client-supplied.
export default function usePublicConfig() {
  const [config, setConfig] = useState(null);
  useEffect(() => {
    let alive = true;
    walletAPI.config().then(({ data }) => alive && setConfig(data)).catch(() => {});
    return () => { alive = false; };
  }, []);
  return config;
}
