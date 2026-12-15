import { useEffect, useRef, useState, type CSSProperties, type ElementType } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText as GSAPSplitText } from "gsap/SplitText";
import { useGSAP } from "@gsap/react";

import { useReducedMotion } from "./useReducedMotion";

gsap.registerPlugin(ScrollTrigger, GSAPSplitText, useGSAP);

export type SplitTextEffect = "rise" | "fade" | "blur" | "flip";

export interface SplitTextProps {
  text: string;
  as?: ElementType;
  className?: string;
  style?: CSSProperties;
  /** Per-character stagger in seconds. */
  stagger?: number;
  duration?: number;
  delay?: number;
  effect?: SplitTextEffect;
  /** chars for display headings, words for longer copy. */
  splitType?: "chars" | "words";
  /** Clips the glyphs so they rise out of an invisible mask. */
  mask?: boolean;
  /** "view" waits for the element to enter the viewport. */
  trigger?: "view" | "load";
  align?: CSSProperties["textAlign"];
}

const EFFECTS: Record<SplitTextEffect, { from: gsap.TweenVars; to: gsap.TweenVars; ease: string }> = {
  rise: { from: { opacity: 0, yPercent: 110 }, to: { opacity: 1, yPercent: 0 }, ease: "power4.out" },
  fade: { from: { opacity: 0 }, to: { opacity: 1 }, ease: "power2.out" },
  blur: { from: { opacity: 0, filter: "blur(10px)" }, to: { opacity: 1, filter: "blur(0px)" }, ease: "power2.out" },
  flip: {
    from: { opacity: 0, rotationX: -88, transformPerspective: 640, transformOrigin: "50% 100%" },
    to: { opacity: 1, rotationX: 0 },
    ease: "power3.out",
  },
};

/**
 * Splits a heading into glyphs and animates them in.
 *
 * Adapted from the React Bits `SplitText` component (MIT + Commons Clause,
 * David Haz) — trimmed to the effects this product uses, and wired to respect
 * `prefers-reduced-motion` instead of animating regardless.
 *
 * `autoSplit` re-splits on font load and container resize. Without it, a masked
 * heading keeps the line boxes measured at the original width and clips its
 * glyphs the moment the layout reflows.
 */
export function SplitText({
  text,
  as: Tag = "span",
  className,
  style,
  stagger = 0.022,
  duration = 0.9,
  delay = 0,
  effect = "rise",
  splitType = "chars",
  mask = true,
  trigger = "view",
  align,
}: SplitTextProps) {
  const ref = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();
  const [fontsReady, setFontsReady] = useState(() => typeof document === "undefined" || !document.fonts);

  // Splitting before webfonts settle produces wrong line breaks; wait for them.
  useEffect(() => {
    if (fontsReady || !document.fonts) return;
    let alive = true;
    document.fonts.ready.then(() => {
      if (alive) setFontsReady(true);
    });
    return () => {
      alive = false;
    };
  }, [fontsReady]);

  useGSAP(
    () => {
      const el = ref.current;
      if (!el || reduced || !fontsReady) return;

      const look = EFFECTS[effect];

      const split = GSAPSplitText.create(el, {
        type: splitType,
        mask: mask ? "lines" : undefined,
        linesClass: "split-line",
        charsClass: "split-char",
        wordsClass: "split-word",
        autoSplit: true,
        onSplit(self) {
          const targets = splitType === "chars" ? self.chars : self.words;
          return gsap.fromTo(
            targets,
            { ...look.from },
            {
              ...look.to,
              duration,
              delay,
              ease: look.ease,
              stagger,
              overwrite: true,
              ...(trigger === "view"
                ? { scrollTrigger: { trigger: el, start: "top 88%", once: true } }
                : {}),
            },
          );
        },
      });

      return () => {
        split.revert();
      };
    },
    { scope: ref, dependencies: [text, effect, splitType, trigger, reduced, fontsReady, stagger, duration, delay, mask] },
  );

  return (
    <Tag ref={ref} className={className} style={{ textAlign: align, ...style }}>
      {text}
    </Tag>
  );
}
