// Match warehouse receipts against current Warehouse Savings offers.
// Pure function, no chrome.* — unit-tested in Node.
//
// Two kinds of result:
//  - "adjust": bought within the last 30 days. Costco's price adjustment policy:
//    ask the membership counter for the difference.
//  - "rebuy":  bought more than 30 days ago (up to historyDays). No price adjustment,
//    but some members buy a new one at the sale price and return the old one under
//    Costco's return policy. That is Costco's call, so it is shown separately.

const DAY = 24 * 60 * 60 * 1000;

/** "11/20/2025" | "2025-11-20" | "2025-11-20T10:00:00" -> "2025-11-20" */
export function toISODate(s) {
  if (!s) return null;
  let m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = String(s).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return null;
}

const ms = (iso) => Date.parse(iso + "T00:00:00Z");
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const num = (x) => (x == null || x === "" ? 0 : Number(x));

/**
 * Item numbers that already got an instant-savings line on this receipt.
 * On Costco receipts the coupon is its own line: negative amount and a
 * description like "/2014371" pointing at the item it discounts.
 */
function discountedOnReceipt(receipt) {
  const set = new Set();
  for (const it of receipt.itemArray || []) {
    const d = String(it.itemDescription01 || "").trim();
    const m = d.match(/^\/\s*(\d{3,8})/);
    if (m && num(it.amount) < 0) set.add(m[1]);
  }
  return set;
}

/**
 * Item number -> dates (ms) on which units of it were returned.
 * A return shows up as a line with a negative amount that is not a coupon line.
 */
function returnsByItem(receipts) {
  const map = new Map();
  for (const r of receipts || []) {
    const d = toISODate(r.transactionDate || r.transactionDateTime);
    if (!d) continue;
    for (const it of r.itemArray || []) {
      const n = String(it.itemNumber || "").trim();
      const desc = String(it.itemDescription01 || "").trim();
      if (!n || num(it.amount) >= 0 || desc.startsWith("/")) continue;
      if (!map.has(n)) map.set(n, []);
      map.get(n).push(ms(d));
    }
  }
  return map;
}

/**
 * Item number -> dates (ms) of price adjustments already given.
 * Costco records a price adjustment as its own receipt: a coupon line "/1812167"
 * with a negative amount, and no sale line for the item itself on that receipt.
 * (A coupon next to a sale line of the same item is just a discounted purchase.)
 */
function adjustmentsByItem(receipts) {
  const map = new Map();
  for (const r of receipts || []) {
    const d = toISODate(r.transactionDate || r.transactionDateTime);
    if (!d) continue;
    const sold = new Set(
      (r.itemArray || []).filter((it) => num(it.amount) > 0).map((it) => String(it.itemNumber || "").trim())
    );
    for (const n of discountedOnReceipt(r)) {
      if (sold.has(n)) continue;
      if (!map.has(n)) map.set(n, []);
      map.get(n).push(ms(d));
    }
  }
  return map;
}

/**
 * @param {Array} receipts  from Costco's receipts GraphQL API
 * @param {{validFrom:string|null, validTo:string|null, offers:Array}} offerSet  from parseOffers
 * @param {string} todayISO "YYYY-MM-DD"
 * @param {{adjustDays?: number, historyDays?: number}} opts
 */
export function findAdjustments(receipts, offerSet, todayISO, opts = {}) {
  const adjustDays = opts.adjustDays ?? opts.windowDays ?? 30;
  const historyDays = Math.max(adjustDays, opts.historyDays ?? adjustDays);
  const today = ms(todayISO);
  const { validFrom, validTo } = offerSet;

  // The promotion must be running today for a request to be honored.
  if (validFrom && today < ms(validFrom)) return [];
  if (validTo && today > ms(validTo)) return [];

  // item number -> offer (warehouse-usable only)
  const byItem = new Map();
  for (const o of offerSet.offers || []) {
    if (o.channel === "online") continue;
    for (const n of o.itemNumbers) byItem.set(String(n), o);
  }

  const returned = returnsByItem(receipts);
  const adjusted = adjustmentsByItem(receipts);
  const results = [];
  const seen = new Set();
  for (const r of receipts || []) {
    const pDate = toISODate(r.transactionDate || r.transactionDateTime);
    if (!pDate) continue;
    const p = ms(pDate);
    const age = Math.round((today - p) / DAY);
    if (age < 0 || age > historyDays) continue;
    if (validTo && p > ms(validTo)) continue;

    const already = discountedOnReceipt(r);
    for (const it of r.itemArray || []) {
      const n = String(it.itemNumber || "").trim();
      const amount = num(it.amount);
      if (!n || amount <= 0) continue; // skip coupons / returns
      const offer = byItem.get(n);
      if (!offer || already.has(n)) continue;
      // Returned on or after this purchase: nothing left to adjust.
      if ((returned.get(n) || []).some((t) => t >= p)) continue;
      // Already price-adjusted on or after this purchase.
      if ((adjusted.get(n) || []).some((t) => t >= p)) continue;

      const key = `${r.transactionBarcode || pDate}|${n}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const qty = Math.max(1, Math.abs(num(it.unit)) || 1);
      const refund = Math.min(offer.discount * qty, amount);
      const type = age <= adjustDays ? "adjust" : "rebuy";
      // adjust: 30 days from purchase, but not past the promotion's end.
      // rebuy:  the new one has to be bought while the promotion runs.
      let deadline = type === "adjust" ? p + adjustDays * DAY : validTo ? ms(validTo) : today;
      if (validTo) deadline = Math.min(deadline, ms(validTo));

      results.push({
        key,
        type,
        ageDays: age,
        itemNumber: n,
        description: [it.itemDescription01, it.itemDescription02].filter(Boolean).join(" ").trim(),
        offerTitle: offer.title,
        image: offer.image || null,
        purchaseDate: pDate,
        warehouse: r.warehouseName || r.warehouseShortName || "",
        receiptBarcode: r.transactionBarcode || "",
        qty,
        paid: amount,
        discountPerUnit: offer.discount,
        refund: Math.round(refund * 100) / 100,
        deadline: iso(deadline),
        daysLeft: Math.round((deadline - today) / DAY),
        // Bought while the promo was already running but the coupon was not applied.
        missedAtRegister: !!validFrom && p >= ms(validFrom),
      });
    }
  }
  const order = { adjust: 0, rebuy: 1 };
  return results.sort((a, b) => order[a.type] - order[b.type] || a.daysLeft - b.daysLeft || b.refund - a.refund);
}
