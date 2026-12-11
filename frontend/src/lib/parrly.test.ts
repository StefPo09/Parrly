import assert from "node:assert/strict";
import test from "node:test";

import {
  currencyFractionDigits,
  formatMoney,
  parseMoneyToMinorUnits,
} from "./parrly";

test("currency inputs use their respective minor-unit precision", () => {
  assert.equal(currencyFractionDigits("JPY"), 0);
  assert.equal(currencyFractionDigits("USD"), 2);
  assert.equal(currencyFractionDigits("KWD"), 3);
  assert.equal(currencyFractionDigits("CLF"), 4);
  assert.equal(parseMoneyToMinorUnits("120", "JPY"), 120);
  assert.equal(parseMoneyToMinorUnits("12.345", "KWD"), 12345);
  assert.equal(parseMoneyToMinorUnits("1.2345", "CLF"), 12345);
  assert.equal(parseMoneyToMinorUnits("12.3", "JPY"), null);
});

test("currency formatting supports currencies with nonstandard precision", () => {
  assert.equal(typeof formatMoney(12345, "KWD"), "string");
  assert.equal(typeof formatMoney(12345, "JPY"), "string");
});
