"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/cn";
import { DEFAULT_AUDIENCE_CHIP_SETS } from "@/lib/targeting";

type AudienceTargetingProps = {
  /**
   * Example chip sets, one per loop, in order. Each set is the filters in
   * order: the first is drawn as the service area (dots outside a ring dim),
   * each later one dims a share of what's left. Use 2 to 4 chips per set.
   * One set repeats every loop. Default: the examples in lib/targeting.ts.
   */
  chipSets?: readonly (readonly string[])[];
  /** A single chip set, repeated every loop. Shorthand for chipSets={[chips]}. */
  chips?: readonly string[];
  caption?: string;
  /** sm for stepper cards and narrow columns, md for wider spots. */
  size?: "sm" | "md";
  className?: string;
};

const DEFAULT_CAPTION = "Your ad goes to the households most likely to need you.";

const GRID = {
  sm: { cols: 12, rows: 8 },
  md: { cols: 15, rows: 9 },
} as const;

/** Space between dots, in viewBox units. */
const GAP = 20;
const DOT_R = 3.4;

/** Share of in-area dots that stay lit at the end, about 1 in 4. */
const SURVIVING_SHARE_OF_AREA = 0.26;

/*
 * The loop, for a set of n chips. Steps:
 *   0        all dots normal, no chips on
 *   1..n     chip k is on (and every chip before it); non-matching dots dim
 *   n + 1    hold: the small group glows, caption lit
 *   n + 2    reset: chips off, dots fade back (labels crossfade out here)
 * Seconds each step lasts before the next one. About 8.3s for 3 chips.
 */
const IDLE = 1.0;
const CHIP = 1.2;
const LAST_CHIP = 1.0;
const HOLD = 2.8;
const RESET = 1.1;

function stepSeconds(step: number, n: number): number {
  if (step === 0) return IDLE;
  if (step < n) return CHIP;
  if (step === n) return LAST_CHIP;
  if (step === n + 1) return HOLD;
  return RESET;
}

/** Small deterministic hash in [0, 1), so server and client always agree. */
function hash(i: number): number {
  let x = Math.imul(i + 1, 0x9e3779b1) ^ 0x85ebca6b;
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
}

type Ring = { cx: number; cy: number; rx: number; ry: number };
type Dot = { x: number; y: number; inside: boolean };

function buildGrid(cols: number, rows: number): { dots: Dot[]; ring: Ring } {
  const w = cols * GAP;
  const h = rows * GAP;
  const ring = { cx: w * 0.5, cy: h * 0.52, rx: w * 0.34, ry: h * 0.4 };
  const dots: Dot[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * GAP + GAP / 2;
      const y = r * GAP + GAP / 2;
      const inside = ((x - ring.cx) / ring.rx) ** 2 + ((y - ring.cy) / ring.ry) ** 2 <= 1;
      dots.push({ x, y, inside });
    }
  }
  return { dots, ring };
}

/**
 * The chip index at which each dot dims, or n for dots that stay lit to the
 * end. Dots outside the ring dim with the first chip. Inside, a seeded shuffle
 * picks a fixed share to survive and splits the rest evenly across the later
 * chips, so each loop ends with a different but equally small bright group.
 */
function buildStages(dots: Dot[], n: number, seed: number): number[] {
  const stages = dots.map((d) => (d.inside || n === 0 ? n : 0));
  if (n < 2) return stages;

  const inside = dots
    .map((d, i) => ({ i, inside: d.inside }))
    .filter((d) => d.inside)
    .map(({ i }) => ({ i, h: hash(i * 31 + seed * 7919) }))
    .sort((a, b) => a.h - b.h);
  const keep = Math.max(1, Math.round(inside.length * SURVIVING_SHARE_OF_AREA));
  const rest = inside.length - keep;
  inside.forEach(({ i }, rank) => {
    if (rank < keep) return;
    stages[i] = 1 + Math.floor(((rank - keep) / rest) * (n - 1));
  });
  return stages;
}

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onChange: () => void) {
  const mq = window.matchMedia(REDUCED_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia(REDUCED_QUERY).matches,
    () => false,
  );
}

const EASE = "ease-in-out";

/**
 * "Who" targeting, drawn as households narrowing down. A grid of dots stands
 * for households. Chips turn on one at a time, and the dots that don't match
 * each one dim, leaving a small bright group that glows. Then it resets and
 * loops, moving to the next example set each time, so it pairs with the
 * always-moving TargetingMap.
 *
 * Plays only while on screen and the tab is visible, and picks up where it
 * paused. Under reduced motion it shows the final state of the first set.
 *
 * An illustration only: no numbers, and the dot counts aren't data.
 * Pair it with TargetingMap: the map shows where, this shows who.
 */
export function AudienceTargeting({
  chipSets,
  chips,
  caption = DEFAULT_CAPTION,
  size = "md",
  className,
}: AudienceTargetingProps) {
  const sets = chipSets?.length ? chipSets : chips?.length ? [chips] : DEFAULT_AUDIENCE_CHIP_SETS;
  const countsKey = sets.map((s) => s.length).join(",");

  const { cols, rows } = GRID[size];
  const { dots, ring } = useMemo(() => buildGrid(cols, rows), [cols, rows]);
  const W = cols * GAP;
  const H = rows * GAP;

  const reduced = usePrefersReducedMotion();
  const [onScreen, setOnScreen] = useState(false);
  const [tabVisible, setTabVisible] = useState(true);
  const [pos, setPos] = useState({ loop: 0, step: 0 });
  const posRef = useRef(pos);
  /** Seconds already spent in the current step before the last pause. */
  const spentRef = useRef(0);
  const rootRef = useRef<HTMLElement>(null);

  const running = onScreen && tabVisible && !reduced;

  // On screen?
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      const id = window.setTimeout(() => setOnScreen(true));
      return () => window.clearTimeout(id);
    }
    const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting), {
      rootMargin: "0px 0px -10% 0px",
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Tab visible?
  useEffect(() => {
    const update = () => setTabVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  // The loop: one timer per step. Pausing banks the time spent in the step.
  useEffect(() => {
    if (!running) return;
    const counts = countsKey.split(",").map(Number);
    let timer = 0;
    let startedAt = performance.now();

    const schedule = () => {
      const { loop, step } = posRef.current;
      const n = counts[loop % counts.length];
      const wait = Math.max(0, stepSeconds(step, n) - spentRef.current);
      startedAt = performance.now();
      timer = window.setTimeout(() => {
        spentRef.current = 0;
        const next = step >= n + 2 ? { loop: loop + 1, step: 0 } : { loop, step: step + 1 };
        posRef.current = next;
        setPos(next);
        schedule();
      }, wait * 1000);
    };
    schedule();

    return () => {
      window.clearTimeout(timer);
      spentRef.current += (performance.now() - startedAt) / 1000;
    };
  }, [running, countsKey]);

  // What to draw. Reduced motion: the finished first set, no loop.
  const setIndex = reduced ? 0 : pos.loop % sets.length;
  const seed = reduced ? 0 : pos.loop;
  const n = sets[setIndex].length;
  const step = reduced ? n + 1 : Math.min(pos.step, n + 2);
  const done = step === n + 1;
  const narrowing = step >= 1 && step <= n + 1;
  const fadingOut = step === n + 2 && sets.length > 1;

  const stages = useMemo(() => buildStages(dots, n, seed), [dots, n, seed]);

  const filters = sets.map((s) => `${s.join(", then ")}.`);
  const label =
    sets.length > 1
      ? `Illustration: dots stand for households. It cycles through ${sets.length} example audiences, turning filters on one by one. Example 1: ${filters
          .map((f, i) => (i === 0 ? f : `Example ${i + 1}: ${f}`))
          .join(" ")} Each time, households that don't match fade, leaving a small group.`
      : `Illustration: dots stand for households. On a loop, filters turn on one by one: ${filters[0]} Households that don't match fade, leaving a small group.`;

  return (
    <figure
      ref={rootRef}
      className={cn("mx-auto w-full select-none", size === "sm" ? "max-w-[300px]" : "max-w-[460px]", className)}
    >
      <div role="img" aria-label={label}>
        <div className="flex items-start justify-between gap-3">
          {/* Every set sits in the same grid cell, so the row is as tall as the tallest set and never changes height. */}
          <div className="grid min-w-0">
            {sets.map((set, s) => {
              const current = s === setIndex;
              return (
                <ul
                  key={s}
                  className={cn(
                    "col-start-1 row-start-1 flex min-w-0 flex-wrap content-start gap-1.5 transition-opacity duration-500",
                    EASE,
                    size === "md" && "sm:gap-2",
                    current && !fadingOut ? "opacity-100" : "opacity-0",
                  )}
                >
                  {set.map((chip, i) => {
                    const on = current && narrowing && i < step;
                    return (
                      <li
                        key={`${i}-${chip}`}
                        className={cn(
                          "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 font-medium",
                          "transition-[color,background-color,border-color,box-shadow] duration-500",
                          EASE,
                          on
                            ? "border-accent/60 bg-accent/[0.12] text-text shadow-[0_0_14px_-4px_rgba(79,142,255,0.7)]"
                            : "border-border-bright bg-white/[0.02] text-text-muted",
                          size === "sm" ? "text-[11px]" : "text-xs",
                        )}
                      >
                        <span
                          aria-hidden
                          className={cn(
                            "size-1.5 shrink-0 rounded-full transition-[background-color,box-shadow] duration-500",
                            EASE,
                            on ? "bg-accent-soft shadow-[0_0_6px_var(--color-accent)]" : "bg-white/25",
                          )}
                        />
                        {chip}
                      </li>
                    );
                  })}
                </ul>
              );
            })}
          </div>
          <span className="mt-1 shrink-0 text-[10px] font-semibold tracking-wider text-text-muted uppercase">
            Illustration
          </span>
        </div>

        <svg
          viewBox={`0 0 ${W} ${H}`}
          aria-hidden
          className={cn("block h-auto w-full overflow-visible", size === "sm" ? "mt-3" : "mt-4")}
        >
          {/* The service area ring, drawn in with the first chip. */}
          <ellipse
            cx={ring.cx}
            cy={ring.cy}
            rx={ring.rx + 4}
            ry={ring.ry + 4}
            fill="rgba(79,142,255,0.05)"
            stroke="#7eb3ff"
            strokeOpacity="0.55"
            strokeDasharray="4 4"
            vectorEffect="non-scaling-stroke"
            className={cn("transition-opacity duration-700", EASE, narrowing ? "opacity-100" : "opacity-0")}
          />

          {/* Glow behind the dots that stay lit. Only in-area dots can survive. */}
          {dots.map((d, i) =>
            d.inside ? (
              <circle
                key={`g${i}`}
                cx={d.x}
                cy={d.y}
                r={DOT_R * 2.6}
                fill="#4f8eff"
                className={cn(
                  "transition-opacity duration-1000",
                  EASE,
                  done && stages[i] >= n ? "opacity-30" : "opacity-0",
                )}
              />
            ) : null,
          )}

          {dots.map((d, i) => {
            const stage = stages[i];
            const survivor = stage >= n;
            const dimmed = narrowing && stage < step;
            const glowing = done && survivor;
            return (
              <circle
                key={i}
                cx={d.x}
                cy={d.y}
                r={DOT_R}
                className={cn(
                  "transition-[opacity,fill] duration-700",
                  EASE,
                  // Dim just after the chip lights; come back without a pause.
                  dimmed && "delay-150 motion-reduce:delay-0",
                  glowing ? "fill-[#7eb3ff] opacity-100" : "fill-[#c9dcff]",
                  !glowing && (dimmed ? (stage === 0 ? "opacity-[0.12]" : "opacity-25") : "opacity-80"),
                )}
              />
            );
          })}
        </svg>
      </div>

      <figcaption
        className={cn(
          "text-center transition-colors duration-700",
          EASE,
          done ? "text-text" : "text-text-dim",
          size === "sm" ? "mt-2.5 text-xs" : "mt-3 text-sm",
        )}
      >
        {caption}
      </figcaption>
    </figure>
  );
}
