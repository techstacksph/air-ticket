"use client";

import { useEffect, useState } from "react";

/**
 * The current time, re-read every second while `active`.
 *
 * Stops ticking when nothing is running, so an idle ticket page does not
 * re-render once a second for no reason. The server and browser clocks differ,
 * so whatever renders this value should carry `suppressHydrationWarning`.
 */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [active]);

  return now;
}
