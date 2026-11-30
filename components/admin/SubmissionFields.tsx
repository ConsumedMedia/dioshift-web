import type { ReactNode } from "react";
import { CopyButton } from "@/components/admin/CopyButton";
import { adminIcons } from "@/components/admin/icons";
import { Empty, Field, FieldList } from "@/components/admin/ui";
import type { SubmittedField } from "@/lib/admin/submission";

/*
 * The client's submitted answers as label and value rows, each with a copy
 * button. Used by the client detail page (a Server Component) and the quick
 * view panel (a Client Component), so both look and work the same.
 */

/** Opens in a new tab with rel="noopener noreferrer". Only pass http or https URLs. */
export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex max-w-full items-start gap-1 text-accent-soft hover:text-accent"
    >
      <span className="min-w-0 break-all">{children}</span>
      <span aria-hidden className="mt-0.5 shrink-0 [&_svg]:size-3.5">
        {adminIcons.external}
      </span>
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

function FieldValue({ field }: { field: SubmittedField }) {
  if (!field.value) return <Empty>{field.emptyLabel ?? "Not given"}</Empty>;
  const { link } = field;
  if (link?.kind === "web") return <ExternalLink href={link.href}>{field.value}</ExternalLink>;
  if (link) {
    return (
      <a href={link.href} className={link.kind === "mailto" ? "break-all text-accent-soft hover:text-accent" : "text-accent-soft hover:text-accent"}>
        {field.value}
      </a>
    );
  }
  if (field.notAWebLink) {
    return (
      <span>
        {field.value} <span className="text-text-muted">(not a web link)</span>
      </span>
    );
  }
  return <span className={field.multiline ? "whitespace-pre-wrap" : undefined}>{field.value}</span>;
}

export function SubmissionFieldList({ fields, className }: { fields: SubmittedField[]; className?: string }) {
  return (
    <FieldList className={className}>
      {fields.map((field) => (
        <Field key={field.label} label={field.label}>
          <span className="-my-1.5 flex min-h-8 items-start justify-between gap-2">
            <span className="min-w-0 flex-1 py-1.5">
              <FieldValue field={field} />
            </span>
            {field.value && <CopyButton value={field.value} label={field.label.toLowerCase()} />}
          </span>
        </Field>
      ))}
    </FieldList>
  );
}
