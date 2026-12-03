import type { CSSProperties } from "react";
import { cn } from "@/lib/cn";
import { InView } from "@/components/visuals/InView";

type IndustryTvProps = {
  /** The made-up business shown on the screen. */
  businessName: string;
  /** Position in the grid. Picks the tile's loop length, offset and dot pattern. */
  index?: number;
  className?: string;
};

/*
 * Geometry, in viewBox units. The TV is drawn straight on, centered, about
 * 70% of the box width, with its top at the top of the box. The screen is
 * exactly 16:9, so the HTML overlay lines up with the SVG bezel at any width.
 */
const W = 288;
const H = 140;
const BEZEL = { x: 44, y: 4, w: 200, h: 116, r: 8 };
const INSET = 4;
const SCREEN = { x: BEZEL.x + INSET, y: BEZEL.y + INSET, w: BEZEL.w - INSET * 2, h: BEZEL.h - INSET * 2 };
const STAND_TOP = BEZEL.y + BEZEL.h;

/* Dot grid, the same spacing and dot size as AudienceTargeting. */
const GAP = 20;
const DOT_R = 3.4;
const HALO_R = DOT_R * 2.6;

/*
 * The loop. Each tile gets its own cycle length and starting offset, chosen
 * so the six resets stay at least a second apart for the first 45 seconds
 * and rarely meet after that. Index past the table wraps around.
 */
const CYCLES = [
  { seconds: 9.8, offset: 1.4 },
  { seconds: 10.55, offset: 8.5 },
  { seconds: 10.25, offset: 0.6 },
  { seconds: 10.3, offset: 9.8 },
  { seconds: 9.7, offset: 2.3 },
  { seconds: 10.75, offset: 7.7 },
] as const;

/*
 * Which dots light in which cycle. Each dot lights once every 3 or 4 cycles,
 * at its own phase, so the lit set changes every cycle and only repeats
 * every 12. With 14 dots on a 3-cycle and 20 on a 4-cycle, each cycle peaks
 * at 9 or 10 of the 34 dots (26 to 29%).
 */
const EVERY_3 = 14;

/* Within a cycle, as a share of it: the ripple runs from RIPPLE_START to RIPPLE_END. */
const RIPPLE_LEVELS = 10;
const RIPPLE_START = 0.06;
const RIPPLE_END = 0.78;
const FADE_IN = 0.06;
/** Dots fade back to dim from here to the end of the cycle, while the bar resets. */
const FADE_OUT = 0.96;

/** Under reduced motion, about 1 in 5 dots shows lit. */
const REST_SHARE = 0.2;

/** Small deterministic hash in [0, 1), so server and client always agree. Same as AudienceTargeting. */
function hash(i: number): number {
  let x = Math.imul(i + 1, 0x9e3779b1) ^ 0x85ebca6b;
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
}

/** Dot positions around the set. Dots behind the TV and the stand are left out. */
const POSITIONS: { x: number; y: number; d: number }[] = (() => {
  const cols = Math.floor(W / GAP);
  const rows = Math.floor(H / GAP);
  const ox = (W - cols * GAP) / 2 + GAP / 2;
  const oy = (H - rows * GAP) / 2 + GAP / 2;
  const pad = 7;
  const cx = W / 2;
  const cy = BEZEL.y + BEZEL.h / 2;
  const out = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = ox + c * GAP;
      const y = oy + r * GAP;
      const behindTv =
        x > BEZEL.x - pad && x < BEZEL.x + BEZEL.w + pad && y > BEZEL.y - pad && y < BEZEL.y + BEZEL.h + pad;
      const behindStand = y > STAND_TOP && Math.abs(x - cx) < 40;
      if (behindTv || behindStand) continue;
      // Elliptical distance from the TV's center, so the ripple spreads in rings around the set.
      out.push({ x, y, d: Math.hypot((x - cx) / (W / 2), (y - cy) / (H / 2)) });
    }
  }
  return out;
})();

type Dot = { x: number; y: number; every: 3 | 4; phase: number; level: number; rest: boolean };

/**
 * One tile's dots. A seeded shuffle splits them into the 3-cycle and
 * 4-cycle groups and deals out phases evenly, so every cycle lights about
 * the same number. Each dot's ripple level follows its distance from the TV,
 * with jitter so a few come on at a time.
 */
function buildDots(seed: number): Dot[] {
  const near = Math.min(...POSITIONS.map((p) => p.d));
  const far = Math.max(...POSITIONS.map((p) => p.d));
  const order = POSITIONS.map((_, i) => ({ i, h: hash(i * 31 + seed * 7919) })).sort((a, b) => a.h - b.h);
  const rank = new Map(order.map(({ i }, r) => [i, r]));
  const restOrder = POSITIONS.map((_, i) => ({ i, h: hash(i * 47 + seed * 31337) })).sort((a, b) => a.h - b.h);
  const rest = new Set(restOrder.slice(0, Math.round(POSITIONS.length * REST_SHARE)).map(({ i }) => i));

  return POSITIONS.map((p, i) => {
    const r = rank.get(i) ?? 0;
    const every = r < EVERY_3 ? 3 : 4;
    const phase = (r < EVERY_3 ? r : r - EVERY_3) % every;
    const spread = (p.d - near) / (far - near) + (hash(i * 13 + seed * 104729) - 0.5) * 0.35;
    const level = Math.max(0, Math.min(RIPPLE_LEVELS - 1, Math.round(spread * (RIPPLE_LEVELS - 1))));
    return { x: p.x, y: p.y, every, phase, level, rest: rest.has(i) };
  });
}

const keyframeName = (d: Pick<Dot, "every" | "phase" | "level">) => `itv-dot-${d.every}-${d.phase}-${d.level}`;

/**
 * One keyframe set per (cycle count, phase, ripple level): 70 in all,
 * shared by every tile. A dot's animation spans `every` cycles and lights
 * only in cycle `phase`: off, fades in at its ripple time, holds, and fades
 * out with the reset.
 */
const DOT_KEYFRAMES = (() => {
  const pc = (n: number) => `${+(n * 100).toFixed(3)}%`;
  let css = "";
  for (const every of [3, 4] as const) {
    for (let phase = 0; phase < every; phase++) {
      for (let level = 0; level < RIPPLE_LEVELS; level++) {
        const t = RIPPLE_START + ((RIPPLE_END - RIPPLE_START) * level) / (RIPPLE_LEVELS - 1);
        const at = (x: number) => pc((phase + x) / every);
        css +=
          `@keyframes ${keyframeName({ every, phase, level })}{` +
          `0%,${at(t)}{opacity:0}${at(t + FADE_IN)},${at(FADE_OUT)}{opacity:1}${at(1)},100%{opacity:0}}`;
      }
    }
  }
  return css;
})();

/**
 * The dot keyframes, as a <style> React hoists into <head>. Render it once
 * per page section, not per tile: each copy would also ride along in the
 * page data.
 */
export function IndustryTvKeyframes() {
  return (
    <style href="industry-tv-dots" precedence="default">
      {DOT_KEYFRAMES}
    </style>
  );
}

/** Patterns by tile index, built once per module. */
const patterns = new Map<number, Dot[]>();
function dotsFor(index: number): Dot[] {
  let dots = patterns.get(index);
  if (!dots) patterns.set(index, (dots = buildDots(index)));
  return dots;
}

/** Every dim dot as one path of circles: one element instead of dozens. Same for every tile. */
const DIM_DOTS_PATH = POSITIONS.map(
  (d) => `M${d.x - DOT_R} ${d.y}a${DOT_R} ${DOT_R} 0 1 0 ${DOT_R * 2} 0a${DOT_R} ${DOT_R} 0 1 0 ${-DOT_R * 2} 0`,
).join("");

/** Positions as percentages of the box. */
const pct = (n: number, of: number) => `${+((n / of) * 100).toFixed(3)}%`;
const SCREEN_STYLE: CSSProperties = {
  left: pct(SCREEN.x, W),
  top: pct(SCREEN.y, H),
  width: pct(SCREEN.w, W),
  height: pct(SCREEN.h, H),
};

/**
 * Font size for the name in cqw of the screen. Everything scales with the
 * card, so a size that fits at one width fits at all of them. Estimated from
 * the length (about 0.52em per character in Geist semibold, measured) to
 * fill about 80% of the screen width, capped so short names don't shout.
 */
function nameSize(name: string): string {
  const textArea = 84; // % of screen width, inside the side padding
  return `${Math.min(9, textArea / (name.length * 0.52)).toFixed(2)}cqw`;
}

/**
 * The industry tile graphic: a line-drawn TV playing a spot for a made-up
 * local business, while households around it light up as they tune in.
 *
 * Server rendered, and the motion is CSS only (app/visuals.css), so it adds
 * no JavaScript beyond InView. On a loop: the progress bar fills and resets,
 * the screen glow breathes, and a different set of dots ripples on each
 * cycle. Each tile has its own loop length and offset, so they don't move in
 * step. Pauses off screen and in a hidden tab, and picks up where it left
 * off. The name, Ad badge and screen are always visible. Under reduced
 * motion it shows a still: bar a third of the way, about 1 in 5 dots lit.
 *
 * Decorative: the tile's heading already names the industry. Render
 * <IndustryTvKeyframes /> once wherever tiles are used.
 */
export function IndustryTv({ businessName, index = 0, className }: IndustryTvProps) {
  const dots = dotsFor(index);
  const cycle = CYCLES[index % CYCLES.length];

  return (
    <InView
      aria-hidden
      pauseWhenHidden
      className={cn("relative w-full select-none", className)}
      style={
        {
          aspectRatio: `${W} / ${H}`,
          "--itv-dot-w": pct(HALO_R * 2, W),
          "--itv-cycle": `${cycle.seconds}s`,
          "--itv-offset": `${-cycle.offset}s`,
        } as CSSProperties
      }
    >
      <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 block size-full" fill="none">
        {/* Households */}
        <path d={DIM_DOTS_PATH} fill="#c9dcff" fillOpacity="0.16" />

        {/* The set: bezel, slim neck and foot */}
        <rect
          x={BEZEL.x}
          y={BEZEL.y}
          width={BEZEL.w}
          height={BEZEL.h}
          rx={BEZEL.r}
          className="fill-[#07080b] stroke-border-bright"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={`M${W / 2 - 9} ${STAND_TOP} L${W / 2 - 13} ${STAND_TOP + 10} H${W / 2 + 13} L${W / 2 + 9} ${STAND_TOP}`}
          className="fill-[#07080b] stroke-border-bright"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        <rect
          x={W / 2 - 34}
          y={STAND_TOP + 10}
          width={68}
          height={3}
          rx={1.5}
          className="fill-[#07080b] stroke-border-bright"
          vectorEffect="non-scaling-stroke"
        />
      </svg>

      {/* Lit households. HTML, not SVG, so their fades run on the compositor. */}
      {dots.map((d, i) => (
        <span
          key={i}
          className={cn("itv-dot anim-loop", d.rest && "itv-dot-rest")}
          style={
            {
              left: pct(d.x - HALO_R, W),
              top: pct(d.y - HALO_R, H),
              "--itv-every": d.every,
              animationName: keyframeName(d),
            } as CSSProperties
          }
        />
      ))}

      {/* Screen. A size container, so everything inside scales with it. */}
      <div className="@container absolute overflow-hidden rounded-[5px] bg-[#060b1c]" style={SCREEN_STYLE}>
        <div className="itv-glow anim-loop absolute inset-0 bg-[radial-gradient(ellipse_70%_75%_at_50%_50%,rgba(79,142,255,0.62),rgba(46,92,190,0.3)_45%,transparent_78%)]" />
        <div className="absolute inset-0 bg-[linear-gradient(115deg,rgba(255,255,255,0.07),transparent_35%)]" />

        <p
          className="absolute inset-0 flex items-center justify-center px-[8%] text-center font-display leading-[1.08] font-semibold tracking-[-0.02em] text-balance text-white"
          style={{ fontSize: nameSize(businessName) }}
        >
          {businessName}
        </p>

        {/* Ad badge, as on the hero TV */}
        <div className="absolute top-[7%] left-[5%] flex items-center gap-[1.8cqw] rounded-[1.6cqw] bg-black/50 px-[2.6cqw] py-[1.4cqw] text-[4.4cqw] leading-none font-semibold tracking-wide text-white/90">
          <span className="anim-loop size-[1.9cqw] animate-pulse-dot rounded-full bg-gold" />
          Ad
        </div>

        <div className="absolute inset-x-[5%] bottom-[7%] h-[max(2px,1.1cqw)] overflow-hidden rounded-full bg-white/15">
          <div className="itv-bar anim-loop h-full rounded-full bg-gold" />
        </div>
      </div>
    </InView>
  );
}
