import type { CSSProperties } from "react";
import { cn } from "@/lib/cn";
import { DEFAULT_AUDIENCE_CHIPS } from "@/lib/targeting";
import { InView } from "./InView";

type AudienceTargetingProps = {
  /**
   * The filters, in order. The first one is drawn as the service area (dots
   * outside a ring dim), each later one dims a share of what's left. Use 2 to
   * 4 chips. Default: area, ages 35 to 64, home improvement.
   */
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

/** Seconds between chips turning on, and when the first one does. */
const STEP = 1.1;
const START = 0.35;

/** Share of in-area dots each later filter keeps, tuned so about 1 in 4 survive. */
const SURVIVING_SHARE_OF_AREA = 0.26;

/** Small deterministic hash in [0, 1), so server and client always agree. */
function hash(i: number): number {
  let x = Math.imul(i + 1, 0x9e3779b1) ^ 0x85ebca6b;
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
}

type Dot = { x: number; y: number; stage: number };

/**
 * Assigns each dot the chip index at which it dims, or `chips` (the count)
 * for dots that stay lit to the end.
 */
function buildDots(cols: number, rows: number, chips: number): { dots: Dot[]; ring: { cx: number; cy: number; rx: number; ry: number } } {
  const w = cols * GAP;
  const h = rows * GAP;
  const ring = { cx: w * 0.5, cy: h * 0.52, rx: w * 0.34, ry: h * 0.4 };
  const later = Math.max(chips - 1, 1);
  const keep = Math.pow(SURVIVING_SHARE_OF_AREA, 1 / later);

  const dots: Dot[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const x = c * GAP + GAP / 2;
      const y = r * GAP + GAP / 2;
      const inside = ((x - ring.cx) / ring.rx) ** 2 + ((y - ring.cy) / ring.ry) ** 2 <= 1;

      let stage = chips;
      if (chips > 0 && !inside) {
        stage = 0;
      } else if (chips > 1) {
        // Survive each later filter with probability `keep`.
        let h = hash(i);
        for (let k = 1; k < chips; k++) {
          if (h >= keep) {
            stage = k;
            break;
          }
          h = h / keep;
        }
      }
      dots.push({ x, y, stage });
    }
  }
  return { dots, ring };
}

const delay = (seconds: number) => ({ "--d": `${seconds.toFixed(2)}s` }) as CSSProperties;

/** Transition delay from --d, dropped under reduced motion (the final state shows at once). */
const DELAYED = "[transition-delay:var(--d)] motion-reduce:[transition-delay:0s]";

/**
 * "Who" targeting, drawn as households narrowing down. A grid of dots stands
 * for households. Chips turn on one at a time, and the dots that don't match
 * each one dim, leaving a small bright group that glows. Plays once when it
 * scrolls into view; under reduced motion it shows the final state.
 *
 * An illustration only: no numbers, and the dot counts aren't data.
 * Pair it with TargetingMap: the map shows where, this shows who.
 */
export function AudienceTargeting({
  chips = DEFAULT_AUDIENCE_CHIPS,
  caption = DEFAULT_CAPTION,
  size = "md",
  className,
}: AudienceTargetingProps) {
  const { cols, rows } = GRID[size];
  const { dots, ring } = buildDots(cols, rows, chips.length);
  const W = cols * GAP;
  const H = rows * GAP;
  const chipAt = (i: number) => START + i * STEP;
  const doneAt = chipAt(chips.length) - 0.2;

  const label = `Illustration: dots stand for households. Filters turn on one by one: ${chips.join(
    ", then ",
  )}. Households that don't match fade, leaving a small group.`;

  return (
    <InView
      as="figure"
      mode="once"
      rootMargin="0px 0px -15% 0px"
      className={cn("mx-auto w-full select-none", size === "sm" ? "max-w-[300px]" : "max-w-[460px]", className)}
    >
      <div role="img" aria-label={label}>
        <div className="flex items-start justify-between gap-3">
          <ul className={cn("flex min-w-0 flex-wrap gap-1.5", size === "md" && "sm:gap-2")}>
            {chips.map((chip, i) => (
              <li
                key={`${i}-${chip}`}
                style={delay(chipAt(i))}
                className={cn(
                  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-border-bright bg-white/[0.02] px-2.5 py-1 font-medium text-text-muted",
                  "transition-[color,background-color,border-color,box-shadow] duration-500",
                  "lit:border-accent/60 lit:bg-accent/[0.12] lit:text-text lit:shadow-[0_0_14px_-4px_rgba(79,142,255,0.7)]",
                  DELAYED,
                  size === "sm" ? "text-[11px]" : "text-xs",
                )}
              >
                <span
                  aria-hidden
                  style={delay(chipAt(i))}
                  className={cn(
                    "size-1.5 shrink-0 rounded-full bg-white/25 transition-[background-color,box-shadow] duration-500",
                    "lit:bg-accent-soft lit:shadow-[0_0_6px_var(--color-accent)]",
                    DELAYED,
                  )}
                />
                {chip}
              </li>
            ))}
          </ul>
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
            style={delay(chipAt(0))}
            className={cn("opacity-0 transition-opacity duration-700 lit:opacity-100", DELAYED)}
          />

          {dots.map((d, i) => {
            const survivor = d.stage >= chips.length;
            return (
              <g key={i}>
                {survivor && (
                  <circle
                    cx={d.x}
                    cy={d.y}
                    r={DOT_R * 2.6}
                    fill="#4f8eff"
                    style={delay(doneAt)}
                    className={cn("opacity-0 transition-opacity duration-1000 lit:opacity-30", DELAYED)}
                  />
                )}
                <circle
                  cx={d.x}
                  cy={d.y}
                  r={DOT_R}
                  style={delay(survivor ? doneAt : chipAt(d.stage) + 0.15)}
                  className={cn(
                    "fill-[#c9dcff] transition-[opacity,fill] duration-700",
                    survivor
                      ? "opacity-80 lit:fill-[#7eb3ff] lit:opacity-100"
                      : d.stage === 0
                        ? "opacity-80 lit:opacity-[0.12]"
                        : "opacity-80 lit:opacity-25",
                    DELAYED,
                  )}
                />
              </g>
            );
          })}
        </svg>
      </div>

      <figcaption
        style={delay(doneAt)}
        className={cn(
          "text-center text-text-dim transition-colors duration-700 lit:text-text",
          DELAYED,
          size === "sm" ? "mt-2.5 text-xs" : "mt-3 text-sm",
        )}
      >
        {caption}
      </figcaption>
    </InView>
  );
}
