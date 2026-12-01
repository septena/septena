// Symbol motion (`registry/tokens.json` `motion.symbols`, docs/DesignSpec.md §9).
// Apple plays an SF Symbol effect per moment; the web plays the nearest
// equivalent (`kind`) as a CSS keyframe on the icon. One vocabulary, so a
// moment moves the same way on every surface. No React here: the component
// lives in components/SymbolMotion.tsx.

import { DESIGN_TOKENS } from "./generated/registries.ts";

export const SYMBOL_MOTION = DESIGN_TOKENS.motion.symbols;

export type SymbolMomentId = keyof typeof SYMBOL_MOTION.moments;
export type SymbolKind = keyof typeof SYMBOL_MOTION.kinds;

/** The CSS class that plays `moment` once, or for as long as it is active. */
export function symbolMotionClass(moment: SymbolMomentId): string {
  const m = SYMBOL_MOTION.moments[moment];
  return m.trigger === "active" ? `septena-sym-${m.kind}-loop` : `septena-sym-${m.kind}`;
}

/** The kinds' timing as CSS custom properties, set once on the document root. */
export function symbolMotionCssVars(): Record<string, string> {
  const k = SYMBOL_MOTION.kinds;
  return {
    "--septena-sym-pop-ms": `${k.pop.durationMs}ms`,
    "--septena-sym-pop-peak": String(k.pop.peakScale),
    "--septena-sym-shake-ms": `${k.shake.durationMs}ms`,
    "--septena-sym-shake-deg": `${k.shake.degrees}deg`,
    "--septena-sym-draw-ms": `${k.draw.durationMs}ms`,
    "--septena-sym-draw-from": String(k.draw.fromScale),
    "--septena-sym-breathe-ms": `${k.breathe.durationMs}ms`,
    "--septena-sym-breathe-scale": String(k.breathe.minScale),
    "--septena-sym-breathe-opacity": String(k.breathe.minOpacity),
  };
}
