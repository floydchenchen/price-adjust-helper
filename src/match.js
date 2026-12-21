// Match warehouse receipts against current Warehouse Savings offers.
// Pure function, no chrome.* — unit-tested in Node.
//
// Costco rule (US): if the price drops within 30 days of purchase, the member can
// get the difference back. In practice that means: a current coupon applies to
// something you paid full price for in the last 30 days.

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
 * @param {Array} receipts  from Costco's receipts GraphQL API
 * @param {{validFrom:string|null, validTo:string|null, offers:Array}} offerSet  from parseOffers
 * @param {string} todayISO "YYYY-MM-DD"
 * @param {{windowDays?: number}} opts
 */
export function findAdjustments(receipts, offerSet, todayISO, opts = {}) {
  const windowDays = opts.windowDays ?? 30;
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

  const results = [];
  const seen = new Set();
  for (const r of receipts || []) {
    const pDate = toISODate(r.transactionDate || r.transactionDateTime);
    if (!pDate) continue;
    const p = ms(pDate);
    const age = Math.round((today - p) / DAY);
    if (age < 0 || age > windowDays) continue;
    if (validTo && p > ms(validTo)) continue;

    const already = discountedOnReceipt(r);
    for (const it of r.itemArray || []) {
      const n = String(it.itemNumber || "").trim();
      const amount = num(it.amount);
      if (!n || amount <= 0) continue; // skip coupons / returns
      const offer = byItem.get(n);
      if (!offer || already.has(n)) continue;

      const key = `${r.transactionBarcode || pDate}|${n}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const qty = Math.max(1, Math.abs(num(it.unit)) || 1);
      const refund = Math.min(offer.discount * qty, amount);
      let deadline = p + windowDays * DAY;
      if (validTo) deadline = Math.min(deadline, ms(validTo));

      results.push({
        key,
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
  return results.sort((a, b) => a.daysLeft - b.daysLeft || b.refund - a.refund);
}
