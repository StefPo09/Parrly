import assert from "node:assert/strict";
import test from "node:test";

import {
  computeNetBalances,
  getSuggestedSettlements,
  simplifyDebts,
  type SharedExpense,
} from "./settle";

function assertZeroSum(balances: Record<string, number>): void {
  assert.equal(Object.values(balances).reduce((total, balance) => total + balance, 0), 0);
}

test("settles an uneven 100-minor-unit split between three members", () => {
  const expense: SharedExpense = {
    payments: [{ memberId: "alex", amount: 100 }],
    fairShares: [
      { memberId: "alex", amount: 34 },
      { memberId: "blair", amount: 33 },
      { memberId: "casey", amount: 33 },
    ],
  };

  const balances = computeNetBalances(["alex", "blair", "casey"], [expense]);
  assert.deepEqual(balances, { alex: 66, blair: -33, casey: -33 });
  assertZeroSum(balances);
  assert.deepEqual(simplifyDebts(balances), [
    { fromMemberId: "blair", toMemberId: "alex", amount: 33 },
    { fromMemberId: "casey", toMemberId: "alex", amount: 33 },
  ]);
});

test("accounts for multiple payers on one expense", () => {
  const expense: SharedExpense = {
    payments: [
      { memberId: "alex", amount: 60 },
      { memberId: "blair", amount: 40 },
    ],
    fairShares: [
      { memberId: "alex", amount: 25 },
      { memberId: "blair", amount: 25 },
      { memberId: "casey", amount: 50 },
    ],
  };

  const balances = computeNetBalances(["alex", "blair", "casey"], [expense]);
  assert.deepEqual(balances, { alex: 35, blair: 15, casey: -50 });
  assertZeroSum(balances);
  assert.deepEqual(simplifyDebts(balances), [
    { fromMemberId: "casey", toMemberId: "alex", amount: 35 },
    { fromMemberId: "casey", toMemberId: "blair", amount: 15 },
  ]);
});

test("supports partial participation across expenses", () => {
  const expenses: SharedExpense[] = [
    {
      payments: [{ memberId: "alex", amount: 120 }],
      fairShares: [
        { memberId: "alex", amount: 40 },
        { memberId: "blair", amount: 40 },
        { memberId: "casey", amount: 40 },
      ],
    },
    {
      payments: [{ memberId: "casey", amount: 60 }],
      fairShares: [
        { memberId: "casey", amount: 20 },
        { memberId: "devon", amount: 40 },
      ],
    },
  ];

  const balances = computeNetBalances(["alex", "blair", "casey", "devon"], expenses);
  assert.deepEqual(balances, { alex: 80, blair: -40, casey: 0, devon: -40 });
  assertZeroSum(balances);
  assert.deepEqual(simplifyDebts(balances), [
    { fromMemberId: "blair", toMemberId: "alex", amount: 40 },
    { fromMemberId: "devon", toMemberId: "alex", amount: 40 },
  ]);
});

test("keeps balances zero-sum after recorded settlements", () => {
  const expenses: SharedExpense[] = [
    {
      payments: [{ memberId: "alex", amount: 900 }],
      fairShares: [
        { memberId: "alex", amount: 300 },
        { memberId: "blair", amount: 300 },
        { memberId: "casey", amount: 300 },
      ],
    },
  ];
  const balances = computeNetBalances(
    ["alex", "blair", "casey"],
    expenses,
    [{ fromMemberId: "blair", toMemberId: "alex", amount: 100 }],
  );

  assert.deepEqual(balances, { alex: 500, blair: -200, casey: -300 });
  assertZeroSum(balances);
});

test("returns no suggested transfers for an already-settled group", () => {
  const expenses: SharedExpense[] = [
    {
      payments: [{ memberId: "alex", amount: 1000 }],
      fairShares: [
        { memberId: "alex", amount: 500 },
        { memberId: "blair", amount: 500 },
      ],
    },
  ];
  const settlements = [{ fromMemberId: "blair", toMemberId: "alex", amount: 500 }];

  const balances = computeNetBalances(["alex", "blair"], expenses, settlements);
  assert.deepEqual(balances, { alex: 0, blair: 0 });
  assertZeroSum(balances);
  assert.deepEqual(getSuggestedSettlements(["alex", "blair"], expenses, settlements), []);
});
