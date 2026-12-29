import { useEffect, useState } from 'react';

/** Goes up when the interface's face or size changes, or a font finishes
 *  loading: whoever measures text on a canvas measures again then. */
export function useFontTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    const bump = () => alive && setTick((n) => n + 1);
    void document.fonts?.ready.then(bump);
    const seen = new MutationObserver(bump);
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ['data-typeface', 'data-look', 'data-font-size'] });
    return () => {
      alive = false;
      seen.disconnect();
    };
  }, []);
  return tick;
}
