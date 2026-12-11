import assert from "node:assert/strict";
import test from "node:test";

import type { ParrlyGroup, ParrlyTransaction } from "./parrly";
import { escapeCsvCell, transactionsToCsv } from "./csvExport";

function groupFixture(): ParrlyGroup {
  const transaction: ParrlyTransaction = {
    id: "expense",
    transaction_type: "expense",
    description: "=HYPERLINK(\"https://example.test\")",
    category: "food",
    amount_minor: 500,
    currency: "USD",
    exchange_rate_snapshot: "0.9",
    exchange_rate_override: true,
    occurred_at: "2026-12-12T10:00:00+02:00",
    created_at: "2026-12-12T10:00:00+02:00",
    payer_allocations: [{ member_id: "member", amount_minor: 500 }],
    share_allocations: [{ member_id: "member", amount_minor: 500 }],
  };
  return {
    id: "group",
    name: "Trip",
    base_currency: "EUR",
    accent_color: "forest",
    archived: false,
    share_token: "token",
    members: [{
      id: "member",
      display_name: "Alex",
      claimed: false,
      joined_via: "manual",
    }],
    checklist_items: [],
    notes: [],
    transactions: [transaction],
    balances: [],
    suggested_settlements: [],
    total_spent_minor: 500,
  };
}

test("CSV export escapes formulas and includes expense and FX details", () => {
  const csv = transactionsToCsv(groupFixture());
  assert.match(csv, /"'=HYPERLINK\(""https:\/\/example\.test""\)","USD"/);
  assert.match(csv, /"USD","5\.00","EUR","4\.50","0\.9","Yes"/);
  assert.equal(escapeCsvCell("ordinary, text"), '"ordinary, text"');
  assert.equal(escapeCsvCell(" @danger"), `"' @danger"`);
});

test("CSV export uses stable chronological ordering and quotes embedded newlines", () => {
  const group = groupFixture();
  group.transactions.push({
    ...group.transactions[0],
    id: "earlier",
    description: "Taxi,\nlate night",
    occurred_at: "2026-12-11T22:00:00+02:00",
  });
  const csv = transactionsToCsv(group);
  assert.ok(csv.indexOf('"Taxi,\nlate night"') < csv.indexOf("'=HYPERLINK"));
});
