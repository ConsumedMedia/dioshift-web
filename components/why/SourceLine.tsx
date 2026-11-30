import { cn } from "@/lib/cn";
import { sourceCitation, type Stat } from "@/lib/stats";

/** "Source: Nielsen, The Gauge, Aug 2026", linking to the report in a new tab. */
export function SourceLine({ stat, className }: { stat: Stat; className?: string }) {
  return (
    <p className={cn("text-xs leading-relaxed text-text-muted", className)}>
      Source:{" "}
      <a
        href={stat.sourceUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="underline decoration-white/20 underline-offset-2 transition-colors hover:text-text-dim hover:decoration-white/40"
      >
        {sourceCitation(stat)}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </p>
  );
}
