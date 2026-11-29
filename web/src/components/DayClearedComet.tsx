"use client";

// Day-cleared comet: the screen-sweep form of Apple's `ArcFlourish`
// (Septena/Shell/UI/CommitMotion.swift). A glowing head travels a half circle
// from the left, over the top, to the right, with a crisp trail over a blurred
// glow. Timings come from `registry/tokens.json` `motion.cleared`. The overlay
// takes no pointer events and never blocks the list. The caller gates it on
// the completion-animations setting; reduced motion is checked here and in
// globals.css (`.septena-day-cleared`).

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CLEARED_MOTION } from "@/lib/settle";

const HEAD_DIAMETER = 22;
const TRAIL_STEPS = 24;

/** CSS cubic-bezier(x1, y1, x2, y2) as a function of time in [0, 1]. */
function cubicBezier(x1: number, y1: number, x2: number, y2: number) {
  const bez = (t: number, a: number, b: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (bez(mid, x1, x2) < x) lo = mid;
      else hi = mid;
    }
    return bez((lo + hi) / 2, y1, y2);
  };
}

// SwiftUI's .easeIn / .easeInOut / .easeOut curves.
const easeIn = cubicBezier(0.42, 0, 1, 1);
const easeInOut = cubicBezier(0.42, 0, 0.58, 1);
const easeOut = cubicBezier(0, 0, 0.58, 1);

/** Point on the top arc (left, over the top, right) at progress `t`. */
function arcPoint(t: number, cx: number, cy: number, r: number): [number, number] {
  const theta = Math.PI * (1 - t);
  return [cx + Math.cos(theta) * r, cy - Math.sin(theta) * r];
}

function trailPath(t: number, cx: number, cy: number, r: number): string {
  const start = Math.max(0, t - CLEARED_MOTION.sweepTail);
  let d = "";
  for (let k = 0; k <= TRAIL_STEPS; k++) {
    const s = start + ((t - start) * k) / TRAIL_STEPS;
    const [x, y] = arcPoint(s, cx, cy, r);
    d += `${k === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  return d;
}

export function DayClearedComet({ trigger }: { trigger: number }) {
  const [frame, setFrame] = useState<{ t: number; opacity: number } | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const rafRef = useRef(0);

  useEffect(() => {
    if (trigger <= 0) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setSize({ w: window.innerWidth, h: window.innerHeight });
    const travel = CLEARED_MOTION.sweepTravelMs;
    const fadeOutStart = travel - CLEARED_MOTION.fadeOutLeadMs;
    const end = fadeOutStart + CLEARED_MOTION.fadeOutMs;
    const began = performance.now();
    const tick = (now: number) => {
      const ms = now - began;
      if (ms >= end) {
        setFrame(null);
        return;
      }
      const t = easeInOut(Math.min(1, ms / travel));
      const fadeIn = easeIn(Math.min(1, ms / CLEARED_MOTION.fadeInMs));
      const fadeOut = ms <= fadeOutStart ? 1 : 1 - easeOut((ms - fadeOutStart) / CLEARED_MOTION.fadeOutMs);
      setFrame({ t, opacity: Math.min(fadeIn, fadeOut) });
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [trigger]);

  if (!frame || size.w === 0) return null;
  const cx = size.w / 2;
  const cy = size.h / 2;
  const r = Math.min(size.w, size.h) * CLEARED_MOTION.sweepRadiusFraction;
  const d = trailPath(frame.t, cx, cy, r);
  const [hx, hy] = arcPoint(frame.t, cx, cy, r);

  return createPortal(
    <svg
      aria-hidden="true"
      className="septena-day-cleared pointer-events-none fixed inset-0 z-[70]"
      width={size.w}
      height={size.h}
      viewBox={`0 0 ${size.w} ${size.h}`}
      style={{ color: "var(--accent)" }}
    >
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth={7}
        strokeLinecap="round"
        strokeOpacity={frame.opacity * 0.5}
        style={{ filter: "blur(5px)" }}
      />
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth={3}
        strokeLinecap="round"
        strokeOpacity={frame.opacity * 0.9}
      />
      <circle
        cx={hx}
        cy={hy}
        r={HEAD_DIAMETER / 2}
        fill="currentColor"
        fillOpacity={frame.opacity}
        style={{ filter: "blur(0.5px)" }}
      />
    </svg>,
    document.body,
  );
}
