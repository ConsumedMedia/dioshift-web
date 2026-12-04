/*
 * What a team or member form shows after its Server Action runs. Shared by
 * the admin and portal forms. No server imports.
 */

export type FormState = { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

export const IDLE: FormState = { status: "idle" };

/** The named fields of a form as plain strings (missing fields are left out). */
export function formFields(formData: FormData, names: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of names) {
    const value = formData.get(name);
    if (typeof value === "string") out[name] = value;
  }
  return out;
}

export function toFormState(result: { ok: boolean; message: string }): FormState {
  return result.ok ? { status: "ok", message: result.message } : { status: "error", message: result.message };
}
