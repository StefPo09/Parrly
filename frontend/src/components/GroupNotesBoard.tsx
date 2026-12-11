"use client";

import { useState, type FormEvent } from "react";
import { OfflineQueuedError } from "@/lib/offlineQueue";
import { parrlyApi, type ParrlyGroup, type ParrlyGroupNote } from "@/lib/parrly";

export function GroupNotesBoard({
  group,
  readOnly,
  onChanged,
  onError,
}: {
  group: ParrlyGroup;
  readOnly: boolean;
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [editing, setEditing] = useState<ParrlyGroupNote | null>(null);
  const [working, setWorking] = useState(false);
  const [notes, setNotes] = useState(group.notes);

  function resetForm() {
    setTitle("");
    setBody("");
    setEditing(null);
  }

  async function saveNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    const savedTitle = title.trim();
    const savedBody = body.trim();
    const clientId = editing ? undefined : crypto.randomUUID();
    try {
      if (editing) {
        await parrlyApi.updateGroupNote(group.id, editing.id, {
          title: savedTitle,
          body: savedBody,
          expected_version: editing.version,
        });
      } else {
        await parrlyApi.createGroupNote(group.id, {
          title: savedTitle,
          body: savedBody,
          client_id: clientId,
        });
      }
      resetForm();
      await onChanged();
    } catch (cause) {
      if (cause instanceof OfflineQueuedError) {
        if (editing) {
          setNotes((current) => current.map((note) => note.id === editing.id
            ? { ...note, title: savedTitle, body: savedBody }
            : note));
        } else {
          setNotes((current) => [...current, {
            id: clientId ?? crypto.randomUUID(),
            title: savedTitle,
            body: savedBody,
            pinned: true,
            version: 1,
            created_at: new Date().toISOString(),
          }]);
        }
        resetForm();
        return;
      }
      onError(cause instanceof Error ? cause.message : "Unable to save this note.");
    } finally {
      setWorking(false);
    }
  }

  async function updateNote(note: ParrlyGroupNote, pinned: boolean) {
    const previousNotes = notes;
    setNotes((current) => current.map((candidate) => candidate.id === note.id
      ? { ...candidate, pinned }
      : candidate));
    setWorking(true);
    try {
      await parrlyApi.updateGroupNote(group.id, note.id, {
        pinned,
        expected_version: note.version,
      });
      await onChanged();
    } catch (cause) {
      if (cause instanceof OfflineQueuedError) return;
      setNotes(previousNotes);
      onError(cause instanceof Error ? cause.message : "Unable to update this note.");
    } finally {
      setWorking(false);
    }
  }

  async function deleteNote(note: ParrlyGroupNote) {
    if (!window.confirm(`Delete “${note.title}”?`)) return;
    const previousNotes = notes;
    setNotes((current) => current.filter((candidate) => candidate.id !== note.id));
    setWorking(true);
    try {
      await parrlyApi.deleteGroupNote(group.id, note.id, note.version);
      if (editing?.id === note.id) resetForm();
      await onChanged();
    } catch (cause) {
      if (cause instanceof OfflineQueuedError) return;
      setNotes(previousNotes);
      onError(cause instanceof Error ? cause.message : "Unable to delete this note.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <section className="surface-panel rounded-[24px] p-5 sm:p-7">
      <div>
        <p className="accent-ink text-xs font-bold uppercase tracking-[0.14em]">Reference board</p>
        <h2 className="mt-1 text-2xl font-black">Key info & notes</h2>
        <p className="mt-1 text-sm text-[#777a70]">Keep addresses, check-in details, timings, and house notes easy to find.</p>
      </div>
      {notes.length === 0 ? (
        <p className="surface-muted mt-5 rounded-2xl p-4 text-sm text-[#777a70]">
          No notes yet. Add practical details the group will need on the go.
        </p>
      ) : (
        <div className="mt-5 grid gap-3 md:grid-cols-2">
          {notes.map((note) => (
            <article key={note.id} className="surface-muted rounded-2xl p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="break-words text-base font-extrabold">{note.title}</h3>
                    {note.pinned && <span className="accent-ink text-[10px] font-black uppercase tracking-wider">Pinned</span>}
                  </div>
                  <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[#55584f]">{note.body}</p>
                </div>
                {!readOnly && (
                  <div className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      disabled={working}
                      onClick={() => void updateNote(note, !note.pinned)}
                      className="text-xs font-bold text-[#686b61]"
                    >
                      {note.pinned ? "Unpin" : "Pin"}
                    </button>
                    <button
                      type="button"
                      disabled={working}
                      onClick={() => {
                        setEditing(note);
                        setTitle(note.title);
                        setBody(note.body);
                      }}
                      className="text-xs font-bold text-[#686b61]"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={working}
                      onClick={() => void deleteNote(note)}
                      className="text-xs font-bold text-[#9b422e]"
                    >
                      Delete
                    </button>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {!readOnly && (
        <form onSubmit={(event) => void saveNote(event)} className="mt-5 grid gap-3 rounded-2xl border border-[#e4e4e2] p-4">
          <h3 className="text-sm font-extrabold">{editing ? "Edit note" : "Add a note"}</h3>
          <input
            required
            maxLength={120}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g. Apartment check-in"
            aria-label="Note title"
            className="w-full rounded-xl border border-[#dfe1da] px-4 py-3 outline-none focus:border-[var(--accent)]"
          />
          <textarea
            required
            maxLength={2000}
            rows={3}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            placeholder="Address, arrival time, access details…"
            aria-label="Note details"
            className="w-full resize-y rounded-xl border border-[#dfe1da] px-4 py-3 outline-none focus:border-[var(--accent)]"
          />
          <div className="flex gap-2">
            <button disabled={working} className="accent-action rounded-full px-5 py-2.5 text-sm font-bold disabled:opacity-60">
              {working ? "Saving…" : editing ? "Save changes" : "Add pinned note"}
            </button>
            {editing && <button type="button" onClick={resetForm} className="surface-muted rounded-full px-4 py-2.5 text-sm font-bold">Cancel</button>}
          </div>
        </form>
      )}
    </section>
  );
}
