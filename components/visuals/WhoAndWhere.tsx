import { cn } from "@/lib/cn";
import { AudienceTargeting } from "./AudienceTargeting";
import { TargetingMap } from "./TargetingMap";

type WhoAndWhereProps = {
  /** Example chip sets the audience visual rotates through. Defaults to lib/targeting.ts examples. */
  chipSets?: readonly (readonly string[])[];
  /** A single chip set for the audience visual, repeated every loop. */
  chips?: readonly string[];
  caption?: string;
  /** Map size; the audience visual follows (sm map, sm dots; md map, md dots). */
  size?: "sm" | "md";
  /** Show the audience ("who") first. On by default: lead with who. */
  whoFirst?: boolean;
  className?: string;
};

function Label({ kicker, text }: { kicker: string; text: string }) {
  return (
    <p className="mb-4 text-center text-xs font-semibold tracking-[0.16em] uppercase">
      <span className="text-accent-soft">{kicker}</span>
      <span className="text-text-muted"> · {text}</span>
    </p>
  );
}

/**
 * The two targeting visuals side by side: the map shows where your ad runs,
 * the dots show who sees it. Stacks on phones.
 */
export function WhoAndWhere({ chipSets, chips, caption, size = "sm", whoFirst = true, className }: WhoAndWhereProps) {
  const who = (
    <div key="who" className="min-w-0">
      <Label kicker="Who" text="Your audience" />
      <AudienceTargeting chipSets={chipSets} chips={chips} caption={caption} size={size} />
    </div>
  );
  const where = (
    <div key="where" className="min-w-0">
      <Label kicker="Where" text="Your area" />
      <TargetingMap size={size} />
    </div>
  );
  return (
    <div className={cn("grid items-start gap-10 sm:grid-cols-2 sm:gap-8", className)}>
      {whoFirst ? [who, where] : [where, who]}
    </div>
  );
}
