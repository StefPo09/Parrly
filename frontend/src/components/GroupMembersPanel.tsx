"use client";

import { useState, type FormEvent } from "react";
import { downloadTransactionsCsv } from "@/lib/csvExport";
import { parrlyApi, type ParrlyGroup } from "@/lib/parrly";

function hasTransactionHistory(group: ParrlyGroup, memberId: string): boolean {
  return group.transactions.some((transaction) =>
    transaction.payer_allocations.some((allocation) => allocation.member_id === memberId)
    || transaction.share_allocations.some((allocation) => allocation.member_id === memberId),
  );
}

export function GroupMembersPanel({
  group,
  readOnly,
  working,
  onChanged,
  onError,
}: {
  group: ParrlyGroup;
  readOnly: boolean;
  working: boolean;
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [name, setName] = useState("");

  async function addMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await parrlyApi.addMember(group.id, name);
      setName("");
      await onChanged();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Unable to add this member.");
    }
  }

  async function removeMember(memberId: string, displayName: string) {
    if (!window.confirm(`Remove ${displayName}? Members with expense or payment history must stay to preserve the ledger.`)) return;
    try {
      await parrlyApi.deleteMember(group.id, memberId);
      await onChanged();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Unable to remove this member.");
    }
  }

  return (
    <section className="surface-panel rounded-[24px] p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="accent-ink text-xs font-bold uppercase tracking-[0.14em]">People & access</p>
          <h2 className="mt-1 text-2xl font-black">Group members</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-[#777a70]">
            Invite links allow read-only previews and joining. Joining grants group-wide editing access to that browser; individual read/edit roles are not available.
          </p>
        </div>
        <button
          type="button"
          disabled={!group.transactions.length}
          onClick={() => downloadTransactionsCsv(group)}
          className="surface-panel rounded-full px-4 py-2.5 text-sm font-bold disabled:opacity-50"
        >
          Export CSV
        </button>
      </div>
      {group.members.length === 0 ? (
        <p className="surface-muted mt-5 rounded-xl p-4 text-sm text-[#777a70]">No members yet. Add people or share the group invite link.</p>
      ) : (
        <ul className="mt-4 divide-y divide-[#eff0eb]">
          {group.members.map((member) => {
            const hasHistory = hasTransactionHistory(group, member.id);
            return (
              <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <p className="text-sm font-bold">{member.display_name}</p>
                  <span className="surface-muted mt-1 inline-block rounded-full px-3 py-1 text-xs font-semibold text-[#686b61]">
                    {member.claimed ? "Claimed account" : member.joined_via === "link" ? "Joined by link" : member.joined_via === "invite" ? "Invited" : "Added manually"}
                  </span>
                </div>
                {!readOnly && (
                  <button
                    type="button"
                    disabled={working || hasHistory}
                    title={hasHistory ? "Keep members with ledger history to preserve balances" : "Remove member"}
                    onClick={() => void removeMember(member.id, member.display_name)}
                    className="rounded-full px-3 py-2 text-xs font-bold text-[#9b422e] hover:bg-[#fff0ec] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {hasHistory ? "Ledger history" : "Remove"}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!readOnly && (
        <form onSubmit={(event) => void addMember(event)} className="mt-4 flex flex-wrap items-end gap-3 border-t border-[#eff0eb] pt-4">
          <div className="min-w-[220px] flex-1">
            <label htmlFor="member-name" className="text-sm font-bold">Add a member</label>
            <input id="member-name" required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} placeholder="Their name" className="mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 outline-none focus:border-[var(--accent)]" />
          </div>
          <button disabled={working} className="accent-action rounded-full px-5 py-3.5 text-sm font-bold disabled:opacity-60">{working ? "Saving…" : "Add member"}</button>
        </form>
      )}
    </section>
  );
}
