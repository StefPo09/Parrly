import assert from "node:assert/strict";
import test from "node:test";

import type { ParrlyGroup, ParrlyTransaction } from "./parrly";
import {
  spendingByCategory,
  spendingByMember,
  spendingOverRecentDays,
  transactionBaseAmount,
} from "./groupReports";

function fixture(): ParrlyGroup {
  const transaction = (
    overrides: Partial<ParrlyTransaction>,
  ): ParrlyTransaction => ({
    id: "expense-1",
    transaction_type: "expense",
    description: "Coffee",
    category: "food",
    amount_minor: 500,
    currency: "USD",
    exchange_rate_snapshot: "1",
    exchange_rate_override: false,
    occurred_at: "2026-12-12T10:00:00+02:00",
    created_at: "2026-12-12T10:00:00+02:00",
    payer_allocations: [{ member_id: "member-a", amount_minor: 500 }],
    share_allocations: [
      { member_id: "member-a", amount_minor: 250 },
      { member_id: "member-b", amount_minor: 250 },
    ],
    ...overrides,
  });
  return {
    id: "group",
    name: "Trip",
    base_currency: "EUR",
    accent_color: "forest",
    archived: false,
    share_token: "token",
    members: [
      { id: "member-a", display_name: "Alex", claimed: false, joined_via: "manual" },
      { id: "member-b", display_name: "Blair", claimed: false, joined_via: "manual" },
    ],
    checklist_items: [],
    notes: [],
    transactions: [
      transaction({ id: "expense-1", exchange_rate_snapshot: "0.9" }),
      transaction({
        id: "expense-2",
        description: "Taxi",
        category: "transport",
        amount_minor: 1000,
        occurred_at: "2026-12-11T09:00:00+02:00",
        exchange_rate_snapshot: "0.9",
        share_allocations: [
          { member_id: "member-a", amount_minor: 500 },
          { member_id: "member-b", amount_minor: 500 },
        ],
      }),
      transaction({
        id: "transfer",
        transaction_type: "transfer",
        category: "settlement",
        description: "Payment",
        amount_minor: 500,
        occurred_at: "2026-12-12T11:00:00+02:00",
      }),
    ],
    balances: [],
    suggested_settlements: [],
    total_spent_minor: 1500,
  };
}

test("reports convert original transaction currencies into the group base currency", () => {
  assert.equal(transactionBaseAmount(500, "USD", "0.9", "EUR"), 450);
  const group = fixture();
  assert.deepEqual(spendingByCategory(group), [
    { category: "transport", amountMinor: 900 },
    { category: "food", amountMinor: 450 },
  ]);
  assert.deepEqual(spendingByMember(group), [
    { memberId: "member-a", amountMinor: 675 },
    { memberId: "member-b", amountMinor: 675 },
  ]);
});

test("recent daily report includes empty dates and excludes settlements", () => {
  const group = fixture();
  assert.deepEqual(
    spendingOverRecentDays(group, 3, new Date(2026, 11, 12)).map((day) => day.amountMinor),
    [0, 900, 450],
  );
});
