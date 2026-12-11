"use client";

import {
  formatMoney,
  type ParrlyGroup,
  type ParrlyTransaction,
} from "@/lib/parrly";

type ActivityFeedProps = {
  group: ParrlyGroup;
  working: boolean;
  onEdit: (transaction: ParrlyTransaction) => void;
  onDelete: (transaction: ParrlyTransaction) => void;
};

function allocationNames(
  allocations: ParrlyTransaction["payer_allocations"],
  group: ParrlyGroup,
): string {
  return allocations
    .map((allocation) => group.members.find((member) => member.id === allocation.member_id)?.display_name)
    .filter((name): name is string => Boolean(name))
    .join(", ");
}

export function ActivityFeed({ group, working, onEdit, onDelete }: ActivityFeedProps) {
  return (
    <section className="mt-5 rounded-[24px] border border-[#e1e3dc] bg-white p-5 sm:p-7">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-black">Recent activity</h2>
          <p className="mt-1 text-sm text-[#85887d]">Expenses and payments, newest first</p>
        </div>
        {group.transactions.length > 0 && (
          <span className="rounded-full bg-[#f3f4ef] px-3 py-1 text-xs font-bold text-[#777a70]">
            {group.transactions.length} {group.transactions.length === 1 ? "transaction" : "transactions"}
          </span>
        )}
      </div>

      {group.transactions.length === 0 ? (
        <p className="mt-5 rounded-xl bg-[#f7f8f5] p-4 text-sm text-[#777a70]">
          No activity yet. Add an expense to get started.
        </p>
      ) : (
        <div className="mt-4 divide-y divide-[#eff0eb]">
          {group.transactions.map((transaction) => {
            const isTransfer = transaction.transaction_type === "transfer";
            const payerNames = allocationNames(transaction.payer_allocations, group);
            const shareNames = allocationNames(transaction.share_allocations, group);
            return (
              <article key={transaction.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
                <div className="flex min-w-[220px] flex-1 items-start gap-3">
                  <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-black ${isTransfer ? "bg-[#edf2e9] text-[#235c52]" : "bg-[#fff0ec] text-[#d26348]"}`}>
                    {isTransfer ? "↗" : "↙"}
                  </span>
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-black">{transaction.description}</h3>
                    <p className="mt-1 text-xs text-[#85887d]">
                      {isTransfer ? `${payerNames} paid ${shareNames}` : `${payerNames} paid · shared by ${shareNames}`}
                    </p>
                    <time className="mt-1 block text-xs text-[#a0a297]" dateTime={transaction.occurred_at}>
                      {new Intl.DateTimeFormat(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }).format(new Date(transaction.occurred_at))}
                    </time>
                  </div>
                </div>
                <div className="flex items-center gap-4">
                  <span className="money-amount text-sm font-black">{formatMoney(transaction.amount_minor, transaction.currency)}</span>
                  <div className="flex gap-2">
                    <button disabled={working} onClick={() => onEdit(transaction)} className="rounded-full border border-[#dfe1da] px-3 py-1.5 text-xs font-bold disabled:opacity-50">
                      Edit
                    </button>
                    <button disabled={working} onClick={() => onDelete(transaction)} className="rounded-full border border-[#f1c0b4] px-3 py-1.5 text-xs font-bold text-[#9b422e] disabled:opacity-50">
                      Delete
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
