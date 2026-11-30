"use client";

// Day-cleared burst: the web port of Apple's spark burst
// (Septena/Shell/UI/CommitMotion.swift). A ring punches out from the centre of
// the viewport while sparks fly out, spin, drift down and fade. Numbers come
// from `registry/tokens.json` `motion.cleared` (px = pt). The overlay takes no
// pointer events and never blocks the list. The caller gates it on the
// completion-animations setting and the done-today floor; reduced motion is
// checked here and in globals.css (`.septena-day-cleared`).

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CLEARED_MOTION } from "@/lib/settle";

const RING_STROKE = 4;
const SPARK_CORNER_RADIUS = 1.5;

/** SwiftUI's `.easeOut` curve as CSS. */
const EASE_OUT = "cubic-bezier(0, 0, 0.58, 1)";

type Spark = {
  dx: number;
  dy: number;
  size: number;
  rotation: number;
  round: boolean;
};

function makeSparks(): Spark[] {
  const m = CLEARED_MOTION;
  const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
  return Array.from({ length: m.sparkCount }, (_, i) => {
    const angle = rand(0, Math.PI * 2);
    const distance = rand(m.minDistance, m.maxDistance);
    return {
      dx: Math.cos(angle) * distance,
      dy: Math.sin(angle) * distance + m.gravity,
      size: rand(m.minSparkSize, m.maxSparkSize),
      rotation: rand(-m.spinDegrees, m.spinDegrees),
      round: i % 2 === 1,
    };
  });
}

export function DayClearedBurst({ trigger }: { trigger: number }) {
  const [burst, setBurst] = useState<{ key: number; sparks: Spark[] } | null>(null);

  useEffect(() => {
    if (trigger <= 0) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const key = trigger;
    setBurst({ key, sparks: makeSparks() });
    const done = window.setTimeout(
      () => setBurst((b) => (b?.key === key ? null : b)),
      Math.max(CLEARED_MOTION.travelMs, CLEARED_MOTION.corePopMs) + 50,
    );
    return () => window.clearTimeout(done);
  }, [trigger]);

  // Start every element at the centre, then move it to its end state on the
  // next frame so the CSS transitions run.
  const [launched, setLaunched] = useState(false);
  useEffect(() => {
    if (!burst) return;
    setLaunched(false);
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => setLaunched(true)));
    return () => cancelAnimationFrame(raf);
  }, [burst]);

  if (!burst) return null;
  const m = CLEARED_MOTION;
  const travel = `${m.travelMs}ms ${EASE_OUT}`;
  const pop = `${m.corePopMs}ms ${EASE_OUT}`;

  return createPortal(
    <div
      key={burst.key}
      aria-hidden="true"
      className="septena-day-cleared pointer-events-none fixed inset-0 z-[70]"
      style={{ color: "var(--accent)" }}
    >
      <div className="absolute left-1/2 top-1/2 h-0 w-0">
        <div
          style={{
            position: "absolute",
            left: -m.coreDiameter / 2,
            top: -m.coreDiameter / 2,
            width: m.coreDiameter,
            height: m.coreDiameter,
            borderRadius: "50%",
            border: `${RING_STROKE}px solid currentColor`,
            boxSizing: "border-box",
            transform: `scale(${launched ? m.corePeakScale : 0.2})`,
            opacity: launched ? 0 : m.coreOpacity,
            transition: `transform ${pop}, opacity ${pop}`,
          }}
        />
        {burst.sparks.map((s, i) => (
          <div
            key={i}
            style={{
              position: "absolute",
              left: -s.size / 2,
              top: -s.size / 2,
              width: s.size,
              height: s.size,
              borderRadius: s.round ? "50%" : SPARK_CORNER_RADIUS,
              background: "currentColor",
              transform: launched
                ? `translate(${s.dx}px, ${s.dy}px) rotate(${s.rotation}deg)`
                : "translate(0px, 0px) rotate(0deg)",
              opacity: launched ? 0 : 1,
              transition: `transform ${travel}, opacity ${travel}`,
            }}
          />
        ))}
      </div>
    </div>,
    document.body,
  );
}
