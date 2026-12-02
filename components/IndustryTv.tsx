import type { CSSProperties } from "react";
import { cn } from "@/lib/cn";
import { InView } from "@/components/visuals/InView";

type IndustryTvProps = {
  /** The made-up business shown on the screen. */
  businessName: string;
  /** Position in the grid. Staggers the start so tiles don't move in lockstep. */
  index?: number;
  className?: string;
};

/*
 * Geometry, in viewBox units. The box is 16:9 (288 x 162) and the TV is
 * drawn straight on, centered, about 70% of the box width. The screen is
 * exactly 16:9 too, so the HTML overlay lines up with the SVG bezel at any
 * width.
 */
const W = 288;
const H = 162;
const BEZEL = { x: 44, y: 24, w: 200, h: 116, r: 8 };
const INSET = 4;
const SCREEN = { x: BEZEL.x + INSET, y: BEZEL.y + INSET, w: BEZEL.w - INSET * 2, h: BEZEL.h - INSET * 2 };
const STAND_TOP = BEZEL.y + BEZEL.h;

/* Dot grid, the same spacing and dot size as AudienceTargeting. */
const GAP = 20;
const DOT_R = 3.4;

/** Share of the visible dots that end up lit, and that flash on and off along the way. */
const LIT_SHARE = 0.2;
const BLINK_SHARE = 0.15;

/** Small deterministic hash in [0, 1), so server and client always agree. Same as AudienceTargeting. */
function hash(i: number): number {
  let x = Math.imul(i + 1, 0x9e3779b1) ^ 0x85ebca6b;
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
}

type Dot = { x: number; y: number; role: "lit" | "blink" | "dim"; delay: number };

/**
 * The dots around the TV. Dots behind the set, the stand and the label row
 * are left out. A seeded shuffle picks which ones light up; each one's start
 * time follows its distance from the middle of the TV, so they come on in a
 * soft ripple spreading outward, with a little jitter so a few go at a time.
 * The seed (the tile index) gives each tile its own pattern.
 */
function buildDots(seed: number): Dot[] {
  const cols = Math.floor(W / GAP);
  const rows = Math.floor(H / GAP);
  const ox = (W - cols * GAP) / 2 + GAP / 2;
  const oy = (H - rows * GAP) / 2 + GAP / 2;
  const pad = 7;
  const cx = W / 2;
  const cy = BEZEL.y + BEZEL.h / 2;

  const visible: { x: number; y: number; d: number }[] = [];
  for (let r = 1; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = ox + c * GAP;
      const y = oy + r * GAP;
      const behindTv =
        x > BEZEL.x - pad && x < BEZEL.x + BEZEL.w + pad && y > BEZEL.y - pad && y < BEZEL.y + BEZEL.h + pad;
      const behindStand = y > STAND_TOP && Math.abs(x - cx) < 40;
      if (behindTv || behindStand) continue;
      // Elliptical distance from the TV's center, so the ripple spreads in rings around the set.
      visible.push({ x, y, d: Math.hypot((x - cx) / (W / 2), (y - cy) / (H / 2)) });
    }
  }

  const ranked = visible.map((_, i) => ({ i, h: hash(i * 31 + seed * 7919) })).sort((a, b) => a.h - b.h);
  const lit = Math.round(visible.length * LIT_SHARE);
  const blink = Math.round(visible.length * BLINK_SHARE);
  const roles = new Map(ranked.map(({ i }, rank) => [i, rank < lit ? "lit" : rank < lit + blink ? "blink" : "dim"] as const));

  const near = Math.min(...visible.map((v) => v.d));
  return visible.map((v, i) => ({
    x: v.x,
    y: v.y,
    role: roles.get(i) ?? "dim",
    delay: Math.round((0.4 + (v.d - near) * 6 + hash(i * 13 + seed * 104729) * 0.8) * 100) / 100,
  }));
}

/** Patterns by tile index, built once per module. */
const patterns = new Map<number, Dot[]>();
function dotsFor(index: number): Dot[] {
  let dots = patterns.get(index);
  if (!dots) patterns.set(index, (dots = buildDots(index)));
  return dots;
}

/** Every dot as one path of circles: one element instead of dozens, six times over on the page. Same for every tile. */
const DIM_DOTS_PATH = dotsFor(0).map(
  (d) => `M${d.x - DOT_R} ${d.y}a${DOT_R} ${DOT_R} 0 1 0 ${DOT_R * 2} 0a${DOT_R} ${DOT_R} 0 1 0 ${-DOT_R * 2} 0`,
).join("");

/** Positions of the screen overlay, as percentages of the box. */
const pct = (n: number, of: number) => `${(n / of) * 100}%`;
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
 * Server rendered. The name, Ad badge and screen are there on first paint
 * and the screen is never dark. Motion is CSS only (app/visuals.css): the
 * progress bar fills, the screen glow breathes and the dots ripple on, once,
 * starting when the tile scrolls into view and pausing when it leaves. Under
 * reduced motion it shows the finished state.
 *
 * Decorative: the tile's heading already names the industry.
 */
export function IndustryTv({ businessName, index = 0, className }: IndustryTvProps) {
  const dots = dotsFor(index);
  return (
    <InView
      aria-hidden
      className={cn("relative aspect-video w-full select-none", className)}
      style={{ "--itv-stagger": `${index * 150}ms` } as CSSProperties}
    >
      <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 block size-full" fill="none">
        {/* Households */}
        <path d={DIM_DOTS_PATH} fill="#c9dcff" fillOpacity="0.16" />
        {dots.map((d, i) =>
          d.role === "dim" ? null : (
            <g
              key={`on${i}`}
              className={cn("itv-once", d.role === "lit" ? "itv-dot-on" : "itv-dot-blink")}
              style={{ "--d": `${d.delay}s` } as CSSProperties}
            >
              <circle cx={d.x} cy={d.y} r={DOT_R * 2.6} fill="#4f8eff" fillOpacity="0.3" />
              <circle cx={d.x} cy={d.y} r={DOT_R} fill="#7eb3ff" />
            </g>
          ),
        )}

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
          <div className="itv-once itv-progress h-full rounded-full bg-gold" />
        </div>
      </div>

      {/* Labels, in the same style as the Who and Where widgets */}
      <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-3">
        <p className="text-xs leading-4 font-semibold tracking-[0.16em] whitespace-nowrap uppercase">
          <span className="text-accent-soft">What</span>
          <span className="text-text-muted"> · Your spot</span>
        </p>
        <span className="shrink-0 text-[10px] leading-4 font-semibold tracking-wider text-text-muted uppercase">
          Illustration
        </span>
      </div>
    </InView>
  );
}
