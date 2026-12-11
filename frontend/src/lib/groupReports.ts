import {
  currencyFractionDigits,
  type ParrlyCategory,
  type ParrlyGroup,
} from "./parrly";

export type ReportCategory = {
  category: ParrlyCategory;
  amountMinor: number;
};

export type ReportMember = {
  memberId: string;
  amountMinor: number;
};

export type ReportDay = {
  date: string;
  amountMinor: number;
};

export function transactionBaseAmount(
  amountMinor: number,
  currency: string,
  exchangeRate: string,
  baseCurrency: string,
): number {
  const amountMajor = amountMinor / 10 ** currencyFractionDigits(currency);
  const baseMinor = amountMajor
    * Number(exchangeRate)
    * 10 ** currencyFractionDigits(baseCurrency);
  return Number.isFinite(baseMinor) ? Math.round(baseMinor) : 0;
}

export function spendingByCategory(group: ParrlyGroup): ReportCategory[] {
  const totals = new Map<ParrlyCategory, number>();
  for (const transaction of group.transactions) {
    if (transaction.transaction_type !== "expense") continue;
    const category = transaction.category === "settlement" ? "other" : transaction.category;
    totals.set(
      category,
      (totals.get(category) ?? 0) + transactionBaseAmount(
        transaction.amount_minor,
        transaction.currency,
        transaction.exchange_rate_snapshot,
        group.base_currency,
      ),
    );
  }
  return [...totals].map(([category, amountMinor]) => ({ category, amountMinor }))
    .sort((left, right) => right.amountMinor - left.amountMinor);
}

export function spendingByMember(group: ParrlyGroup): ReportMember[] {
  const totals = new Map(group.members.map((member) => [member.id, 0]));
  for (const transaction of group.transactions) {
    if (transaction.transaction_type !== "expense") continue;
    for (const share of transaction.share_allocations) {
      if (!totals.has(share.member_id)) continue;
      totals.set(
        share.member_id,
        (totals.get(share.member_id) ?? 0) + transactionBaseAmount(
          share.amount_minor,
          transaction.currency,
          transaction.exchange_rate_snapshot,
          group.base_currency,
        ),
      );
    }
  }
  return [...totals].map(([memberId, amountMinor]) => ({ memberId, amountMinor }))
    .sort((left, right) => right.amountMinor - left.amountMinor);
}

export function spendingOverRecentDays(
  group: ParrlyGroup,
  dayCount = 7,
  now = new Date(),
): ReportDay[] {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  start.setDate(start.getDate() - Math.max(1, dayCount) + 1);
  const totals = new Map<string, number>();
  for (let offset = 0; offset < Math.max(1, dayCount); offset += 1) {
    const date = new Date(start);
    date.setDate(start.getDate() + offset);
    totals.set(dayKey(date), 0);
  }
  for (const transaction of group.transactions) {
    if (transaction.transaction_type !== "expense") continue;
    const key = dayKey(new Date(transaction.occurred_at));
    if (!totals.has(key)) continue;
    totals.set(
      key,
      (totals.get(key) ?? 0) + transactionBaseAmount(
        transaction.amount_minor,
        transaction.currency,
        transaction.exchange_rate_snapshot,
        group.base_currency,
      ),
    );
  }
  return [...totals].map(([date, amountMinor]) => ({ date, amountMinor }));
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function reportCategoryLabel(category: ParrlyCategory): string {
  const labels: Record<ParrlyCategory, string> = {
    food: "Food & drink",
    transport: "Transport",
    lodging: "Lodging",
    activities: "Activities",
    groceries: "Groceries",
    shopping: "Shopping",
    bills: "Bills",
    other: "Other",
    settlement: "Settlement",
  };
  return labels[category];
}
