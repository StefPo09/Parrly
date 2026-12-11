"use client";

import { useState } from "react";
import { OfflineQueuedError } from "@/lib/offlineQueue";
import {
  parrlyApi,
  type ParrlyChecklistCategory,
  type ParrlyGroup,
} from "@/lib/parrly";

const categories: { id: ParrlyChecklistCategory; label: string }[] = [
  { id: "documents", label: "Documents & bookings" },
  { id: "gear", label: "Gear" },
  { id: "before_leaving", label: "Before leaving" },
  { id: "other", label: "Other" },
];

export function ChecklistBoard({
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
  const [category, setCategory] = useState<ParrlyChecklistCategory>("documents");
  const [assigneeId, setAssigneeId] = useState("");
  const [workingItem, setWorkingItem] = useState<string | null>(null);
  const [items, setItems] = useState(group.checklist_items);

  async function addItem(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const clientId = crypto.randomUUID();
    const localItem = {
      id: clientId,
      title: title.trim(),
      category,
      assignee_id: assigneeId || null,
      assignee_name: group.members.find((member) => member.id === assigneeId)?.display_name ?? null,
      completed: false,
      version: 1,
      created_at: new Date().toISOString(),
    };
    try {
      await parrlyApi.createChecklistItem(group.id, {
        title: title.trim(),
        category,
        assignee_id: assigneeId || null,
        client_id: clientId,
      });
      setTitle("");
      await onChanged();
    } catch (cause) {
      if (cause instanceof OfflineQueuedError) {
        setItems((current) => [...current, localItem]);
        setTitle("");
        return;
      }
      onError(cause instanceof Error ? cause.message : "Unable to add this checklist item.");
    }
  }

  async function updateItem(
    itemId: string,
    patch: { completed?: boolean; assignee_id?: string | null },
  ) {
    const item = items.find((candidate) => candidate.id === itemId);
    if (!item) return;
    const previousItems = items;
    const updatedItem = {
      ...item,
      ...patch,
      assignee_name: patch.assignee_id === undefined
        ? item.assignee_name
        : group.members.find((member) => member.id === patch.assignee_id)?.display_name ?? null,
    };
    setItems((current) => current.map((candidate) => candidate.id === itemId ? updatedItem : candidate));
    setWorkingItem(itemId);
    try {
      await parrlyApi.updateChecklistItem(group.id, itemId, {
        ...patch,
        expected_version: item.version,
      });
      await onChanged();
    } catch (cause) {
      if (cause instanceof OfflineQueuedError) return;
      setItems(previousItems);
      onError(cause instanceof Error ? cause.message : "Unable to update this checklist item.");
    } finally {
      setWorkingItem(null);
    }
  }

  async function deleteItem(itemId: string) {
    const item = items.find((candidate) => candidate.id === itemId);
    if (!item) return;
    const previousItems = items;
    setItems((current) => current.filter((candidate) => candidate.id !== itemId));
    setWorkingItem(itemId);
    try {
      await parrlyApi.deleteChecklistItem(group.id, itemId, item.version);
      await onChanged();
    } catch (cause) {
      if (cause instanceof OfflineQueuedError) return;
      setItems(previousItems);
      onError(cause instanceof Error ? cause.message : "Unable to delete this checklist item.");
    } finally {
      setWorkingItem(null);
    }
  }

  const completeCount = items.filter((item) => item.completed).length;

  return (
    <div className="space-y-5">
      <section className="surface-panel rounded-[24px] p-5 sm:p-7">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="accent-ink text-xs font-bold uppercase tracking-[0.14em]">Packing & prep</p>
            <h2 className="mt-1 text-2xl font-black">Shared checklist</h2>
          </div>
          <p className="surface-muted rounded-full px-3 py-1.5 text-sm font-bold">
            {completeCount} / {items.length} done
          </p>
        </div>
        {items.length === 0 ? (
          <p className="surface-muted mt-5 rounded-2xl p-4 text-sm text-[#777a70]">
            Nothing on the list yet. Add the first thing to remember.
          </p>
        ) : (
          <div className="mt-5 grid gap-4 md:grid-cols-2">
            {categories.map((section) => {
              const sectionItems = items.filter((item) => item.category === section.id);
              if (!sectionItems.length) return null;
              const completed = sectionItems.filter((item) => item.completed).length;
              return (
                <section key={section.id} className="surface-muted rounded-2xl p-4">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="text-sm font-extrabold">{section.label}</h3>
                    <span className="text-xs font-semibold text-[#777a70]">{completed}/{sectionItems.length}</span>
                  </div>
                  <ul className="mt-2 divide-y divide-[#e7e8e2]">
                    {sectionItems.map((item) => (
                      <li key={item.id} className="flex items-start gap-3 py-3">
                        <input
                          aria-label={`Mark ${item.title} ${item.completed ? "not done" : "done"}`}
                          type="checkbox"
                          checked={item.completed}
                          disabled={readOnly || workingItem === item.id}
                          onChange={(event) => void updateItem(item.id, { completed: event.target.checked })}
                          className="mt-1 h-4 w-4 accent-[var(--accent)]"
                        />
                        <div className="min-w-0 flex-1">
                          <p className={`text-sm font-semibold ${item.completed ? "text-[#85887d] line-through" : ""}`}>
                            {item.title}
                          </p>
                          {!readOnly ? (
                            <select
                              aria-label={`Who brings ${item.title}`}
                              value={item.assignee_id ?? ""}
                              disabled={workingItem === item.id}
                              onChange={(event) => void updateItem(item.id, { assignee_id: event.target.value || null })}
                              className="mt-1 max-w-full rounded-lg border border-[#dfe1da] bg-transparent px-2 py-1 text-xs"
                            >
                              <option value="">No one assigned</option>
                              {group.members.map((member) => (
                                <option key={member.id} value={member.id}>{member.display_name}</option>
                              ))}
                            </select>
                          ) : item.assignee_name ? (
                            <p className="mt-1 text-xs text-[#777a70]">Bringing: {item.assignee_name}</p>
                          ) : null}
                        </div>
                        {!readOnly && (
                          <button
                            type="button"
                            disabled={workingItem === item.id}
                            onClick={() => void deleteItem(item.id)}
                            className="px-1 text-xs font-bold text-[#777a70] hover:text-[#9b422e] disabled:opacity-50"
                            aria-label={`Delete ${item.title}`}
                          >
                            Remove
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </section>
      {!readOnly && (
        <form onSubmit={(event) => void addItem(event)} className="surface-panel flex flex-wrap items-end gap-3 rounded-[22px] p-5">
          <div className="min-w-[220px] flex-1">
            <label htmlFor="checklist-title" className="text-sm font-bold">Add an item</label>
            <input
              id="checklist-title"
              required
              maxLength={120}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="e.g. Download boarding passes"
              className="mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 outline-none focus:border-[var(--accent)]"
            />
          </div>
          <label className="text-sm font-bold">
            Category
            <select value={category} onChange={(event) => setCategory(event.target.value as ParrlyChecklistCategory)} className="mt-2 block rounded-xl border border-[#dfe1da] px-3 py-3">
              {categories.map((section) => <option key={section.id} value={section.id}>{section.label}</option>)}
            </select>
          </label>
          <label className="text-sm font-bold">
            Who brings it
            <select value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)} className="mt-2 block rounded-xl border border-[#dfe1da] px-3 py-3">
              <option value="">Unassigned</option>
              {group.members.map((member) => <option key={member.id} value={member.id}>{member.display_name}</option>)}
            </select>
          </label>
          <button className="accent-action rounded-full px-5 py-3.5 text-sm font-bold">Add to list</button>
        </form>
      )}
    </div>
  );
}
