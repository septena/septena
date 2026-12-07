"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { playArrival } from "@/lib/arrival";

/**
 * A notice above the list (lib/arrival.ts). `live` is true once the list has
 * drawn: a notice that mounts after that opens its space and fades in. A
 * notice that is there when the list first draws is structure and does not
 * move.
 */
export function Arrival({ live, children }: { live: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const liveAtMount = useRef(live);
  useLayoutEffect(() => {
    if (!liveAtMount.current || !ref.current) return;
    const animation = playArrival(ref.current);
    return () => animation?.cancel();
  }, []);
  return (
    <div ref={ref} className="septena-arrival">
      <div className="septena-arrival-inner">{children}</div>
    </div>
  );
}
