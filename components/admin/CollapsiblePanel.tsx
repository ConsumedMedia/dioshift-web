"use client";

import { useId, useState, type ReactNode } from "react";
import { adminIcons } from "@/components/admin/icons";
import { cn } from "@/lib/cn";

/**
 * A panel that collapses on phones and tablets and is always open on desktop
 * (1024px and up), where there's room for everything.
 */
export function CollapsiblePanel({
  title,
  summary,
  defaultOpen = false,
  className,
  children,
}: {
  title: string;
  /** Shown next to the title while collapsed, e.g. "12 entries". */
  summary?: string;
  defaultOpen?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();

  return (
    <section className={cn("rounded-xl border border-border bg-surface/70", className)}>
      <h2 className="text-sm font-semibold text-text">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((v) => !v)}
          className={cn(
            "flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left lg:hidden",
            open && "border-b border-border",
          )}
        >
          <span>{title}</span>
          <span className="flex items-center gap-2 text-xs font-normal text-text-muted">
            {!open && summary}
            <span className={cn("transition-transform [&_svg]:size-4", open && "rotate-180")}>{adminIcons.expand}</span>
          </span>
        </button>
        <span className="hidden border-b border-border px-4 py-3 lg:block">{title}</span>
      </h2>
      <div id={bodyId} className={open ? undefined : "hidden lg:block"}>
        {children}
      </div>
    </section>
  );
}
