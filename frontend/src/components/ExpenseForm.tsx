"use client";

import { useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  equalSplit,
  exactSplit,
  percentageSplit,
  weightedSplit,
} from "@/core/splits";
import {
  currencyFractionDigits,
  formatMoneyDraft,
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

type SplitMode = "equal" | "exact" | "shares" | "percentage";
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
  const amount = (amountMinor / 10 ** currencyFractionDigits(currency)).toFixed(
    currencyFractionDigits(currency),
  );
  const decimalSeparator = new Intl.NumberFormat()
    .formatToParts(1.1)
    .find((part) => part.type === "decimal")?.value ?? ".";
  return decimalSeparator === "." ? amount : amount.replace(".", decimalSeparator);
}

export function ExpenseForm({ group, transaction, onCancel, onSaved }: ExpenseFormProps) {
  const isTransfer = transaction?.transaction_type === "transfer";
  const firstMemberId = group.members[0]?.id ?? "";
  const [description, setDescription] = useState(transaction?.description ?? "");
  const [category, setCategory] = useState<ParrlyCategory>(
    transaction?.category ?? (isTransfer ? "settlement" : "other"),
  );
  const [amount, setAmount] = useState(
    transaction ? formatMoneyDraft(amountInput(transaction.amount_minor, transaction.currency), transaction.currency) : "",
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
  const amountInputRef = useRef<HTMLInputElement>(null);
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
        const numericValue = Number(value);
        if (!value || !Number.isFinite(numericValue) || numericValue < 0) {
          throw new Error(`Enter a non-negative ${splitMode === "percentage" ? "percentage" : "share"} for every selected member.`);
        }
        return numericValue;
      });
      if (splitMode === "exact") return exactSplit(totalMinor, values);
      if (splitMode === "percentage") return percentageSplit(totalMinor, values);
      return weightedSplit(totalMinor, values);
    } catch (cause) {
      return cause instanceof Error ? cause : new Error("The split is invalid.");
    }
  }, [currency, sharerIds, splitMode, splitValues, totalMinor]);

  const payerShares = useMemo(() => {
    if (totalMinor === null || totalMinor <= 0 || payerIds.length === 0) return null;
    return equalSplit(totalMinor, payerIds.length);
  }, [payerIds.length, totalMinor]);
  const remainderUnits = splitMode === "equal" && totalMinor !== null && sharerIds.length > 0
    ? totalMinor % sharerIds.length
    : splitMode !== "exact" && totalMinor !== null && Array.isArray(preview) && sharerIds.length > 0
      ? (() => {
        const values = sharerIds.map((id) => Number(splitValues[id] ?? "0"));
        const totalValue = values.reduce((sum, value) => sum + value, 0);
        if (totalValue <= 0) return 0;
        const flooredTotal = values.reduce(
          (sum, value) => sum + Math.floor(totalMinor * (value / totalValue)),
          0,
        );
        return totalMinor - flooredTotal;
      })()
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

  function setSharersToEveryone() {
    const everyone = group.members.map((member) => member.id);
    setSharerIds(everyone);
    setCustomSharers(false);
    if (splitMode === "percentage") setEqualPercentages(everyone);
  }

  function setEqualPercentages(memberIds: string[]) {
    if (memberIds.length === 0) return;
    const base = Math.floor(10000 / memberIds.length) / 100;
    setSplitValues(Object.fromEntries(
      memberIds.map((id, index) => [
        id,
        String(index === memberIds.length - 1
          ? Number((100 - base * (memberIds.length - 1)).toFixed(2))
          : base),
      ]),
    ));
  }

  function toggleSharer(memberId: string) {
    const updated = sharerIds.includes(memberId)
      ? sharerIds.filter((id) => id !== memberId)
      : [...sharerIds, memberId];
    setSharerIds(updated);
    if (splitMode === "percentage" && updated.length > 0) {
      setEqualPercentages(updated);
    }
  }

  function toggleSubsetSelection() {
    setCustomSharers(true);
  }

  function chooseSplitMode(mode: SplitMode) {
    if (mode === splitMode) return;
    if (mode === "percentage") setEqualPercentages(sharerIds);
    if (mode === "shares") {
      setSplitValues(Object.fromEntries(sharerIds.map((memberId) => [memberId, "1"])));
    }
    if (mode === "exact") {
      setSplitValues(Object.fromEntries(sharerIds.map((memberId) => [memberId, ""])));
    }
    setSplitMode(mode);
  }

  function updateAmount(value: string, input: HTMLInputElement) {
    const cursor = input.selectionStart ?? value.length;
    const groupSeparator = new Intl.NumberFormat()
      .formatToParts(12345.6)
      .find((part) => part.type === "group")?.value ?? ",";
    const prefix = value.slice(0, cursor).replaceAll(groupSeparator, "");
    const formatted = formatMoneyDraft(value, currency);
    setAmount(formatted);
    requestAnimationFrame(() => {
      const current = amountInputRef.current;
      if (!current) return;
      let visibleCursor = 0;
      let characters = 0;
      while (visibleCursor < formatted.length && characters < prefix.length) {
        if (formatted[visibleCursor] !== ",") characters += 1;
        visibleCursor += 1;
      }
      current.setSelectionRange(visibleCursor, visibleCursor);
    });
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
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="expense-composer-title"
      onKeyDown={(event) => {
        if (event.key === "Escape") onCancel();
        if (event.key === "Tab") {
          const focusable = event.currentTarget.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
          );
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }
      }}
      className="fixed inset-0 z-50 flex items-stretch justify-center overflow-y-auto bg-[#17201dcc] p-0 sm:items-center sm:p-4 lg:justify-end"
    >
      <form onSubmit={submit} className="surface-panel my-auto flex min-h-full w-full max-w-[1060px] flex-col rounded-none p-5 sm:min-h-0 sm:max-h-[94dvh] sm:rounded-[26px] sm:p-7 lg:grid lg:grid-rows-[auto_auto_minmax(0,1fr)_auto] lg:overflow-hidden">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#85887d]">
              {transaction ? `Edit ${isTransfer ? "payment" : "expense"}` : "New expense"}
            </p>
            <h2 id="expense-composer-title" className="mt-1 text-2xl font-black tracking-[-0.04em]">{transaction ? "Update the details" : "Add to the group"}</h2>
          </div>
          <button type="button" onClick={onCancel} aria-label="Close expense form" className="surface-muted grid h-9 w-9 place-items-center rounded-full text-lg font-bold text-[#65685e]">×</button>
        </div>

        {error && <p role="alert" className="mt-4 rounded-xl bg-[#fff0ec] px-4 py-3 text-sm font-semibold text-[#9b422e]">{error}</p>}

        <div className="mt-5 grid gap-6 lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_minmax(360px,.9fr)]">
        <div className="space-y-4 lg:overflow-y-auto lg:pr-2">
        <label htmlFor="expense-description" className="block text-sm font-bold">What was it for?</label>
        <input id="expense-description" required maxLength={160} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Dinner, groceries, tickets…" className="mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 outline-none focus:border-[var(--accent)]" />

        {!isTransfer && (
          <>
            <label htmlFor="expense-category" className="block text-sm font-bold">Category</label>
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
        <div className="relative mt-2">
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-sm font-bold text-[#85887d]">{currency}</span>
          <input
            ref={amountInputRef}
            id="expense-amount"
            autoFocus
            required
            inputMode="decimal"
            value={amount}
            onChange={(event) => updateAmount(event.target.value, event.currentTarget)}
            placeholder={currencyFractionDigits(currency) === 0 ? "0" : "0.00"}
            className="money-amount w-full rounded-xl border border-[#dfe1da] py-3 pl-16 pr-4 text-2xl font-black outline-none focus:border-[var(--accent)]"
          />
        </div>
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

        </div>
        <div className="space-y-4 lg:min-h-0 lg:overflow-y-auto lg:pl-2">
        <section className="mt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold">{isTransfer ? "Paid to" : "Split between"}</h3>
            {!isTransfer && <span className="text-xs text-[#85887d]">{sharerIds.length} selected</span>}
          </div>
          {!isTransfer && (
            <div className="mt-3 flex gap-2" aria-label="Sharer selection">
              <button type="button" aria-pressed={!customSharers} onClick={setSharersToEveryone} className={`min-h-11 flex-1 rounded-xl border px-3 text-sm font-bold ${!customSharers ? "accent-soft border-[var(--accent)]" : "surface-panel"}`}>
                Everyone
              </button>
              <button type="button" aria-pressed={customSharers} onClick={toggleSubsetSelection} className={`min-h-11 flex-1 rounded-xl border px-3 text-sm font-bold ${customSharers ? "accent-soft border-[var(--accent)]" : "surface-panel"}`}>
                Select subset
              </button>
            </div>
          )}
          {(customSharers || isTransfer) && (
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {group.members.map((member) => (
                <label key={member.id} className="accent-choice flex min-h-11 cursor-pointer items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold">
                  <input type={isTransfer ? "radio" : "checkbox"} name={isTransfer ? "transfer-recipient" : undefined} checked={sharerIds.includes(member.id)} onChange={() => {
                    if (isTransfer) setSharerIds([member.id]);
                    else toggleSharer(member.id);
                  }} />
                  {member.display_name}
                </label>
              ))}
            </div>
          )}
          {!isTransfer && <div className="mt-3 flex items-center gap-2">
            <div className="grid w-full grid-cols-4 rounded-xl border border-[#dfe1da] bg-[#f4f4f2] p-1" role="group" aria-label="Split mode">
              {([
                ["equal", "Equal"],
                ["exact", "Exact"],
                ["shares", "Shares"],
                ["percentage", "%"],
              ] as const).map(([mode, label]) => (
                <button
                  key={mode}
                  id={`split-mode-${mode}`}
                  type="button"
                  aria-pressed={splitMode === mode}
                  onClick={() => chooseSplitMode(mode)}
                  className={`min-h-11 rounded-lg px-2 text-xs font-bold sm:text-sm ${splitMode === mode ? "surface-panel text-[var(--accent)]" : "text-[#686b70]"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>}
          {!isTransfer && (splitMode === "shares" || splitMode === "percentage") && (
            <p className="mt-2 text-xs text-[#85887d]">
              {splitMode === "shares"
                ? "Relative shares: a couple can count as 2, a solo member as 1."
                : "Set each member's percentage; all percentages must total 100%."}
            </p>
          )}
          {!isTransfer && splitMode !== "equal" && (
            <div className="mt-2 space-y-2">
              {sharerIds.map((memberId) => (
                <label key={memberId} className="flex items-center justify-between gap-3 rounded-xl bg-[#f7f8f5] px-3 py-2">
                  <span className="text-sm font-semibold">{group.members.find((member) => member.id === memberId)?.display_name}</span>
                  <input
                    aria-label={`${splitMode === "exact" ? "Amount" : splitMode === "percentage" ? "Percentage" : "Shares"} for ${group.members.find((member) => member.id === memberId)?.display_name}`}
                    inputMode="decimal"
                    value={splitValues[memberId] ?? (splitMode === "shares" ? "1" : "")}
                    onChange={(event) => setSplitValues({ ...splitValues, [memberId]: event.target.value })}
                    placeholder={splitMode === "exact" ? "0.00" : splitMode === "percentage" ? "0" : "1"}
                    className="money-amount w-32 rounded-lg border border-[#dfe1da] bg-[var(--surface-raised)] px-3 py-2 text-right text-sm outline-none focus:border-[var(--accent)]"
                  />
                  {splitMode === "percentage" && <span className="text-sm font-bold text-[#85887d]">%</span>}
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
                {remainderUnits > 0 && (
                  <p className="accent-ink border-t border-[#e1e3dc] pt-2 text-xs font-semibold">
                    {remainderUnits} leftover {remainderUnits === 1 ? "minor unit" : "minor units"} {splitMode === "equal" ? "distributed in the listed order." : "assigned by largest fractional share."}
                  </p>
                )}
              </div>
            ) : <p className="mt-2 text-sm text-[#85887d]">Enter a total to preview the split.</p>}
          </div>}
        </section>

        </div>
        </div>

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
