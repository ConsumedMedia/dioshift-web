"use client";

import { useOptimistic, useRef, useState, useTransition } from "react";
import { addNote, type ClientActionState } from "@/app/admin/_actions/clients";
import { ActionMessage } from "@/components/admin/ActionMessage";
import { adminButton } from "@/components/admin/ui";
import { NOTE_MAX_LENGTH } from "@/lib/admin/status";

export interface NoteView {
  id: string;
  body: string;
  author: string;
  /** Already formatted in New York time on the server. */
  when: string;
  pending?: boolean;
}

/**
 * Add a note and the notes list, newest first. A new note shows right away
 * as "Saving..." and is replaced by the saved one when the page refreshes.
 * If saving fails, the text stays in the box.
 */
export function NotesPanel({ id, notes, me }: { id: string; notes: NoteView[]; me: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [state, setState] = useState<ClientActionState>({ status: "idle" });
  const [pending, startTransition] = useTransition();
  const [shown, addOptimistic] = useOptimistic(notes, (current: NoteView[], note: NoteView) => [note, ...current]);

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const body = String(formData.get("body") ?? "").trim();
    if (!body) {
      setState({ status: "error", message: "Write a note first." });
      return;
    }
    startTransition(async () => {
      addOptimistic({ id: "pending", body, author: me, when: "Saving...", pending: true });
      const result = await addNote({ status: "idle" }, formData);
      setState(result);
      if (result.status === "ok") formRef.current?.reset();
    });
  };

  return (
    <>
      <form ref={formRef} onSubmit={onSubmit} className="space-y-2 border-b border-border px-4 py-4">
        <input type="hidden" name="id" value={id} />
        <label htmlFor="note-body" className="sr-only">
          New note
        </label>
        <textarea
          id="note-body"
          name="body"
          rows={3}
          maxLength={NOTE_MAX_LENGTH}
          placeholder="Add a note for the team"
          className="block w-full resize-y rounded-lg border border-border-bright bg-bg/60 px-3 py-2 text-sm text-text placeholder:text-text-muted focus:border-accent focus:outline-none"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ActionMessage state={state} />
          <button type="submit" disabled={pending} className={adminButton("secondary", "ml-auto")}>
            {pending ? "Saving..." : "Add note"}
          </button>
        </div>
      </form>
      {shown.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-text-muted">No notes yet.</p>
      ) : (
        <ul className="divide-y divide-border">
          {shown.map((note) => (
            <li key={note.id} className={note.pending ? "px-4 py-3 opacity-60" : "px-4 py-3"}>
              <p className="whitespace-pre-wrap break-words text-sm text-text [overflow-wrap:anywhere]">{note.body}</p>
              <p className="mt-1 break-words text-xs text-text-muted">
                {note.author} · {note.when}
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
