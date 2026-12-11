import { currencyFractionDigits, type ParrlyGroup } from "./parrly";
import { transactionBaseAmount } from "./groupReports";

export function escapeCsvCell(value: string | number): string {
  let text = String(value);
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function csvAmount(amountMinor: number, currency: string): string {
  const digits = currencyFractionDigits(currency);
  return (amountMinor / 10 ** digits).toFixed(digits);
}

export function transactionsToCsv(group: ParrlyGroup): string {
  const memberNames = new Map(group.members.map((member) => [member.id, member.display_name]));
  const rows: (string | number)[][] = [[
    "Date",
    "Type",
    "Category",
    "Description",
    "Currency",
    "Amount",
    "Base currency",
    "Base amount",
    "Exchange rate to base",
    "Manual exchange rate",
    "Paid by",
    "Shares",
  ]];

  for (const transaction of [...group.transactions].sort(
    (left, right) => Date.parse(left.occurred_at) - Date.parse(right.occurred_at),
  )) {
    const baseAmount = transactionBaseAmount(
      transaction.amount_minor,
      transaction.currency,
      transaction.exchange_rate_snapshot,
      group.base_currency,
    );
    rows.push([
      transaction.occurred_at,
      transaction.transaction_type,
      transaction.category,
      transaction.description,
      transaction.currency,
      csvAmount(transaction.amount_minor, transaction.currency),
      group.base_currency,
      csvAmount(baseAmount, group.base_currency),
      transaction.exchange_rate_snapshot,
      transaction.exchange_rate_override ? "Yes" : "No",
      transaction.payer_allocations
        .map((payer) => memberNames.get(payer.member_id) ?? "Unknown member")
        .join(", "),
      transaction.share_allocations
        .map((share) => `${memberNames.get(share.member_id) ?? "Unknown member"}: ${csvAmount(share.amount_minor, transaction.currency)}`)
        .join(", "),
    ]);
  }

  return rows.map((row) => row.map(escapeCsvCell).join(",")).join("\r\n");
}

export function downloadTransactionsCsv(
  group: ParrlyGroup,
  transactions: ParrlyGroup["transactions"] = group.transactions,
): void {
  const blob = new Blob(["\uFEFF", transactionsToCsv({ ...group, transactions })], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const filename = group.name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase() || "group";
  link.href = url;
  link.download = `${filename}-transactions.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
