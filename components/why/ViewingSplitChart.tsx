import type { CSSProperties } from "react";
import { InView } from "@/components/visuals/InView";
import { cn } from "@/lib/cn";
import { viewingSplitMay2026 } from "@/lib/stats";
import { SourceLine } from "./SourceLine";

const { parts } = viewingSplitMay2026;

/**
 * Horizontal bars for the May 2026 TV viewing split, on a 0 to 100% scale so
 * each bar reads as a share of all viewing. Bars grow in once on scroll (the
 * `lit:` variant), and sit at full length under reduced motion. Plain HTML
 * and CSS. Screen readers get the table instead of the bars.
 */
export function ViewingSplitChart({ className }: { className?: string }) {
  return (
    <figure className={cn("rounded-2xl border border-border bg-linear-to-b from-white/[0.035] to-white/[0.01] p-6 sm:p-7", className)}>
      <figcaption className="font-display text-base font-semibold text-text">
        Share of US TV viewing, May 2026
      </figcaption>

      {/* sr-only on a wrapper: a table ignores the 1px width and would widen the page. */}
      <div className="sr-only">
      <table>
        <caption>Share of US TV viewing time by type, May 2026</caption>
        <thead>
          <tr>
            <th scope="col">Type</th>
            <th scope="col">Share of viewing</th>
          </tr>
        </thead>
        <tbody>
          {parts.map((p) => (
            <tr key={p.label}>
              <th scope="row">{p.label}</th>
              <td>{p.display}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>

      <InView mode="once" threshold={0.4} aria-hidden className="mt-6 space-y-5">
        {parts.map((p, i) => {
          const highlight = i === 0;
          return (
            <div key={p.label}>
              <div className="flex items-baseline justify-between gap-4 text-sm">
                <span className={highlight ? "font-semibold text-text" : "text-text-dim"}>
                  {p.label}
                </span>
                <span
                  className={cn(
                    "font-display tabular-nums",
                    highlight ? "text-lg font-bold text-text" : "font-semibold text-text-dim",
                  )}
                >
                  {p.display}
                </span>
              </div>
              <div className="mt-2 h-3 overflow-hidden rounded-[4px] bg-white/[0.05]">
                <div
                  className={cn(
                    "h-full origin-left scale-x-0 rounded-[4px] transition-transform duration-[1100ms] ease-out lit:scale-x-100",
                    highlight
                      ? "bg-linear-to-r from-accent to-accent-soft shadow-[0_0_16px_rgba(79,142,255,0.45)]"
                      : "bg-white/25",
                  )}
                  style={{ width: `${p.value}%`, transitionDelay: `${i * 140}ms` } as CSSProperties}
                />
              </div>
            </div>
          );
        })}
        <p className="text-xs text-text-muted">Full bar width is all TV viewing time.</p>
      </InView>

      <SourceLine stat={viewingSplitMay2026} className="mt-6" />
    </figure>
  );
}
