import assert from "node:assert/strict";
import test from "node:test";

import {
  currencyFractionDigits,
  formatMoneyDraft,
  formatMoney,
  parseMoneyToMinorUnits,
} from "./parrly";

test("currency inputs use their respective minor-unit precision", () => {
  const separators = new Intl.NumberFormat().formatToParts(12345.6);
  const group = separators.find((part) => part.type === "group")?.value ?? ",";
  const decimal = separators.find((part) => part.type === "decimal")?.value ?? ".";
  assert.equal(currencyFractionDigits("JPY"), 0);
  assert.equal(currencyFractionDigits("USD"), 2);
  assert.equal(currencyFractionDigits("KWD"), 3);
  assert.equal(currencyFractionDigits("CLF"), 4);
  assert.equal(parseMoneyToMinorUnits("120", "JPY"), 120);
  assert.equal(parseMoneyToMinorUnits("12.345", "KWD"), 12345);
  assert.equal(parseMoneyToMinorUnits("1.2345", "CLF"), 12345);
  assert.equal(parseMoneyToMinorUnits("12.3", "JPY"), null);
  assert.equal(parseMoneyToMinorUnits(`1${group}234${decimal}56`, "USD"), 123456);
  assert.equal(parseMoneyToMinorUnits(`12${group}34${decimal}56`, "USD"), null);
});

test("money drafts group digits while preserving decimal entry", () => {
  const separators = new Intl.NumberFormat().formatToParts(12345.6);
  const group = separators.find((part) => part.type === "group")?.value ?? ",";
  const decimal = separators.find((part) => part.type === "decimal")?.value ?? ".";
  assert.equal(formatMoneyDraft(`12345${decimal}6`, "USD"), `12${group}345${decimal}6`);
  assert.equal(
    formatMoneyDraft(`1${group}234${decimal}567`, "USD"),
    `1${group}234${decimal}56`,
  );
  assert.equal(formatMoneyDraft("1234", "JPY"), `1${group}234`);
});

test("currency formatting supports currencies with nonstandard precision", () => {
  assert.equal(typeof formatMoney(12345, "KWD"), "string");
  assert.equal(typeof formatMoney(12345, "JPY"), "string");
});
