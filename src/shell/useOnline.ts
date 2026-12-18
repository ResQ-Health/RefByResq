import { useEffect, useState } from 'react';
import { lastKnownReachable, onNetworkChange } from '../api/client';

/**
 * Online status from two sources: the browser's own flag and what real requests experience.
 * navigator.onLine stays true on a captive portal or dead mobile data, so failed requests count too.
 */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
    return lastKnownReachable() ?? true;
  });
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    const off = onNetworkChange(setOnline);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
      off();
    };
  }, []);
  return online;
}
