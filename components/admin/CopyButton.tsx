"use client";

import { useEffect, useRef, useState } from "react";
import { adminIcons } from "@/components/admin/icons";
import { adminButton } from "@/components/admin/ui";
import { cn } from "@/lib/cn";

/**
 * Copies text to the clipboard. Falls back to a hidden textarea where the
 * Clipboard API isn't available (plain http on a local network, older Safari).
 */
export async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to the fallback.
  }
  try {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    // Inside an open modal <dialog>, only the dialog can take focus and selection.
    (document.querySelector("dialog[open]") ?? document.body).appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * A copy button with a brief "Copied" confirmation, announced to screen readers.
 * "icon": a small square button (label is for screen readers only).
 * "button": a regular button with the label visible, e.g. "Copy all".
 */
export function CopyButton({
  value,
  label,
  variant = "icon",
  className,
}: {
  value: string;
  /** What's being copied, e.g. "phone". Read as "Copy phone". With variant "button", shown as is. */
  label: string;
  variant?: "icon" | "button";
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const onClick = async () => {
    const ok = await copyText(value);
    setState(ok ? "copied" : "failed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 1600);
  };

  const message = state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy" : "";

  if (variant === "button") {
    return (
      <button type="button" onClick={onClick} className={adminButton("secondary", className)}>
        <span className="[&_svg]:size-4">{state === "copied" ? adminIcons.check : adminIcons.copy}</span>
        <span aria-live="polite">{message || label}</span>
      </button>
    );
  }

  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      <button
        type="button"
        onClick={onClick}
        aria-label={`Copy ${label}`}
        title={`Copy ${label}`}
        className={cn(
          "inline-flex size-8 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-white/[0.06] hover:text-text [&_svg]:size-4",
          state === "copied" && "text-success hover:text-success",
          state === "failed" && "text-danger hover:text-danger",
        )}
      >
        {state === "copied" ? adminIcons.check : adminIcons.copy}
      </button>
      <span
        aria-live="polite"
        className={cn(
          "pointer-events-none absolute bottom-full right-0 z-20 mb-1 whitespace-nowrap rounded-md border border-border-bright bg-surface-2 px-2 py-0.5 text-xs text-text shadow-lg",
          !message && "sr-only",
        )}
      >
        {message}
      </span>
    </span>
  );
}
