import { useEffect, useRef, useState } from 'react';

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;

/**
 * True after `minutes` without any interaction. Clinic computers and phones are shared,
 * so patient data is covered until the doctor confirms they are still there.
 * Time spent with the app hidden counts too (checked on return, since phones pause timers).
 */
export function useIdle(minutes: number, enabled: boolean): [boolean, () => void] {
  const [idle, setIdle] = useState(false);
  const last = useRef(Date.now());
  const limit = minutes * 60_000;

  useEffect(() => {
    if (!enabled || minutes <= 0) return;
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), limit);
    };
    const onActivity = () => {
      if (Date.now() - last.current > limit) {
        setIdle(true);
        return;
      }
      last.current = Date.now();
      arm();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - last.current > limit) setIdle(true);
    };
    ACTIVITY_EVENTS.forEach((e) => window.addEventListener(e, onActivity, { passive: true }));
    document.addEventListener('visibilitychange', onVisible);
    arm();
    return () => {
      clearTimeout(timer);
      ACTIVITY_EVENTS.forEach((e) => window.removeEventListener(e, onActivity));
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, minutes, limit]);

  const wake = () => {
    last.current = Date.now();
    setIdle(false);
  };
  return [idle, wake];
}
