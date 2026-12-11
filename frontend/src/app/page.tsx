"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { ExpenseForm } from "@/components/ExpenseForm";
import { ActivityFeed } from "@/components/ActivityFeed";
import { SettlementForm } from "@/components/SettlementForm";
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
  type ParrlyTransaction,
} from "@/lib/parrly";

export default function Home() {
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
  const [linkCopied, setLinkCopied] = useState(false);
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
        return parrlyApi.getGroup(groupId).catch((cause: unknown) => {
          const cached = window.localStorage.getItem(`parrly.group.${groupId}`);
          if (!cached) throw cause;
          try {
            const snapshot = JSON.parse(cached) as ParrlyGroup;
            setError("Offline: showing the last saved group snapshot. Changes will sync when reconnected.");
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
      window.localStorage.setItem("parrly.groupId", created.id);
      await refreshGroup(created.id);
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

  async function onRecordSettlement(settlement: ParrlyGroup["suggested_settlements"][number]) {
    if (!group) return;
    setWorking(true);
    setError("");
    try {
      await parrlyApi.createTransaction(group.id, {
        transaction_type: "transfer",
        description: "Settlement",
        amount_minor: settlement.amount_minor,
        currency: group.base_currency,
        exchange_rate_snapshot: "1",
        exchange_rate_override: false,
        payer_allocations: { [settlement.from_member_id]: settlement.amount_minor },
        share_allocations: { [settlement.to_member_id]: settlement.amount_minor },
      });
      await refreshGroup(group.id);
    } catch (cause) {
      if (!(cause instanceof OfflineQueuedError)) {
        setError(cause instanceof Error ? cause.message : "Unable to record settlement.");
      }
    } finally {
      setWorking(false);
    }
  }

  async function onDeleteTransaction(transaction: ParrlyTransaction) {
    if (!group || !window.confirm(`Delete “${transaction.description}”? This cannot be undone.`)) return;
    setWorking(true);
    setError("");
    try {
      await parrlyApi.deleteTransaction(group.id, transaction.id);
      await refreshGroup(group.id);
    } catch (cause) {
      if (!(cause instanceof OfflineQueuedError)) {
        setError(cause instanceof Error ? cause.message : "Unable to delete this transaction.");
      }
    } finally {
      setWorking(false);
    }
  }

  function onSwitchGroup() {
    window.localStorage.removeItem("parrly.groupId");
    setGroup(null);
    setError("");
  }

  async function onShareGroup() {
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
              {linkCopied ? "Invite link copied" : "Share group"}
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
            className={`mb-5 rounded-2xl border px-4 py-3 text-sm font-semibold ${offlineState.error ? "border-[#f1c0b4] bg-[#fff0ec] text-[#9b422e]" : "border-[#cbdacb] bg-[#edf2e9] text-[#235c52]"}`}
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
          <section className="mx-auto grid max-w-[920px] gap-10 py-12 md:grid-cols-[1.1fr_.9fr] md:items-center md:py-20">
            <div>
              <span className="accent-soft inline-flex rounded-full border border-[#dfe4da] px-3 py-1 text-xs font-bold uppercase tracking-[0.14em]">Easy going, even in a group</span>
              <h1 className="mt-5 text-6xl font-black leading-[0.9] tracking-[-0.06em] sm:text-7xl">Split the bill.<br /><span className="accent-ink">Not the mood.</span></h1>
              <p className="mt-6 max-w-md text-lg leading-8 text-[#686b61]">Create a group to track shared expenses, see who owes what, and settle up without the awkwardness.</p>
            </div>
            <form onSubmit={onCreateGroup} className="surface-panel rounded-[26px] p-6 sm:p-8">
              <h2 className="text-xl font-black">Start a group</h2>
              <label htmlFor="group-name" className="mt-5 block text-sm font-bold">Group name</label>
              <input id="group-name" required maxLength={120} value={groupName} onChange={(event) => setGroupName(event.target.value)} placeholder="e.g. Cabin weekend" className="mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 outline-none focus:border-[#235c52]" />
              <label htmlFor="currency" className="mt-4 block text-sm font-bold">Base currency</label>
              <input id="currency" required minLength={3} maxLength={3} value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} className="mt-2 w-24 rounded-xl border border-[#dfe1da] px-4 py-3 uppercase outline-none focus:border-[#235c52]" />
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
                <p className="mt-2 text-sm font-semibold text-[#777a70]">{group.members.length} {group.members.length === 1 ? "member" : "members"} · {group.base_currency}</p>
              </div>
              <div className="surface-panel rounded-2xl px-5 py-4">
                <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#85887d]">Total spent</p>
                <p className="money-amount mt-1 text-2xl font-black">{formatMoney(group.total_spent_minor, group.base_currency)}</p>
              </div>
            </div>
            <div className="mt-5 flex justify-end">
              <button
                disabled={!group.members.length}
                onClick={() => {
                  setEditingTransaction(undefined);
                  setExpenseFormOpen(true);
                }}
                className="accent-action rounded-full px-5 py-3 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-50"
              >
                + Add expense
              </button>
            </div>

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
                          <span className={`money-amount text-sm font-black ${balance > 0 ? "text-[#235c52]" : balance < 0 ? "text-[#d26348]" : "text-[#777a70]"}`}>
                            {balance > 0 ? "gets back " : balance < 0 ? "owes " : "settled "}
                            <span className="money-amount">{formatMoney(Math.abs(balance), group.base_currency)}</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>

              <article className="surface-panel rounded-[24px] border-l-4 p-5 sm:p-7" style={{ borderLeftColor: "var(--accent)" }}>
                <p className="accent-ink text-xs font-bold uppercase tracking-[0.14em]">The easy part</p>
                <h2 className="mt-2 text-xl font-black">Suggested settlements</h2>
                <p className="mt-1 text-sm text-white/70">A few transfers to make everyone even.</p>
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
                        <button disabled={working} onClick={() => onRecordSettlement(settlement)} className="accent-action mt-3 rounded-full px-4 py-2 text-xs font-black disabled:opacity-60">
                          Mark as paid
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </article>
            </div>

            <div className="mt-6 flex justify-end">
              <button
                disabled={group.members.length < 2}
                onClick={() => setSettlementFormOpen(true)}
                className="surface-panel rounded-full px-5 py-3 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-50"
              >
                Record a payment
              </button>
            </div>
            <ActivityFeed
              group={group}
              working={working}
              onEdit={(transaction) => {
                setEditingTransaction(transaction);
                setExpenseFormOpen(true);
              }}
              onDelete={onDeleteTransaction}
            />

            <form onSubmit={onAddMember} className="surface-panel mt-5 flex flex-wrap items-end gap-3 rounded-[22px] p-5">
              <div className="min-w-[220px] flex-1">
                <label htmlFor="member-name" className="text-sm font-bold">Add a member</label>
                <input id="member-name" required maxLength={80} value={memberName} onChange={(event) => setMemberName(event.target.value)} placeholder="Their name" className="mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 outline-none focus:border-[#235c52]" />
              </div>
              <button disabled={working} className="accent-action rounded-full px-5 py-3.5 text-sm font-bold disabled:opacity-60">{working ? "Saving…" : "Add member"}</button>
            </form>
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
          onCancel={() => setSettlementFormOpen(false)}
          onSaved={async () => {
            await refreshGroup(group.id);
            setSettlementFormOpen(false);
          }}
        />
      )}
    </main>
  );
}
