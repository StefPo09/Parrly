import assert from "node:assert/strict";
import test from "node:test";

import {
  SplitValidationError,
  equalSplit,
  exactSplit,
  percentageSplit,
  splitExpense,
  splitExpenseInputSchema,
  weightedSplit,
} from "./splits";

test("valid split inputs parse and allocate the exact transaction amount", () => {
  assert.deepEqual(equalSplit(100, 3), [34, 33, 33]);
  assert.deepEqual(exactSplit(100, [25, 25, 50]), [25, 25, 50]);
  assert.deepEqual(weightedSplit(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(percentageSplit(100, [33.3, 33.3, 33.4]), [33, 33, 34]);
});

test("rejects negative totals and exact shares", () => {
  assert.throws(() => equalSplit(-1, 2), SplitValidationError);
  assert.throws(() => exactSplit(100, [101, -1]), SplitValidationError);
  assert.throws(() => splitExpense(-100, "percentage", [100]), SplitValidationError);
});

test("rejects percentages that do not sum exactly to 100", () => {
  assert.equal(
    splitExpenseInputSchema.safeParse({
      totalMinorUnits: 100,
      mode: "percentage",
      values: [40, 40],
    }).success,
    false,
  );
  assert.throws(
    () => percentageSplit(100, [40, 40]),
    /Percentages must add up to 100/,
  );
});

test("rejects empty sharer lists and zero-total weights", () => {
  assert.equal(
    splitExpenseInputSchema.safeParse({
      totalMinorUnits: 100,
      mode: "exact",
      values: [],
    }).success,
    false,
  );
  assert.throws(() => weightedSplit(100, []), /At least one sharer is required/);
  assert.throws(() => weightedSplit(100, [0, 0]), /positive total/);
});

test("splitExpense validates before dispatching to a split implementation", () => {
  assert.deepEqual(splitExpense(100, "equal", [0, 0, 0]), [34, 33, 33]);
  assert.throws(() => splitExpense(100, "equal", []), SplitValidationError);
  assert.throws(() => splitExpense(100, "percentage", [100, -1]), SplitValidationError);
});
