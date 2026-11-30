import type { ClientActionState } from "@/app/admin/_actions/clients";
import { cn } from "@/lib/cn";

/** The result of an admin action: green when saved, red with the reason when not. */
export function ActionMessage({ state, className }: { state: ClientActionState; className?: string }) {
  if (state.status === "idle") return null;
  return (
    <p
      role={state.status === "error" ? "alert" : "status"}
      className={cn("text-sm", state.status === "error" ? "text-danger" : "text-success", className)}
    >
      {state.message}
    </p>
  );
}
