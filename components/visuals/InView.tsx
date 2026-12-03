"use client";

import { useEffect, useRef, type ComponentProps, type ElementType } from "react";

type InViewProps<T extends ElementType> = {
  as?: T;
  /**
   * "play": toggles data-playing while on screen, so looping CSS animations
   * run only when visible.
   * "once": sets data-lit the first time it enters view, and leaves it set.
   */
  mode?: "play" | "once";
  /**
   * "play" mode only: also drop data-playing while the browser tab is
   * hidden, so paused CSS animations pick up where they left off.
   */
  pauseWhenHidden?: boolean;
  rootMargin?: string;
  threshold?: number;
} & Omit<ComponentProps<T>, "as">;

/**
 * Marks an element with a data attribute while it's on screen. All motion
 * lives in CSS (see app/visuals.css), keyed off data-playing and data-lit, so
 * this is the only JavaScript the visuals need.
 */
export function InView<T extends ElementType = "div">({
  as,
  mode = "play",
  pauseWhenHidden = false,
  rootMargin,
  threshold = 0,
  ...props
}: InViewProps<T>) {
  const ref = useRef<HTMLElement>(null);
  const Tag: ElementType = as ?? "div";

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const attr = mode === "once" ? "data-lit" : "data-playing";
    const watchTab = pauseWhenHidden && mode === "play";

    let onScreen = false;
    const apply = () => {
      const play = onScreen && !(watchTab && document.visibilityState === "hidden");
      if (play) el.setAttribute(attr, "");
      else el.removeAttribute(attr);
    };

    if (watchTab) document.addEventListener("visibilitychange", apply);
    const stopWatchingTab = () => {
      if (watchTab) document.removeEventListener("visibilitychange", apply);
    };

    if (typeof IntersectionObserver === "undefined") {
      onScreen = true;
      apply();
      return stopWatchingTab;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          onScreen = true;
          apply();
          if (mode === "once") observer.disconnect();
        } else if (mode === "play") {
          onScreen = false;
          apply();
        }
      },
      { rootMargin, threshold },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      stopWatchingTab();
    };
  }, [mode, pauseWhenHidden, rootMargin, threshold]);

  return <Tag ref={ref} {...props} />;
}
