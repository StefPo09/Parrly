"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import {
  formatMoney,
  parseMoneyToMinorUnits,
  parrlyApi,
  type ParrlyGroup,
} from "@/lib/parrly";
import { OfflineQueuedError } from "@/lib/offlineQueue";

type SettlementFormProps = {
  group: ParrlyGroup;
  onCancel: () => void;
  onSaved: () => Promise<void>;
};

export function SettlementForm({ group, onCancel, onSaved }: SettlementFormProps) {
  const [fromMemberId, setFromMemberId] = useState(group.members[0]?.id ?? "");
  const [toMemberId, setToMemberId] = useState(group.members[1]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("Payment");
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
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-[#17201dcc] p-4">
      <form onSubmit={submit} className="my-auto w-full max-w-[480px] rounded-[26px] bg-white p-6 shadow-2xl sm:p-7">
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#85887d]">Settlement</p>
        <h2 className="mt-1 text-2xl font-black tracking-[-0.04em]">Record a payment</h2>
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
        <input id="payment-description" required maxLength={160} value={description} onChange={(event) => setDescription(event.target.value)} className="mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 outline-none focus:border-[#235c52]" />

        <label htmlFor="payment-amount" className="mt-4 block text-sm font-bold">Amount · {group.base_currency}</label>
        <input id="payment-amount" required inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" className="money-amount mt-2 w-full rounded-xl border border-[#dfe1da] px-4 py-3 text-xl font-black outline-none focus:border-[#235c52]" />
        <p className="mt-2 text-xs text-[#85887d]">This payment will update balances by <span className="money-amount">{amount && parseMoneyToMinorUnits(amount, group.base_currency) ? formatMoney(parseMoneyToMinorUnits(amount, group.base_currency) ?? 0, group.base_currency) : "the entered amount"}</span>.</p>

        <div className="mt-6 flex justify-end gap-3">
          <button type="button" onClick={onCancel} className="rounded-full border border-[#dfe1da] px-5 py-3 text-sm font-bold">Cancel</button>
          <button disabled={saving || group.members.length < 2} className="rounded-full bg-[#235c52] px-5 py-3 text-sm font-bold text-white disabled:opacity-50">{saving ? "Saving…" : "Record payment"}</button>
        </div>
      </form>
    </div>
  );
}
