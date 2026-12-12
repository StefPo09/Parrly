"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import {
  currencyFractionDigits,
  formatMoney,
  parseMoneyToMinorUnits,
  parrlyApi,
  type ParrlyGroup,
} from "@/lib/parrly";
import { OfflineQueuedError } from "@/lib/offlineQueue";

type SettlementFormProps = {
  group: ParrlyGroup;
  initialPayment?: {
    fromMemberId: string;
    toMemberId: string;
    amountMinor: number;
  };
  onCancel: () => void;
  onSaved: () => Promise<void>;
};

function amountInputFromMinor(amountMinor: number, currency: string): string {
  const digits = currencyFractionDigits(currency);
  const factor = 10 ** digits;
  const whole = Math.floor(amountMinor / factor);
  if (digits === 0) return String(whole);
  const fraction = String(amountMinor % factor).padStart(digits, "0");
  return `${whole}.${fraction}`;
}

export function SettlementForm({ group, initialPayment, onCancel, onSaved }: SettlementFormProps) {
  const [fromMemberId, setFromMemberId] = useState(initialPayment?.fromMemberId ?? group.members[0]?.id ?? "");
  const [toMemberId, setToMemberId] = useState(initialPayment?.toMemberId ?? group.members[1]?.id ?? "");
  const [amount, setAmount] = useState(initialPayment ? amountInputFromMinor(initialPayment.amountMinor, group.base_currency) : "");
  const [description, setDescription] = useState(initialPayment ? "Suggested settlement" : "Payment");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const amountMinor = parseMoneyToMinorUnits(amount, group.base_currency);
    if (amountMinor === null || amountMinor <= 0) {
      setError("Enter a positive payment amount.");
      return;
    }
    if (!fromMemberId || !toMemberId || fromMemberId === toMemberId) {
      setError("Choose two different members.");
      return;
    }

    setSaving(true);
    try {
      await parrlyApi.createTransaction(group.id, {
        transaction_type: "transfer",
        description,
        category: "settlement",
        amount_minor: amountMinor,
        currency: group.base_currency,
        exchange_rate_snapshot: "1",
        exchange_rate_override: false,
        payer_allocations: { [fromMemberId]: amountMinor },
        share_allocations: { [toMemberId]: amountMinor },
      });
      await onSaved();
    } catch (cause) {
      if (cause instanceof OfflineQueuedError) {
        onCancel();
        return;
      }
      setError(cause instanceof Error ? cause.message : "Unable to record this payment.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settlement-dialog-title"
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
      className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-[#17201dcc] p-4"
    >
      <form onSubmit={submit} className="surface-panel my-auto w-full max-w-[480px] rounded-[26px] p-6 sm:p-7">
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#85887d]">Settlement</p>
        <h2 id="settlement-dialog-title" className="mt-1 text-2xl font-black tracking-[-0.04em]">
          {initialPayment ? "Confirm suggested settlement" : "Record a payment"}
        </h2>
        {initialPayment && (
          <p className="mt-2 text-sm text-[#777a70]">
            {group.members.find((member) => member.id === initialPayment.fromMemberId)?.display_name}
            {" pays "}
            {group.members.find((member) => member.id === initialPayment.toMemberId)?.display_name}
            {" · "}
            <span className="money-amount font-bold">
              {formatMoney(initialPayment.amountMinor, group.base_currency)}
            </span>
          </p>
        )}
        {error && <p role="alert" className="mt-4 rounded-xl bg-[#fff0ec] px-4 py-3 text-sm font-semibold text-[#9b422e]">{error}</p>}

        <label htmlFor="payment-from" className="mt-5 block text-sm font-bold">Who paid?</label>
        <select id="payment-from" value={fromMemberId} onChange={(event) => {
          setFromMemberId(event.target.value);
          if (event.target.value === toMemberId) {
            setToMemberId(group.members.find((member) => member.id !== event.target.value)?.id ?? "");
          }
        }} className="mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3">
          {group.members.map((member) => <option key={member.id} value={member.id}>{member.display_name}</option>)}
        </select>

        <label htmlFor="payment-to" className="mt-4 block text-sm font-bold">Who received it?</label>
        <select id="payment-to" value={toMemberId} onChange={(event) => setToMemberId(event.target.value)} className="mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3">
          {group.members.filter((member) => member.id !== fromMemberId).map((member) => <option key={member.id} value={member.id}>{member.display_name}</option>)}
        </select>

        <label htmlFor="payment-description" className="mt-4 block text-sm font-bold">Note</label>
        <input id="payment-description" required maxLength={160} value={description} onChange={(event) => setDescription(event.target.value)} className="mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 outline-none focus:border-[var(--accent)]" />

        <label htmlFor="payment-amount" className="mt-4 block text-sm font-bold">Amount · {group.base_currency}</label>
        <input id="payment-amount" autoFocus required inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" className="money-amount mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 text-xl font-black outline-none focus:border-[var(--accent)]" />
        <p className="mt-2 text-xs text-[#85887d]">This payment will update balances by <span className="money-amount">{amount && parseMoneyToMinorUnits(amount, group.base_currency) ? formatMoney(parseMoneyToMinorUnits(amount, group.base_currency) ?? 0, group.base_currency) : "the entered amount"}</span>.</p>

        <div className="mt-6 flex justify-end gap-3">
          <button type="button" onClick={onCancel} className="surface-panel rounded-full px-5 py-3 text-sm font-bold">Cancel</button>
          <button disabled={saving || group.members.length < 2} className="accent-action rounded-full px-5 py-3 text-sm font-bold disabled:opacity-50">{saving ? "Saving…" : "Record payment"}</button>
        </div>
      </form>
    </div>
  );
}
