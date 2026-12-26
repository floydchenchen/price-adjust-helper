import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseOffers } from "../src/parse-offers.js";
import { findAdjustments, toISODate } from "../src/match.js";

const page = readFileSync(new URL("./fixtures/savings-page.txt", import.meta.url), "utf8");

test("parses validity dates", () => {
  const r = parseOffers(page);
  assert.equal(r.validFrom, "2026-12-21");
  assert.equal(r.validTo, "2027-01-18");
});

test("parses both price formats, channels and multi-item offers", () => {
  const { offers } = parseOffers(page);
  const by = Object.fromEntries(offers.map((o) => [o.itemNumbers[0], o]));
  assert.deepEqual([by["2014371"].discount, by["2014371"].price, by["2014371"].channel], [5, 9.99, "both"]);
  assert.equal(by["6264351"].discount, 150);
  assert.equal(by["6264351"].title, "Dyson V10 Konical Cordless Stick Vacuum with Car Cleaning Kit");
  assert.equal(by["1203848"].channel, "warehouse");
  assert.equal(by["1203848"].discount, 4);
  assert.deepEqual(by["4054210"].itemNumbers, ["4054210", "4054220", "4054232", "4054238"]);
  assert.equal(by["4054210"].channel, "online");
  // "Save $190 - $1,900" range with no item number is skipped
  assert.ok(!offers.some((o) => o.title.includes("Whirlpool")));
  assert.equal(offers.length, 7);
});

test("name is not the size line; size line is kept in the title", () => {
  const { offers } = parseOffers(page);
  const t = offers.find((o) => o.itemNumbers[0] === "1812167");
  assert.equal(t.name, "Qunol Extra Strength Turmeric");
  assert.equal(t.title, "Qunol Extra Strength Turmeric, 1500 mg, 220 ct");
  assert.equal(t.discount, 10);
  // Category header ("Appliances") must not leak into the name.
  assert.equal(offers.find((o) => o.itemNumbers[0] === "6264351").name, "Dyson V10 Konical Cordless Stick Vacuum with Car Cleaning Kit");
});

test("photo matches by product name even when the title has a size line", async () => {
  const { attachImages } = await import("../src/parse-offers.js");
  const r = attachImages(parseOffers(page), [{ alt: "Qunol Extra Strength Turmeric", src: "https://x/q.avif" }]);
  assert.equal(r.offers.find((o) => o.itemNumbers[0] === "1812167").image, "https://x/q.avif");
});

test("attaches product photos by title", async () => {
  const { attachImages } = await import("../src/parse-offers.js");
  const r = attachImages(parseOffers(page), [
    { alt: "Dyson V10 Konical Cordless Stick Vacuum with Car Cleaning Kit", src: "https://gdx-assets.costco.com/dyson.avif" },
  ]);
  assert.equal(r.offers.find((o) => o.itemNumbers[0] === "6264351").image, "https://gdx-assets.costco.com/dyson.avif");
  assert.equal(r.offers.find((o) => o.itemNumbers[0] === "2014371").image, null);
});

test("toISODate handles both formats", () => {
  assert.equal(toISODate("12/05/2026"), "2026-12-05");
  assert.equal(toISODate("2026-12-05T13:22:00"), "2026-12-05");
});

const offerSet = parseOffers(page);
const receipts = [
  {
    transactionDate: "2026-12-05",
    transactionBarcode: "R1",
    warehouseName: "WALTHAM",
    itemArray: [
      { itemNumber: "6264351", itemDescription01: "DYSON V10", unit: 1, amount: 399.99 }, // full price -> $150
      { itemNumber: "1203848", itemDescription01: "KS PAPER TWL", unit: 2, amount: 47.98 }, // 2 x $4 -> $8
      { itemNumber: "4054210", itemDescription01: "ONLINE ONLY", unit: 1, amount: 59.99 }, // online-only offer -> skip
      { itemNumber: "9999999", itemDescription01: "BANANAS", unit: 1, amount: 1.99 }, // no offer
    ],
  },
  {
    transactionDate: "2026-12-21",
    transactionBarcode: "R2",
    itemArray: [
      { itemNumber: "2014371", itemDescription01: "MONDETTA PANT", unit: 1, amount: 14.99 },
      { itemNumber: "366123", itemDescription01: "/2014371", unit: -1, amount: -5 }, // coupon applied -> skip
      { itemNumber: "2029485", itemDescription01: "DICKIES PANT", unit: 1, amount: 24.99 }, // during promo, coupon missed
    ],
  },
  {
    transactionDate: "2026-11-10", // 41 days ago -> outside 30-day window
    transactionBarcode: "R3",
    itemArray: [{ itemNumber: "2014384", itemDescription01: "SPYDER ZIP", unit: 1, amount: 18.99 }],
  },
  {
    transactionDate: "2026-12-10",
    transactionBarcode: "R4",
    itemArray: [{ itemNumber: "2014384", itemDescription01: "SPYDER ZIP", unit: -1, amount: -18.99 }], // return
  },
];

test("finds the right adjustments", () => {
  const m = findAdjustments(receipts, offerSet, "2026-12-21");
  const by = Object.fromEntries(m.map((x) => [x.itemNumber, x]));
  assert.deepEqual(Object.keys(by).sort(), ["1203848", "2029485", "6264351"]);
  assert.equal(by["6264351"].refund, 150);
  assert.equal(by["6264351"].deadline, "2027-01-04");
  assert.equal(by["6264351"].daysLeft, 14);
  assert.equal(by["1203848"].refund, 8);
  assert.equal(by["2029485"].missedAtRegister, true);
  assert.equal(by["6264351"].missedAtRegister, false);
});

test("deadline never goes past the end of the promotion", () => {
  const m = findAdjustments(receipts, offerSet, "2026-12-21");
  const dickies = m.find((x) => x.itemNumber === "2029485");
  assert.equal(dickies.deadline, "2027-01-18"); // 12/21 + 30 = 1/20, capped at 1/18
});

test("nothing when the promotion is not running", () => {
  assert.equal(findAdjustments(receipts, offerSet, "2027-01-25").length, 0);
});

test("refund never exceeds what was paid", () => {
  const m = findAdjustments(
    [{ transactionDate: "2026-12-20", itemArray: [{ itemNumber: "6264351", itemDescription01: "X", unit: 1, amount: 100 }] }],
    offerSet,
    "2026-12-21"
  );
  assert.equal(m[0].refund, 100);
});

// ---------- v1.1: older purchases ("return & rebuy") ----------

test("older than 30 days becomes a 'rebuy' when history is longer", () => {
  const older = [
    {
      transactionDate: "2026-08-15",
      transactionBarcode: "R9",
      itemArray: [{ itemNumber: "6264351", itemDescription01: "DYSON V10", unit: 1, amount: 449.99 }],
    },
  ];
  const m = findAdjustments([...receipts, ...older], offerSet, "2026-12-21", { historyDays: 365 });
  const dyson = m.filter((x) => x.itemNumber === "6264351");
  assert.deepEqual(dyson.map((x) => x.type).sort(), ["adjust", "rebuy"]);
  const rebuy = dyson.find((x) => x.type === "rebuy");
  assert.equal(rebuy.refund, 150);
  assert.equal(rebuy.deadline, "2027-01-18"); // promotion end, not purchase + 30
  assert.equal(rebuy.ageDays, 128);
  // adjust items are listed before rebuy items
  assert.equal(m[m.length - 1].type, "rebuy");
});

test("an item returned after it was bought is not suggested", () => {
  // R3 bought SPYDER ZIP on 11/10, R4 returned it on 12/10
  const m = findAdjustments(receipts, offerSet, "2026-12-21", { historyDays: 365 });
  assert.ok(!m.some((x) => x.itemNumber === "2014384"));
});

test("purchases older than the history window are ignored", () => {
  const old = [{ transactionDate: "2025-06-01", itemArray: [{ itemNumber: "6264351", itemDescription01: "X", unit: 1, amount: 400 }] }];
  assert.equal(findAdjustments(old, offerSet, "2026-12-21", { historyDays: 365 }).length, 0);
  assert.equal(findAdjustments(old, offerSet, "2026-12-21", { historyDays: 730 }).length, 1);
});

test("history shorter than 30 days still covers the 30-day adjustment window", () => {
  const m = findAdjustments(receipts, offerSet, "2026-12-21", { historyDays: 10 });
  assert.ok(m.some((x) => x.itemNumber === "1203848")); // R1, bought 12/05
});

test("an item that was already price-adjusted is not suggested again (real receipt shape)", () => {
  // Shape seen on a real account: the adjustment is its own receipt with only a coupon line.
  const bought = { transactionDate: "2026-12-01", transactionBarcode: "B1", itemArray: [{ itemNumber: "1812167", itemDescription01: "1500TURM220", unit: 1, amount: 39.99 }] };
  const adjustment = { transactionDate: "2026-12-22", transactionBarcode: "B2", total: -10.63, itemArray: [{ itemNumber: "405505", itemDescription01: "/1812167", unit: -1, amount: -10 }] };
  const page = readFileSync(new URL("./fixtures/savings-page.txt", import.meta.url), "utf8");
  const offers = parseOffers(page);
  assert.equal(findAdjustments([bought], offers, "2026-12-23").length, 1);
  assert.equal(findAdjustments([bought, adjustment], offers, "2026-12-23").length, 0);
  // A later purchase that got the coupon at the register does NOT count as adjusting the old one.
  const boughtAgainOnSale = { transactionDate: "2026-12-22", transactionBarcode: "B3", itemArray: [
    { itemNumber: "1812167", itemDescription01: "1500TURM220", unit: 1, amount: 39.99 },
    { itemNumber: "405505", itemDescription01: "/1812167", unit: -1, amount: -10 },
  ] };
  const m = findAdjustments([bought, boughtAgainOnSale], offers, "2026-12-23");
  assert.deepEqual(m.map((x) => x.purchaseDate), ["2026-12-01"]);
});
