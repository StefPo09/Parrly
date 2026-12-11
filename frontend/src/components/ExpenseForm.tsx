"use client";

import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  equalSplit,
  exactSplit,
  weightedSplit,
} from "@/core/splits";
import {
  currencyFractionDigits,
  formatMoney,
  parseMoneyToMinorUnits,
  parrlyApi,
  type ParrlyCategory,
  type ParrlyGroup,
  type ParrlyTransaction,
} from "@/lib/parrly";
import { OfflineQueuedError } from "@/lib/offlineQueue";

type ExpenseFormProps = {
  group: ParrlyGroup;
  transaction?: ParrlyTransaction;
  onCancel: () => void;
  onSaved: () => Promise<void>;
};

type SplitMode = "equal" | "exact" | "weight";
const COMMON_CURRENCIES = ["CAD", "EUR", "GBP", "JPY", "USD"];
const CATEGORIES: { id: ParrlyCategory; label: string }[] = [
  { id: "food", label: "Food & drink" },
  { id: "transport", label: "Transport" },
  { id: "lodging", label: "Lodging" },
  { id: "activities", label: "Activities" },
  { id: "groceries", label: "Groceries" },
  { id: "shopping", label: "Shopping" },
  { id: "bills", label: "Bills" },
  { id: "other", label: "Other" },
];

function isCategory(value: string): value is ParrlyCategory {
  return CATEGORIES.some((item) => item.id === value);
}

function amountInput(amountMinor: number, currency: string): string {
  return (amountMinor / 10 ** currencyFractionDigits(currency)).toFixed(
    currencyFractionDigits(currency),
  );
}

export function ExpenseForm({ group, transaction, onCancel, onSaved }: ExpenseFormProps) {
  const isTransfer = transaction?.transaction_type === "transfer";
  const firstMemberId = group.members[0]?.id ?? "";
  const [description, setDescription] = useState(transaction?.description ?? "");
  const [category, setCategory] = useState<ParrlyCategory>(
    transaction?.category ?? (isTransfer ? "settlement" : "other"),
  );
  const [amount, setAmount] = useState(
    transaction ? amountInput(transaction.amount_minor, transaction.currency) : "",
  );
  const [currency, setCurrency] = useState(transaction?.currency ?? group.base_currency);
  const [exchangeRate, setExchangeRate] = useState(
    transaction?.exchange_rate_snapshot ?? "1",
  );
  const [payerIds, setPayerIds] = useState<string[]>(
    transaction?.payer_allocations.map((payer) => payer.member_id) ?? [firstMemberId].filter(Boolean),
  );
  const [sharerIds, setSharerIds] = useState<string[]>(
    transaction?.share_allocations.map((share) => share.member_id)
      ?? group.members.map((member) => member.id),
  );
  const [splitMode, setSplitMode] = useState<SplitMode>(
    transaction?.share_allocations.length === 1 ? "exact" : "equal",
  );
  const [splitValues, setSplitValues] = useState<Record<string, string>>(
    Object.fromEntries(
      transaction?.share_allocations.map((share) => [
        share.member_id,
        splitMode === "exact" ? amountInput(share.amount_minor, transaction.currency) : "1",
      ]) ?? [],
    ),
  );
  const [multiplePayers, setMultiplePayers] = useState(
    (transaction?.payer_allocations.length ?? 1) > 1,
  );
  const [customSharers, setCustomSharers] = useState(
    (transaction?.share_allocations.length ?? group.members.length) !== group.members.length,
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const totalMinor = parseMoneyToMinorUnits(amount, currency);
  const preview = useMemo(() => {
    if (totalMinor === null || totalMinor <= 0 || sharerIds.length === 0) return null;
    try {
      if (splitMode === "equal") return equalSplit(totalMinor, sharerIds.length);
      const values = sharerIds.map((id) => {
        const value = splitValues[id] ?? "";
        if (splitMode === "exact") {
          const parsed = parseMoneyToMinorUnits(value, currency);
          if (parsed === null) throw new Error("Enter a valid share amount for every selected member.");
          return parsed;
        }
        const weight = Number(value);
        if (!value || !Number.isFinite(weight) || weight < 0) {
          throw new Error("Enter a non-negative weight for every selected member.");
        }
        return weight;
      });
      return splitMode === "exact"
        ? exactSplit(totalMinor, values)
        : weightedSplit(totalMinor, values);
    } catch (cause) {
      return cause instanceof Error ? cause : new Error("The split is invalid.");
    }
  }, [currency, sharerIds, splitMode, splitValues, totalMinor]);

  const payerShares = useMemo(() => {
    if (totalMinor === null || totalMinor <= 0 || payerIds.length === 0) return null;
    return equalSplit(totalMinor, payerIds.length);
  }, [payerIds.length, totalMinor]);
  const remainderCents = splitMode === "equal" && totalMinor !== null && sharerIds.length > 0
    ? totalMinor % sharerIds.length
    : 0;
  const previewError = preview instanceof Error ? preview.message : "";

  function toggleId(
    current: string[],
    memberId: string,
    set: (members: string[]) => void,
  ) {
    set(current.includes(memberId)
      ? current.filter((id) => id !== memberId)
      : [...current, memberId]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (totalMinor === null || totalMinor <= 0) {
      setError("Enter a positive amount using the currency's supported decimal places.");
      return;
    }
    if (!payerShares || payerIds.length === 0) {
      setError("Select at least one payer.");
      return;
    }
    if (!Array.isArray(preview) || preview.length !== sharerIds.length) {
      setError(previewError || "Check the share amounts before saving.");
      return;
    }
    if (!isTransfer && currency !== group.base_currency
      && (!/^(?:\d+)(?:\.\d{1,10})?$/.test(exchangeRate)
        || !Number.isFinite(Number(exchangeRate))
        || Number(exchangeRate) <= 0)) {
      setError("Enter a positive exchange rate with up to 10 decimal places.");
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        transaction_type: transaction?.transaction_type ?? "expense",
        description,
        category: isTransfer ? "settlement" : category,
        amount_minor: totalMinor,
        currency: isTransfer ? group.base_currency : currency,
        exchange_rate_snapshot: isTransfer || currency === group.base_currency ? "1" : exchangeRate,
        exchange_rate_override: !isTransfer && currency !== group.base_currency,
        payer_allocations: Object.fromEntries(
          payerIds.flatMap((id, index) =>
            payerShares[index] > 0 ? [[id, payerShares[index]]] : [],
          ),
        ),
        share_allocations: Object.fromEntries(
          sharerIds.flatMap((id, index) =>
            preview[index] > 0 ? [[id, preview[index]]] : [],
          ),
        ),
      };
      if (transaction) {
        await parrlyApi.updateTransaction(group.id, transaction.id, payload);
      } else {
        await parrlyApi.createTransaction(group.id, payload);
      }
      await onSaved();
    } catch (cause) {
      if (cause instanceof OfflineQueuedError) {
        onCancel();
        return;
      }
      setError(cause instanceof Error ? cause.message : "Unable to save this expense.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-[#17201dcc] p-4">
      <form onSubmit={submit} className="surface-panel my-auto max-h-[94vh] w-full max-w-[650px] overflow-y-auto rounded-[26px] p-5 sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#85887d]">
              {transaction ? `Edit ${isTransfer ? "payment" : "expense"}` : "New expense"}
            </p>
            <h2 className="mt-1 text-2xl font-black tracking-[-0.04em]">{transaction ? "Update the details" : "Add to the group"}</h2>
          </div>
          <button type="button" onClick={onCancel} aria-label="Close expense form" className="surface-muted grid h-9 w-9 place-items-center rounded-full text-lg font-bold text-[#65685e]">×</button>
        </div>

        {error && <p role="alert" className="mt-4 rounded-xl bg-[#fff0ec] px-4 py-3 text-sm font-semibold text-[#9b422e]">{error}</p>}

        <label htmlFor="expense-description" className="mt-5 block text-sm font-bold">What was it for?</label>
        <input id="expense-description" required maxLength={160} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Dinner, groceries, tickets…" className="mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 outline-none focus:border-[var(--accent)]" />

        {!isTransfer && (
          <>
            <label htmlFor="expense-category" className="mt-4 block text-sm font-bold">Category</label>
            <select id="expense-category" value={category} onChange={(event) => {
              if (isCategory(event.target.value)) setCategory(event.target.value);
            }} className="mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 outline-none focus:border-[var(--accent)]">
              {CATEGORIES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
            <label htmlFor="expense-currency" className="mt-4 block text-sm font-bold">Transaction currency</label>
            <select id="expense-currency" value={currency} onChange={(event) => setCurrency(event.target.value)} className="mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 outline-none focus:border-[var(--accent)]">
              {[...new Set([group.base_currency, ...COMMON_CURRENCIES, ...(transaction ? [transaction.currency] : [])])].map((code) => (
                <option key={code} value={code}>{code}{code === group.base_currency ? " (group base)" : ""}</option>
              ))}
            </select>
          </>
        )}
        <label htmlFor="expense-amount" className="mt-4 block text-sm font-bold">Total · {isTransfer ? group.base_currency : currency}</label>
        <input id="expense-amount" required inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder={currencyFractionDigits(currency) === 0 ? "0" : "0.00"} className="money-amount mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 text-xl font-black outline-none focus:border-[var(--accent)]" />
        {!isTransfer && currency !== group.base_currency && (
          <label htmlFor="exchange-rate" className="mt-3 block text-sm font-bold">
            Manual rate · 1 {currency} = ? {group.base_currency}
            <input id="exchange-rate" required inputMode="decimal" value={exchangeRate} onChange={(event) => setExchangeRate(event.target.value)} className="mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 outline-none focus:border-[var(--accent)]" />
          </label>
        )}

        <section className="mt-5">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-bold">Paid by</h3>
            {!isTransfer && (
              <label className="flex items-center gap-2 text-xs font-semibold text-[#74776d]">
                <input type="checkbox" checked={multiplePayers} onChange={(event) => {
                  setMultiplePayers(event.target.checked);
                  if (!event.target.checked && payerIds.length > 1) setPayerIds([payerIds[0]]);
                }} />
                Split across multiple payers
              </label>
            )}
          </div>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {group.members.map((member) => {
              const selected = payerIds.includes(member.id);
              return (
                <label key={member.id} className="accent-choice flex cursor-pointer items-center justify-between rounded-xl px-3 py-2.5">
                  <span className="flex items-center gap-2 text-sm font-semibold">
                    <input type={multiplePayers && !isTransfer ? "checkbox" : "radio"} name="expense-payer" checked={selected} onChange={() => {
                      if (multiplePayers && !isTransfer) toggleId(payerIds, member.id, setPayerIds);
                      else setPayerIds([member.id]);
                    }} />
                    {member.display_name}
                  </span>
                  {selected && payerShares && <span className="money-amount text-xs font-black">{formatMoney(payerShares[payerIds.indexOf(member.id)] ?? 0, currency)}</span>}
                </label>
              );
            })}
          </div>
        </section>

        <section className="mt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold">{isTransfer ? "Paid to" : "Split between"}</h3>
            {!isTransfer && (
              <label className="flex items-center gap-2 text-xs font-semibold text-[#74776d]">
                <input type="checkbox" checked={customSharers} onChange={(event) => {
                  setCustomSharers(event.target.checked);
                  if (!event.target.checked) setSharerIds(group.members.map((member) => member.id));
                }} />
                Choose who shares
              </label>
            )}
          </div>
          {(customSharers || isTransfer) && (
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {group.members.map((member) => (
                <label key={member.id} className="accent-choice flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold">
                  <input type={isTransfer ? "radio" : "checkbox"} name={isTransfer ? "transfer-recipient" : undefined} checked={sharerIds.includes(member.id)} onChange={() => {
                    if (isTransfer) setSharerIds([member.id]);
                    else toggleId(sharerIds, member.id, setSharerIds);
                  }} />
                  {member.display_name}
                </label>
              ))}
            </div>
          )}
          {!isTransfer && <div className="mt-3 flex items-center gap-2">
            <label htmlFor="split-mode" className="text-xs font-bold text-[#74776d]">Split style</label>
            <select id="split-mode" value={splitMode} onChange={(event) => setSplitMode(event.target.value as SplitMode)} className="rounded-lg border border-[#dfe1da] px-3 py-2 text-sm font-semibold">
              <option value="equal">Equally</option>
              <option value="exact">Exact amounts</option>
              <option value="weight">Shares / weights</option>
            </select>
          </div>}
          {!isTransfer && splitMode !== "equal" && (
            <div className="mt-2 space-y-2">
              {sharerIds.map((memberId) => (
                <label key={memberId} className="flex items-center justify-between gap-3 rounded-xl bg-[#f7f8f5] px-3 py-2">
                  <span className="text-sm font-semibold">{group.members.find((member) => member.id === memberId)?.display_name}</span>
                  <input
                    aria-label={`${splitMode === "exact" ? "Amount" : "Weight"} for ${group.members.find((member) => member.id === memberId)?.display_name}`}
                    inputMode={splitMode === "exact" ? "decimal" : "numeric"}
                    value={splitValues[memberId] ?? (splitMode === "weight" ? "1" : "")}
                    onChange={(event) => setSplitValues({ ...splitValues, [memberId]: event.target.value })}
                    placeholder={splitMode === "exact" ? "0.00" : "1"}
                    className="money-amount w-32 rounded-lg border border-[#dfe1da] bg-[var(--surface-raised)] px-3 py-2 text-right text-sm outline-none focus:border-[var(--accent)]"
                  />
                </label>
              ))}
            </div>
          )}

          {!isTransfer && <div className="surface-muted mt-4 rounded-2xl p-4">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#777a70]">Live split preview</p>
              {totalMinor !== null && totalMinor > 0 && <p className="money-amount text-sm font-black">{formatMoney(totalMinor, currency)}</p>}
            </div>
            {!sharerIds.length ? (
              <p className="mt-3 text-sm font-semibold text-[#9b422e]">Choose at least one person to share this expense.</p>
            ) : preview instanceof Error ? (
              <p className="mt-3 text-sm font-semibold text-[#9b422e]">{preview.message}</p>
            ) : preview ? (
              <div className="mt-2 space-y-1">
                {sharerIds.map((memberId, index) => (
                  <div key={memberId} className="flex justify-between gap-3 py-1 text-sm">
                    <span className="font-semibold">{group.members.find((member) => member.id === memberId)?.display_name}</span>
                    <span className="money-amount font-black">{formatMoney(preview[index], currency)}</span>
                  </div>
                ))}
                {remainderCents > 0 && (
                  <p className="accent-ink border-t border-[#e1e3dc] pt-2 text-xs font-semibold">
                    {remainderCents} leftover {remainderCents === 1 ? "minor unit" : "minor units"} distributed in the listed order.
                  </p>
                )}
              </div>
            ) : <p className="mt-2 text-sm text-[#85887d]">Enter a total to preview the split.</p>}
          </div>}
        </section>

        <div className="mt-6 flex justify-end gap-3">
          <button type="button" onClick={onCancel} className="surface-panel rounded-full px-5 py-3 text-sm font-bold">Cancel</button>
          <button disabled={submitting || !group.members.length} className="accent-action rounded-full px-5 py-3 text-sm font-bold disabled:opacity-60">
            {submitting ? "Saving…" : transaction ? "Save changes" : "Save expense"}
          </button>
        </div>
      </form>
    </div>
  );
}
