"use client";

import {
  formatMoney,
  type ParrlyCategory,
  type ParrlyGroup,
} from "@/lib/parrly";
import {
  reportCategoryLabel,
  spendingByCategory,
  spendingByMember,
  spendingOverRecentDays,
} from "@/lib/groupReports";

const categoryOrder: ParrlyCategory[] = [
  "food",
  "transport",
  "lodging",
  "activities",
  "groceries",
  "shopping",
  "bills",
  "other",
];

function DayBarChart({ group }: { group: ParrlyGroup }) {
  const days = spendingOverRecentDays(group);
  const max = Math.max(...days.map((day) => day.amountMinor), 0);
  return (
    <div className="space-y-3">
      {days.map((day) => {
        const date = new Date(`${day.date}T12:00:00`);
        const width = max > 0 ? day.amountMinor / max * 100 : 0;
        return (
          <div key={day.date} className="grid grid-cols-[52px_minmax(0,1fr)_auto] items-center gap-3">
            <span className="text-xs font-semibold text-[#85887d]">
              {new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date)}
            </span>
            <div
              className="h-2.5 overflow-hidden rounded-full bg-[#eff0eb]"
              role="progressbar"
              aria-label={`Spending on ${day.date}`}
              aria-valuemin={0}
              aria-valuemax={max}
              aria-valuenow={day.amountMinor}
            >
              <div className="accent-fill h-full rounded-full" style={{ width: `${width}%` }} />
            </div>
            <span className="money-amount min-w-[78px] text-right text-xs font-bold">
              {formatMoney(day.amountMinor, group.base_currency)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function GroupInsights({ group }: { group: ParrlyGroup }) {
  const categoryTotals = spendingByCategory(group);
  const memberTotals = spendingByMember(group);
  const categoryMaximum = Math.max(...categoryTotals.map((item) => item.amountMinor), 0);
  const memberMaximum = Math.max(...memberTotals.map((item) => item.amountMinor), 0);

  return (
    <section aria-labelledby="insights-title" className="surface-panel mt-6 rounded-[24px] p-5 sm:p-7">
      <div>
        <p className="accent-ink text-xs font-bold uppercase tracking-[0.14em]">Useful at a glance</p>
        <h2 id="insights-title" className="mt-1 text-xl font-black">Spending overview</h2>
        <p className="mt-1 text-sm text-[#85887d]">
          Expense totals converted to {group.base_currency} using each transaction&apos;s saved rate.
        </p>
      </div>

      {categoryTotals.length === 0 ? (
        <p className="surface-muted mt-5 rounded-xl p-4 text-sm text-[#777a70]">
          No expenses to chart yet. Log the first coffee or taxi to start seeing where the group spends.
        </p>
      ) : (
        <div className="mt-5 grid gap-6 lg:grid-cols-3">
          <article>
            <h3 className="mb-4 text-sm font-bold">By category</h3>
            <div className="space-y-3">
              {[...categoryTotals].sort((a, b) =>
                categoryOrder.indexOf(a.category) - categoryOrder.indexOf(b.category),
              ).map((item) => (
                <div key={item.category} className="grid grid-cols-[92px_minmax(0,1fr)_auto] items-center gap-2">
                  <span className="truncate text-xs font-semibold text-[#686b70]">{reportCategoryLabel(item.category)}</span>
                  <div
                    className="h-2.5 overflow-hidden rounded-full bg-[#eff0eb]"
                    role="progressbar"
                    aria-label={`${reportCategoryLabel(item.category)} spending`}
                    aria-valuemin={0}
                    aria-valuemax={categoryMaximum}
                    aria-valuenow={item.amountMinor}
                  >
                    <div className="accent-fill h-full rounded-full" style={{ width: `${categoryMaximum ? item.amountMinor / categoryMaximum * 100 : 0}%` }} />
                  </div>
                  <span className="money-amount text-right text-xs font-bold">{formatMoney(item.amountMinor, group.base_currency)}</span>
                </div>
              ))}
            </div>
          </article>

          <article>
            <h3 className="mb-4 text-sm font-bold">By member&apos;s share</h3>
            {memberTotals.length === 0 ? (
              <p className="text-sm text-[#85887d]">Add members to see individual shares.</p>
            ) : (
              <div className="space-y-3">
                {memberTotals.map((item) => {
                  const name = group.members.find((member) => member.id === item.memberId)?.display_name ?? "Unknown member";
                  return (
                    <div key={item.memberId} className="grid grid-cols-[92px_minmax(0,1fr)_auto] items-center gap-2">
                      <span className="truncate text-xs font-semibold text-[#686b70]">{name}</span>
                      <div
                        className="h-2.5 overflow-hidden rounded-full bg-[#eff0eb]"
                        role="progressbar"
                        aria-label={`${name} spending share`}
                        aria-valuemin={0}
                        aria-valuemax={memberMaximum}
                        aria-valuenow={item.amountMinor}
                      >
                        <div className="accent-fill h-full rounded-full" style={{ width: `${memberMaximum ? item.amountMinor / memberMaximum * 100 : 0}%` }} />
                      </div>
                      <span className="money-amount text-right text-xs font-bold">{formatMoney(item.amountMinor, group.base_currency)}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </article>

          <article>
            <h3 className="mb-4 text-sm font-bold">Last 7 days</h3>
            <DayBarChart group={group} />
          </article>
        </div>
      )}
    </section>
  );
}
