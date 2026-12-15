import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

export interface SpotlightCardProps {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  /** 0 disables the glow entirely. */
  intensity?: number;
  /** Radius of the highlight in px. */
  size?: number;
  /** Adds a lit 1px rim in addition to the surface glow. */
  edge?: boolean;
}

/**
 * Pointer-tracking highlight surface.
 *
 * Adapted from the React Bits `SpotlightCard` component (MIT + Commons Clause,
 * David Haz). The original paints through rAF with an exponential falloff; this
 * one keeps the same feel but writes CSS custom properties directly, so no
 * per-frame React state is involved.
 */
export function SpotlightCard({ children, className, style, intensity = 1, size = 260, edge = false }: SpotlightCardProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || intensity <= 0) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (window.matchMedia("(hover: none)").matches) return;

    let frame = 0;
    let target = { x: 0, y: 0 };
    let current = { x: 0, y: 0 };

    const paint = () => {
      frame = 0;
      current = {
        x: current.x + (target.x - current.x) * 0.22,
        y: current.y + (target.y - current.y) * 0.22,
      };
      el.style.setProperty("--spot-x", `${current.x.toFixed(1)}px`);
      el.style.setProperty("--spot-y", `${current.y.toFixed(1)}px`);
      if (Math.abs(target.x - current.x) > 0.4 || Math.abs(target.y - current.y) > 0.4) {
        frame = requestAnimationFrame(paint);
      }
    };

    const onMove = (event: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      target = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      if (!frame) frame = requestAnimationFrame(paint);
    };

    const onEnter = (event: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      target = { ...current };
      el.style.setProperty("--spot-x", `${current.x.toFixed(1)}px`);
      el.style.setProperty("--spot-y", `${current.y.toFixed(1)}px`);
      el.dataset.lit = "true";
    };

    const onLeave = () => {
      el.dataset.lit = "false";
    };

    el.style.setProperty("--spot-size", `${size}px`);
    el.addEventListener("pointerenter", onEnter);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", onLeave);

    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("pointerenter", onEnter);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
    };
  }, [intensity, size]);

  return (
    <div
      ref={ref}
      className={["spotlight", edge ? "spotlight--edge" : "", className ?? ""].filter(Boolean).join(" ")}
      style={{ ...style, "--spot-intensity": String(intensity) } as CSSProperties}
    >
      {children}
    </div>
  );
}
