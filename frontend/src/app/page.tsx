"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { ExpenseForm } from "@/components/ExpenseForm";
import { ActivityFeed } from "@/components/ActivityFeed";
import { GroupInsights } from "@/components/GroupInsights";
import { SettlementForm } from "@/components/SettlementForm";
import { ChecklistBoard } from "@/components/ChecklistBoard";
import { GroupNotesBoard } from "@/components/GroupNotesBoard";
import { downloadTransactionsCsv } from "@/lib/csvExport";
import {
  OfflineQueuedError,
  getOfflineSyncState,
  subscribeOfflineSync,
  syncOfflineMutations,
  type OfflineSyncState,
} from "@/lib/offlineQueue";
import {
  formatMoney,
  GROUP_ACCENTS,
  parrlyApi,
  type ParrlyAccent,
  type ParrlyGroup,
  type ParrlyMember,
  type ParrlySettlement,
  type ParrlyTransaction,
} from "@/lib/parrly";

export default function Home() {
  const [groupTab, setGroupTab] = useState<"expenses" | "balances" | "logistics">("expenses");
  const [group, setGroup] = useState<ParrlyGroup | null>(null);
  const [groupName, setGroupName] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [accentColor, setAccentColor] = useState<ParrlyAccent>("forest");
  const [memberName, setMemberName] = useState("");
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [expenseFormOpen, setExpenseFormOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<ParrlyTransaction | undefined>();
  const [settlementFormOpen, setSettlementFormOpen] = useState(false);
  const [settlementPrefill, setSettlementPrefill] = useState<ParrlySettlement | undefined>();
  const [linkCopied, setLinkCopied] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [offlineState, setOfflineState] = useState<OfflineSyncState>({
    pending: 0,
    syncing: false,
    error: null,
  });
  const previousPending = useRef(0);

  const refreshGroup = useCallback(async (groupId: string) => {
    const updated = await parrlyApi.getGroup(groupId);
    setGroup(updated);
    window.localStorage.setItem("parrly.groupId", updated.id);
    window.localStorage.setItem(`parrly.group.${updated.id}`, JSON.stringify(updated));
  }, []);

  useEffect(() => {
    let active = true;
    const applyOfflineState = (state: OfflineSyncState) => {
      if (!active) return;
      setOfflineState(state);
      if (previousPending.current > 0 && state.pending === 0) {
        const groupId = window.localStorage.getItem("parrly.groupId");
        if (groupId) {
          void refreshGroup(groupId).catch((cause: unknown) => {
            setError(cause instanceof Error ? cause.message : "Unable to refresh after syncing.");
          });
        }
      }
      previousPending.current = state.pending;
    };
    const unsubscribe = subscribeOfflineSync(applyOfflineState);
    const onOnline = () => {
      void syncOfflineMutations();
    };
    window.addEventListener("online", onOnline);
    void getOfflineSyncState().then(applyOfflineState).catch((cause: unknown) => {
      setOfflineState({
        pending: 0,
        syncing: false,
        error: cause instanceof Error ? cause.message : "Offline storage is unavailable.",
      });
    });
    void syncOfflineMutations();

    Promise.resolve()
      .then(() => {
        const groupId = window.localStorage.getItem("parrly.groupId");
        if (!groupId) return null;
        const cached = window.localStorage.getItem(`parrly.group.${groupId}`);
        const credential = window.localStorage.getItem(`parrly.access.${groupId}`);
        const establishAccess = async () => {
          if (!credential && cached && navigator.onLine) {
            const snapshot = JSON.parse(cached) as ParrlyGroup;
            const claimed = await parrlyApi.claimGroupAccess(snapshot.share_token);
            window.localStorage.setItem(`parrly.access.${groupId}`, claimed.access_token);
            snapshot.share_token = claimed.share_token;
            window.localStorage.setItem(`parrly.group.${groupId}`, JSON.stringify(snapshot));
          }
          return parrlyApi.getGroup(groupId);
        };
        return establishAccess().catch((cause: unknown) => {
          if (!cached) throw cause;
          try {
            const snapshot = JSON.parse(cached) as ParrlyGroup;
            setError("Offline or access needs renewal: showing the last saved snapshot. Reconnect and open a current invite to restore access.");
            return snapshot;
          } catch {
            throw new Error("The saved offline group snapshot is unreadable. Reconnect to load the latest data.");
          }
        });
      })
      .then((loadedGroup) => {
        if (loadedGroup) {
          setGroup(loadedGroup);
          window.localStorage.setItem(`parrly.group.${loadedGroup.id}`, JSON.stringify(loadedGroup));
        }
      })
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : "Unable to load this group.");
      })
      .finally(() => setLoading(false));
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener("online", onOnline);
    };
  }, [refreshGroup]);

  const memberNames = useMemo(
    () => new Map(group?.members.map((member) => [member.id, member.display_name]) ?? []),
    [group?.members],
  );
  const balances = useMemo(
    () => new Map(group?.balances.map((balance) => [balance.member_id, balance.balance_minor]) ?? []),
    [group?.balances],
  );

  async function onCreateGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    setError("");
    try {
      const created = await parrlyApi.createGroup(groupName, currency, accentColor);
      if (created.access_token) {
        window.localStorage.setItem(`parrly.access.${created.id}`, created.access_token);
      }
      window.localStorage.setItem("parrly.groupId", created.id);
      await refreshGroup(created.id);
      setGroupTab("expenses");
      setGroupName("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to create the group.");
    } finally {
      setWorking(false);
    }
  }

  async function onAddMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!group) return;
    setWorking(true);
    setError("");
    try {
      await parrlyApi.addMember(group.id, memberName);
      setMemberName("");
      await refreshGroup(group.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to add this member.");
    } finally {
      setWorking(false);
    }
  }

  async function onDeleteTransaction(transaction: ParrlyTransaction) {
    if (!group) return;
    if (!window.confirm(`Delete “${transaction.description}”? This cannot be undone.`)) return;
    const previousGroup = group;
    setGroup((current) => current?.id === group.id
      ? {
        ...current,
        transactions: current.transactions.filter((item) => item.id !== transaction.id),
      }
      : current);
    setWorking(true);
    setError("");
    try {
      await parrlyApi.deleteTransaction(group.id, transaction.id);
      try {
        await refreshGroup(group.id);
      } catch (cause) {
        setError(cause instanceof Error
          ? `Transaction deleted, but the latest group summary could not be loaded: ${cause.message}`
          : "Transaction deleted, but the latest group summary could not be loaded.");
      }
    } catch (cause) {
      if (cause instanceof OfflineQueuedError) return;
      const message = cause instanceof Error ? cause.message : "Unable to delete this transaction.";
      setGroup((current) => current?.id === previousGroup.id ? previousGroup : current);
      setError(message);
    } finally {
      setWorking(false);
    }
  }

  function onSwitchGroup() {
    window.localStorage.removeItem("parrly.groupId");
    setGroup(null);
    setGroupTab("expenses");
    setError("");
  }

  async function onShareGroup() {
    if (!group) return;
    setShareOpen(true);
  }

  async function onCopyInviteLink() {
    if (!group) return;
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}/join/${group.share_token}`,
      );
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 1800);
    } catch {
      setError("Could not copy the invite link. Check clipboard permissions and try again.");
    }
  }

  async function onChangeCurrency(nextCurrency: string) {
    if (!group) return;
    setWorking(true);
    setError("");
    try {
      await parrlyApi.updateGroupSettings(group.id, { base_currency: nextCurrency });
      await refreshGroup(group.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update the base currency.");
    } finally {
      setWorking(false);
    }
  }

  async function onArchiveGroup() {
    if (!group || !window.confirm(`Archive “${group.name}”? It will become read-only.`)) return;
    setWorking(true);
    setError("");
    try {
      await parrlyApi.archiveGroup(group.id);
      await refreshGroup(group.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to archive this group.");
    } finally {
      setWorking(false);
    }
  }

  async function onCloneGroup() {
    if (!group) return;
    setWorking(true);
    setError("");
    try {
      const clone = await parrlyApi.cloneGroup(group.id);
      if (clone.access_token) {
        window.localStorage.setItem(`parrly.access.${clone.id}`, clone.access_token);
      }
      window.localStorage.setItem("parrly.groupId", clone.id);
      await refreshGroup(clone.id);
      setGroupTab("expenses");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to create a new trip.");
    } finally {
      setWorking(false);
    }
  }

  async function onRotateInvite() {
    if (!group || !window.confirm("Revoke the current invite link? Anyone using it will need the new link.")) return;
    setWorking(true);
    setError("");
    try {
      await parrlyApi.rotateInvite(group.id);
      await refreshGroup(group.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to rotate this invite link.");
    } finally {
      setWorking(false);
    }
  }

  if (loading) {
    return <main className="app-shell grid place-items-center text-sm font-semibold text-[#74776d]">Loading your group…</main>;
  }

  return (
    <main className="app-shell px-5 pb-12 sm:px-8" data-accent={group?.accent_color ?? accentColor}>
      <header className="mx-auto flex max-w-[1180px] items-center justify-between py-6">
        <Link className="flex items-center gap-2 text-xl font-black tracking-[-0.04em]" href="/">
          <span className="accent-fill grid h-8 w-8 place-items-center rounded-full text-sm">P</span>
          parrly
        </Link>
        {group && (
          <div className="flex gap-2">
            <button onClick={onShareGroup} className="surface-panel rounded-full px-4 py-2 text-sm font-bold">
              Share / QR
            </button>
            <button onClick={onSwitchGroup} className="surface-panel rounded-full px-4 py-2 text-sm font-bold">
              Switch group
            </button>
          </div>
        )}
      </header>

      <div className="mx-auto max-w-[1180px]">
        {error && (
          <div role="alert" className="mb-5 rounded-2xl border border-[#f1c0b4] bg-[#fff0ec] px-4 py-3 text-sm font-semibold text-[#9b422e]">
            {error}
          </div>
        )}
        {(offlineState.pending > 0 || offlineState.error) && (
          <div
            role={offlineState.error ? "alert" : "status"}
            className={`mb-5 rounded-2xl border px-4 py-3 text-sm font-semibold ${offlineState.error ? "border-[#f1c0b4] bg-[#fff0ec] text-[#9b422e]" : "accent-soft border-[var(--accent)]"}`}
          >
            {offlineState.syncing
              ? `Syncing ${offlineState.pending} saved change${offlineState.pending === 1 ? "" : "s"}…`
              : offlineState.error
                ? offlineState.pending > 0
                  ? `${offlineState.error} ${offlineState.pending} change${offlineState.pending === 1 ? "" : "s"} remain saved on this device.`
                  : offlineState.error
                : `${offlineState.pending} change${offlineState.pending === 1 ? "" : "s"} saved on this device and waiting to sync.`}
          </div>
        )}

        {!group ? (
          <section className="mx-auto max-w-[560px] py-12 md:py-20">
            <div className="mb-6">
              <p className="accent-ink text-xs font-bold uppercase tracking-[0.14em]">New group</p>
              <h1 className="mt-2 text-3xl font-black tracking-[-0.04em]">Set up shared spending.</h1>
              <p className="mt-2 text-sm leading-6 text-[#686b61]">Choose a name, currency, and accent. You can add members next.</p>
            </div>
            <form onSubmit={onCreateGroup} className="surface-panel rounded-2xl p-6 sm:p-8">
              <label htmlFor="group-name" className="mt-5 block text-sm font-bold">Group name</label>
              <input id="group-name" required maxLength={120} value={groupName} onChange={(event) => setGroupName(event.target.value)} placeholder="e.g. Cabin weekend" className="mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 outline-none focus:border-[var(--accent)]" />
              <label htmlFor="currency" className="mt-4 block text-sm font-bold">Base currency</label>
              <input id="currency" required minLength={3} maxLength={3} value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} className="mt-2 w-24 rounded-xl border border-[#dfe1da] px-4 py-3 uppercase outline-none focus:border-[var(--accent)]" />
              <fieldset className="mt-5">
                <legend className="text-sm font-bold">Group accent</legend>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {GROUP_ACCENTS.map((accent) => (
                    <label
                      key={accent.id}
                      className="accent-choice flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold"
                      data-accent={accent.id}
                    >
                      <input
                        type="radio"
                        name="group-accent"
                        value={accent.id}
                        checked={accentColor === accent.id}
                        onChange={() => setAccentColor(accent.id)}
                      />
                      <span className="accent-chip" aria-hidden="true" />
                      {accent.label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <button disabled={working} className="accent-action mt-6 w-full rounded-full px-5 py-3.5 text-sm font-bold disabled:opacity-60">{working ? "Creating…" : "Create your group"}</button>
            </form>
          </section>
        ) : (
          <section className="py-5">
            <div className="flex flex-wrap items-end justify-between gap-5">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#85887d]">Group dashboard</p>
                <h1 className="mt-2 text-4xl font-black tracking-[-0.05em] sm:text-5xl">{group.name}</h1>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="accent-soft rounded-full px-3 py-1 text-xs font-bold capitalize">{group.accent_color}</span>
                  {group.members.map((member) => (
                    <span key={member.id} className="surface-muted rounded-full px-3 py-1 text-xs font-semibold">{member.display_name}</span>
                  ))}
                  {group.archived && <span className="rounded-full bg-[#e7e8e2] px-3 py-1 text-xs font-bold text-[#65685f]">Archived · read-only</span>}
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-xs font-bold text-[#85887d]">
                  Base currency
                  <select
                    value={group.base_currency}
                    disabled={working || group.archived || group.transactions.length > 0}
                    onChange={(event) => void onChangeCurrency(event.target.value)}
                    className="surface-panel mt-1 block rounded-xl px-3 py-2 text-sm font-bold text-[#232620] disabled:opacity-70"
                    title={group.transactions.length > 0 ? "Base currency is locked after the first transaction" : undefined}
                  >
                    {[...new Set([group.base_currency, "USD", "EUR", "GBP", "CAD", "AUD", "JPY", "CHF"])].map((code) => <option key={code} value={code}>{code}</option>)}
                  </select>
                </label>
                <div className="surface-panel rounded-2xl px-5 py-3">
                  <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#85887d]">Total spent</p>
                  <p className="money-amount mt-1 text-xl font-black">{formatMoney(group.total_spent_minor, group.base_currency)}</p>
                </div>
              </div>
            </div>
            {!group.archived && <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button disabled={working} onClick={() => void onCloneGroup()} className="surface-panel rounded-full px-4 py-2.5 text-sm font-bold disabled:opacity-60">New trip from members</button>
              <button disabled={working} onClick={() => void onArchiveGroup()} className="surface-panel rounded-full px-4 py-2.5 text-sm font-bold text-[#8e4939] disabled:opacity-60">Archive group</button>
              <button
                disabled={!group.members.length || working}
                onClick={() => {
                  setEditingTransaction(undefined);
                  setExpenseFormOpen(true);
                }}
                className="accent-action rounded-full px-5 py-3 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-50"
              >
                + Add expense
              </button>
            </div>}
            {group.archived && <p className="surface-muted mt-5 rounded-xl px-4 py-3 text-sm font-semibold text-[#65685f]">This group is archived. Balances and activity remain available, but changes are disabled.</p>}

            <nav aria-label="Group sections" className="surface-panel mt-7 flex gap-1 overflow-x-auto rounded-full p-1">
              {(["expenses", "balances", "logistics"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  aria-current={groupTab === tab ? "page" : undefined}
                  onClick={() => setGroupTab(tab)}
                  className={`shrink-0 rounded-full px-5 py-2.5 text-sm font-bold capitalize ${groupTab === tab ? "accent-action" : "text-[#686b61] hover:bg-[#f4f4f2]"}`}
                >
                  {tab}
                </button>
              ))}
            </nav>

            {groupTab === "balances" && <>
            <div className="mt-8 grid gap-5 lg:grid-cols-[1.1fr_.9fr]">
              <article className="surface-panel rounded-[24px] p-5 sm:p-7">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-xl font-black">Member balances</h2>
                    <p className="mt-1 text-sm text-[#85887d]">Net position after expenses and payments</p>
                  </div>
                  <span className="surface-muted rounded-full px-3 py-1 text-xs font-bold text-[#777a70]">{group.members.length} people</span>
                </div>
                {group.members.length === 0 ? (
                  <p className="mt-6 rounded-xl bg-[#f7f8f5] p-4 text-sm text-[#777a70]">Add your group members to start tracking balances.</p>
                ) : (
                  <div className="mt-5 divide-y divide-[#eff0eb]">
                    {group.members.map((member: ParrlyMember) => {
                      const balance = balances.get(member.id) ?? 0;
                      return (
                        <div key={member.id} className="flex items-center justify-between py-3">
                          <div className="flex items-center gap-3">
                            <span className="accent-soft grid h-9 w-9 place-items-center rounded-full text-xs font-black">{member.display_name.slice(0, 1).toUpperCase()}</span>
                            <span className="text-sm font-bold">{member.display_name}</span>
                          </div>
                          <div className="min-w-[130px] text-right">
                            <p className={`text-xs font-bold ${balance > 0 ? "accent-ink" : balance < 0 ? "text-[#9b422e]" : "text-[#777a70]"}`}>
                              {balance > 0 ? "Owed back" : balance < 0 ? "Owes" : "Settled"}
                            </p>
                            <p className={`money-amount mt-0.5 text-sm font-black ${balance > 0 ? "accent-ink" : balance < 0 ? "text-[#9b422e]" : "text-[#777a70]"}`}>
                              {formatMoney(Math.abs(balance), group.base_currency)}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>

              <article className="surface-panel rounded-[24px] border-l-4 p-5 sm:p-7" style={{ borderLeftColor: "var(--accent)" }}>
                <p className="accent-ink text-xs font-bold uppercase tracking-[0.14em]">The easy part</p>
                <h2 className="mt-2 text-xl font-black">Suggested settlements</h2>
                <p className="mt-1 text-sm text-[#85887d]">A few transfers to make everyone even.</p>
                {group.suggested_settlements.length === 0 ? (
                  <p className="surface-muted mt-6 rounded-xl p-4 text-sm font-semibold">{group.members.length < 2 ? "Add at least two members to start settling expenses." : "Everyone is all settled up. Nice."}</p>
                ) : (
                  <div className="mt-5 space-y-3">
                    {group.suggested_settlements.map((settlement) => (
                      <div key={`${settlement.from_member_id}-${settlement.to_member_id}`} className="surface-muted rounded-2xl p-4">
                        <div className="flex items-center justify-between gap-3">
                          <p className="text-sm font-bold">{memberNames.get(settlement.from_member_id)} <span className="text-muted">pays</span> {memberNames.get(settlement.to_member_id)}</p>
                          <p className="money-amount shrink-0 text-sm font-black">{formatMoney(settlement.amount_minor, group.base_currency)}</p>
                        </div>
                        <button disabled={working || group.archived} onClick={() => {
                          setSettlementPrefill(settlement);
                          setSettlementFormOpen(true);
                        }} className="accent-action mt-3 rounded-full px-4 py-2 text-xs font-black disabled:opacity-60">
                          Record settlement
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </article>
            </div>

            <div className="mt-6 flex justify-end">
              <button
                disabled={group.members.length < 2 || group.archived}
                onClick={() => {
                  setSettlementPrefill(undefined);
                  setSettlementFormOpen(true);
                }}
                className="surface-panel rounded-full px-5 py-3 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-50"
              >
                Record a payment
              </button>
            </div>
            </>}

            {groupTab === "expenses" && <>
            <GroupInsights group={group} />
            <ActivityFeed
              group={group}
              working={working}
              readOnly={group.archived}
              onEdit={(transaction) => {
                setEditingTransaction(transaction);
                setExpenseFormOpen(true);
              }}
              onDelete={onDeleteTransaction}
            />
            </>}

            {groupTab === "logistics" && (
              <div className="mt-6 space-y-5">
                <ChecklistBoard
                  key={`${group.id}:${group.checklist_items.map((item) => `${item.id}-${item.version}`).join(",")}`}
                  group={group}
                  readOnly={group.archived}
                  onChanged={() => refreshGroup(group.id)}
                  onError={setError}
                />
                <GroupNotesBoard
                  key={`${group.id}:${group.notes.map((note) => `${note.id}-${note.version}`).join(",")}`}
                  group={group}
                  readOnly={group.archived}
                  onChanged={() => refreshGroup(group.id)}
                  onError={setError}
                />
                <section className="surface-panel rounded-[24px] p-5 sm:p-7">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <p className="accent-ink text-xs font-bold uppercase tracking-[0.14em]">People & access</p>
                      <h2 className="mt-1 text-2xl font-black">Group members</h2>
                      <p className="mt-1 max-w-2xl text-sm leading-6 text-[#777a70]">
                        Invite links allow read-only previews and joining. Joining grants group-wide editing access to that browser; Parrly does not enforce individual read or edit roles.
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
                      {group.members.map((member) => (
                        <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                          <span className="text-sm font-bold">{member.display_name}</span>
                          <span className="surface-muted rounded-full px-3 py-1 text-xs font-semibold text-[#686b61]">
                            {member.claimed ? "Claimed account" : member.joined_via === "link" ? "Joined by link" : member.joined_via === "invite" ? "Invited" : "Added manually"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {!group.archived && (
                    <form onSubmit={onAddMember} className="mt-4 flex flex-wrap items-end gap-3 border-t border-[#eff0eb] pt-4">
                      <div className="min-w-[220px] flex-1">
                        <label htmlFor="member-name" className="text-sm font-bold">Add a member</label>
                        <input id="member-name" required maxLength={80} value={memberName} onChange={(event) => setMemberName(event.target.value)} placeholder="Their name" className="mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 outline-none focus:border-[var(--accent)]" />
                      </div>
                      <button disabled={working} className="accent-action rounded-full px-5 py-3.5 text-sm font-bold disabled:opacity-60">{working ? "Saving…" : "Add member"}</button>
                    </form>
                  )}
                </section>
              </div>
            )}

          </section>
        )}
      </div>
      {group && expenseFormOpen && (
        <ExpenseForm
          group={group}
          transaction={editingTransaction}
          onCancel={() => {
            setExpenseFormOpen(false);
            setEditingTransaction(undefined);
          }}
          onSaved={async () => {
            await refreshGroup(group.id);
            setExpenseFormOpen(false);
            setEditingTransaction(undefined);
          }}
        />
      )}
      {group && settlementFormOpen && (
        <SettlementForm
          group={group}
          initialPayment={settlementPrefill ? {
            fromMemberId: settlementPrefill.from_member_id,
            toMemberId: settlementPrefill.to_member_id,
            amountMinor: settlementPrefill.amount_minor,
          } : undefined}
          onCancel={() => {
            setSettlementFormOpen(false);
            setSettlementPrefill(undefined);
          }}
          onSaved={async () => {
            await refreshGroup(group.id);
            setSettlementFormOpen(false);
            setSettlementPrefill(undefined);
          }}
        />
      )}
      {group && shareOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-[#17201dcc] p-4">
          <section aria-labelledby="share-group-title" className="surface-panel my-auto w-full max-w-[420px] rounded-[26px] p-6 text-center">
            <h2 id="share-group-title" className="text-2xl font-black">Invite to {group.name}</h2>
            <p className="mt-2 text-sm text-[#777a70]">The link allows read-only preview and joining. Rotating it revokes the current invite.</p>
            <div className="mx-auto mt-5 w-fit rounded-xl border border-[#eff0eb] bg-white p-3">
              <QRCodeSVG value={`${typeof window !== "undefined" ? window.location.origin : ""}/join/${group.share_token}`} size={192} />
            </div>
            <p className="mt-4 break-all rounded-xl bg-[#f7f8f5] px-3 py-2 text-xs text-[#65685f]">{typeof window !== "undefined" ? `${window.location.origin}/join/${group.share_token}` : ""}</p>
            <div className="mt-5 flex justify-center gap-3">
              <button type="button" onClick={() => setShareOpen(false)} className="surface-panel rounded-full px-5 py-3 text-sm font-bold">Close</button>
              <button type="button" onClick={() => void onCopyInviteLink()} className="accent-action rounded-full px-5 py-3 text-sm font-bold">{linkCopied ? "Copied" : "Copy invite link"}</button>
            </div>
            {!group.archived && <button type="button" disabled={working} onClick={() => void onRotateInvite()} className="mt-4 text-xs font-bold text-[#9b422e] disabled:opacity-50">Revoke and rotate invite link</button>}
          </section>
        </div>
      )}
    </main>
  );
}
