"use client";

import {
  formatMoney,
  type ParrlyCategory,
  type ParrlyGroup,
  type ParrlyTransaction,
} from "@/lib/parrly";

type ActivityFeedProps = {
  group: ParrlyGroup;
  working: boolean;
  readOnly?: boolean;
  onEdit: (transaction: ParrlyTransaction) => void;
  onDelete: (transaction: ParrlyTransaction) => void;
};

const CATEGORY_DISPLAY: Record<ParrlyCategory, { icon: string; label: string }> = {
  food: { icon: "◉", label: "Food & drink" },
  transport: { icon: "↗", label: "Transport" },
  lodging: { icon: "⌂", label: "Lodging" },
  activities: { icon: "✦", label: "Activities" },
  groceries: { icon: "▤", label: "Groceries" },
  shopping: { icon: "◇", label: "Shopping" },
  bills: { icon: "≡", label: "Bills" },
  other: { icon: "•", label: "Other" },
  settlement: { icon: "↔", label: "Settlement" },
};

type ActivityDay = {
  key: string;
  label: string;
  transactions: ParrlyTransaction[];
};

function activityDays(transactions: ParrlyTransaction[]): ActivityDay[] {
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${today.getMonth()}-${today.getDate()}`;
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayKey = `${yesterday.getFullYear()}-${yesterday.getMonth()}-${yesterday.getDate()}`;
  const groups = new Map<string, ActivityDay>();

  for (const transaction of transactions) {
    const date = new Date(transaction.occurred_at);
    const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    let group = groups.get(key);
    if (!group) {
      const label = key === todayKey
        ? "Today"
        : key === yesterdayKey
          ? "Yesterday"
          : new Intl.DateTimeFormat(undefined, {
            weekday: "long",
            month: "long",
            day: "numeric",
            year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
          }).format(date);
      group = { key, label, transactions: [] };
      groups.set(key, group);
    }
    group.transactions.push(transaction);
  }
  return [...groups.values()];
}

function allocationNames(
  allocations: ParrlyTransaction["payer_allocations"],
  group: ParrlyGroup,
): string {
  return allocations
    .map((allocation) => group.members.find((member) => member.id === allocation.member_id)?.display_name)
    .filter((name): name is string => Boolean(name))
    .join(", ");
}

export function ActivityFeed({ group, working, readOnly = false, onEdit, onDelete }: ActivityFeedProps) {
  const days = activityDays(group.transactions);
  return (
    <section className="surface-panel mt-5 rounded-[24px] p-5 sm:p-7">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-black">Recent activity</h2>
          <p className="mt-1 text-sm text-[#85887d]">Expenses and payments, newest first</p>
        </div>
        {group.transactions.length > 0 && (
          <span className="surface-muted rounded-full px-3 py-1 text-xs font-bold text-[#777a70]">
            {group.transactions.length} {group.transactions.length === 1 ? "transaction" : "transactions"}
          </span>
        )}
      </div>

      {group.transactions.length === 0 ? (
        <p className="surface-muted mt-5 rounded-xl p-4 text-sm text-[#777a70]">
          No activity yet. Add an expense to get started.
        </p>
      ) : (
        <div className="mt-4">
          {days.map((day) => (
            <section key={day.key} aria-label={day.label}>
              <h3 className="border-b border-[#eff0eb] py-3 text-xs font-bold uppercase tracking-[0.12em] text-[#85887d]">{day.label}</h3>
              <div className="divide-y divide-[#eff0eb]">
                {day.transactions.map((transaction) => {
                  const isTransfer = transaction.transaction_type === "transfer";
                  const category = isTransfer
                    ? CATEGORY_DISPLAY.settlement
                    : CATEGORY_DISPLAY[transaction.category] ?? CATEGORY_DISPLAY.other;
                  const payerNames = allocationNames(transaction.payer_allocations, group);
                  const shareNames = allocationNames(transaction.share_allocations, group);
                  return (
                    <article key={transaction.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
                      <div className="flex min-w-[220px] flex-1 items-start gap-3">
                        <span aria-label={category.label} title={category.label} className="accent-soft grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-black">
                          {category.icon}
                        </span>
                        <div className="min-w-0">
                          <h4 className="truncate text-sm font-black">{transaction.description}</h4>
                          <p className="mt-1 text-xs text-[#85887d]">
                            {isTransfer ? `${payerNames} paid ${shareNames}` : `${payerNames} paid · shared by ${shareNames}`}
                          </p>
                          {transaction.currency !== group.base_currency && (
                            <p className="mt-1 text-xs text-[#85887d]">
                              1 {transaction.currency} = {new Intl.NumberFormat(undefined, { maximumFractionDigits: 10 }).format(Number(transaction.exchange_rate_snapshot))} {group.base_currency}
                              {transaction.exchange_rate_override ? " · manual rate" : ""}
                            </p>
                          )}
                          <time className="mt-1 block text-xs text-[#a0a297]" dateTime={transaction.occurred_at}>
                            {new Intl.DateTimeFormat(undefined, {
                              timeStyle: "short",
                            }).format(new Date(transaction.occurred_at))}
                          </time>
                        </div>
                      </div>
                      <div className="flex items-center gap-4">
                        <span className="money-amount text-sm font-black">{formatMoney(transaction.amount_minor, transaction.currency)}</span>
                        {!readOnly && <div className="flex gap-2">
                          <button disabled={working} onClick={() => onEdit(transaction)} className="rounded-full border border-[#dfe1da] px-3 py-1.5 text-xs font-bold disabled:opacity-50">
                            Edit
                          </button>
                          <button disabled={working} onClick={() => onDelete(transaction)} className="rounded-full border border-[#f1c0b4] px-3 py-1.5 text-xs font-bold text-[#9b422e] disabled:opacity-50">
                            Delete
                          </button>
                        </div>}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
