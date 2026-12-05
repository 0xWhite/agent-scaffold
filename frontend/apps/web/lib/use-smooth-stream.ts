"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Smoothly reveals incoming streamed text character-by-character at 60fps
 * with adaptive speed so bursts from SSE chunks feel like a fast typewriter
 * without ever falling far behind.
 */
export function useSmoothStream(target: string | undefined, active: boolean): string {
  const full = target ?? "";
  const [displayed, setDisplayed] = useState(full);
  const displayedRef = useRef(displayed);
  const targetRef = useRef(full);
  const rafRef = useRef<number | null>(null);

  targetRef.current = full;

  useEffect(() => {
    if (!full) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      displayedRef.current = "";
      setDisplayed("");
      return;
    }

    if (!active) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      displayedRef.current = full;
      setDisplayed(full);
      return;
    }

    // If the text was replaced with a completely different prefix, reset smoothly.
    if (!full.startsWith(displayedRef.current)) {
      displayedRef.current = "";
      setDisplayed("");
    }

    if (displayedRef.current.length >= full.length) return;
    if (rafRef.current !== null) return;

    const tick = () => {
      const current = displayedRef.current;
      const goal = targetRef.current;
      if (!goal || current.length >= goal.length) {
        rafRef.current = null;
        return;
      }

      const remaining = goal.slice(current.length);
      const chars = Array.from(remaining);
      const backlog = chars.length;

      // Fast, smooth typewriter pacing: 1 char/frame (~60 chars/s) for small bursts,
      // smoothly accelerating when the incoming buffer grows larger.
      let step = 1;
      if (backlog > 220) step = Math.ceil(backlog / 30);
      else if (backlog > 90) step = 4;
      else if (backlog > 30) step = 2;

      const next = current + chars.slice(0, step).join("");
      displayedRef.current = next;
      setDisplayed(next);

      if (next.length < goal.length) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [full, active]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  return displayed;
}
