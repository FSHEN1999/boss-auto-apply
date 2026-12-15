import { useRef, type CSSProperties, type HTMLAttributes, type ReactNode } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";

import { useReducedMotion } from "./useReducedMotion";

gsap.registerPlugin(ScrollTrigger, useGSAP);

export interface AnimatedContentProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  /** Pixels the block travels on entry. */
  distance?: number;
  direction?: "vertical" | "horizontal";
  duration?: number;
  delay?: number;
  ease?: string;
  initialOpacity?: number;
  /** Animate children one after another instead of as one block. */
  stagger?: number;
  /** Re-run when this value changes (e.g. the selected tab). */
  replayKey?: string | number;
  style?: CSSProperties;
}

/**
 * Scroll-reveal wrapper.
 *
 * Adapted from the React Bits `AnimatedContent` component (MIT + Commons
 * Clause, David Haz). Kept deliberately small: one trigger, one tween, and a
 * clean revert so nothing leaks between tab switches.
 */
export function AnimatedContent({
  children,
  className,
  distance = 24,
  direction = "vertical",
  duration = 0.7,
  delay = 0,
  ease = "power3.out",
  initialOpacity = 0,
  stagger = 0,
  replayKey,
  style,
  ...rest
}: AnimatedContentProps) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();

  useGSAP(
    () => {
      const el = ref.current;
      if (!el || reduced) return;

      const targets = stagger > 0 && el.children.length > 1 ? Array.from(el.children) : el;
      const offset = direction === "vertical" ? { y: distance } : { x: distance };

      const tween = gsap.fromTo(
        targets,
        { opacity: initialOpacity, ...offset },
        {
          opacity: 1,
          x: 0,
          y: 0,
          duration,
          delay,
          ease,
          stagger: stagger || 0,
          overwrite: true,
          scrollTrigger: { trigger: el, start: "top 92%", once: true },
        },
      );

      return () => {
        tween.scrollTrigger?.kill();
        tween.kill();
      };
    },
    { scope: ref, dependencies: [reduced, replayKey, distance, direction, duration, delay, ease, stagger] },
  );

  return (
    <div ref={ref} className={className ? `animated-content ${className}` : "animated-content"} style={style} {...rest}>
      {children}
    </div>
  );
}
