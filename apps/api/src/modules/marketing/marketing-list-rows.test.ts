import assert from "node:assert/strict";
import test from "node:test";

import { checkRows } from "./marketing-list-rows.ts";

const row = (email = "", phone = "", name = "Asha") => ({ name, email, phone });

void test("addresses are lower case and numbers get their country code", () => {
  const phones = [
    "98765 43210",
    "098765-43210",
    "+91 98765 43211",
    "00447911123456",
    "+1 (415) 555-2671",
  ].map((phone) => checkRows([row("", phone)], "91")[0]!.person?.phoneNo);
  assert.deepEqual(phones, [
    "+919876543210",
    "+919876543210",
    "+919876543211",
    "+447911123456",
    "+14155552671",
  ]);
  const [checked] = checkRows(
    [row(" Asha@Example.COM ", "07911 123456")],
    "44",
  );
  assert.deepEqual(checked, {
    index: 0,
    person: {
      index: 0,
      name: "Asha",
      email: "asha@example.com",
      phoneNo: "+447911123456",
    },
    notes: [],
  });
});

void test("a row keeps its good half and says what is wrong with the other", () => {
  const [badPhone, badEmail, nothing, empty] = checkRows(
    [
      row("a@example.com", "9.87654E+11"),
      row("not an address", "9876543210"),
      row("nope", "12"),
      row(),
    ],
    "91",
  );
  assert.deepEqual(badPhone!.notes, ["bad_phone"]);
  assert.equal(badPhone!.person?.email, "a@example.com");
  assert.equal(badPhone!.person?.phoneNo, null);
  assert.deepEqual(badEmail!.notes, ["bad_email"]);
  assert.equal(badEmail!.person?.phoneNo, "+919876543210");
  assert.equal(nothing!.person, null);
  assert.deepEqual(nothing!.notes, ["bad_email", "bad_phone"]);
  assert.deepEqual(empty!.notes, ["no_contact"]);
});

void test("nobody is added twice", () => {
  const rows = checkRows(
    [
      row("a@example.com"),
      row("A@example.com"),
      row("a@example.com", "9876543210"),
      row("old@example.com"),
    ],
    "91",
    ["old@example.com"],
  );
  assert.deepEqual(
    rows.map((checked) => checked.notes),
    [[], ["duplicate"], [], ["duplicate"]],
  );
  // The same person with a number we did not have: only the number is new.
  assert.deepEqual(rows[2]!.person, {
    index: 2,
    name: "Asha",
    email: null,
    phoneNo: "+919876543210",
  });
});
