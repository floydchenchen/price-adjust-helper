// Parse the Costco "Warehouse Savings" page (https://www.costco.com/o/-/warehouse-savings)
// from its rendered text (document.body.innerText) into a list of offers.
// Pure function: no DOM, no chrome.* — so it can be unit-tested in Node.

/**
 * @typedef {Object} Offer
 * @property {string[]} itemNumbers
 * @property {string}   title
 * @property {number}   discount     dollars off per unit
 * @property {number|null} price     price after discount, if shown
 * @property {string}   channel      "warehouse" | "online" | "both"
 * @property {string|null} validFrom ISO date
 * @property {string|null} validTo   ISO date
 */

function normalize(text) {
  return text
    .replace(/\r/g, "")
    // "$\n9\n.\n99" -> "$9.99" ; "$\n1\n,\n900" -> "$1,900" ; "$\n150" -> "$150"
    .replace(/\$\s*\n((?:[\d.,]+\n?)+)/g, (_, digits) => "$" + digits.replace(/\n/g, "") + "\n")
    .replace(/[ \t\u00a0\u200b]+/g, " ");
}

function money(s) {
  return s == null ? null : Number(String(s).replace(/,/g, ""));
}

function usDate(s) {
  const m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (!m) return null;
  let y = Number(m[3]);
  if (y < 100) y += 2000;
  return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}

/** Give each offer the photo whose alt text equals its title. */
export function attachImages(offerSet, images = []) {
  const norm = (s) => String(s).toLowerCase().replace(/\s+/g, " ").trim();
  const byAlt = new Map();
  for (const i of images || []) if (!byAlt.has(norm(i.alt))) byAlt.set(norm(i.alt), i.src);
  const alts = [...byAlt.keys()];
  for (const o of offerSet.offers) {
    const n = norm(o.name || o.title);
    const t = norm(o.title);
    let key = [n, t].find((k) => byAlt.has(k));
    // Fallback: alt text that starts with the name, or the name that starts with the alt.
    if (!key && n.length > 8) key = alts.find((a) => a.length > 8 && (a.startsWith(n) || n.startsWith(a)));
    o.image = key ? byAlt.get(key) : null;
  }
  return offerSet;
}

/** @returns {{validFrom: string|null, validTo: string|null, offers: Offer[]}} */
export function parseOffers(rawText) {
  const text = normalize(rawText);
  const lines = text.split("\n").map((l) => l.trim());

  const valid = text.match(/Valid\s+(\d{1,2}\/\d{1,2}\/\d{2,4})\s*-\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/i);
  const validFrom = valid ? usDate(valid[1]) : null;
  const validTo = valid ? usDate(valid[2]) : null;

  const itemIdx = [];
  lines.forEach((l, i) => {
    if (/^Item\s+\d/.test(l)) itemIdx.push(i);
  });

  const offers = [];
  for (let k = 0; k < itemIdx.length; k++) {
    const i = itemIdx[k];
    const end = k + 1 < itemIdx.length ? itemIdx[k + 1] : Math.min(lines.length, i + 25);
    const itemNumbers = (lines[i].match(/\d{3,8}/g) || []);
    // Look back a few lines for the channel label ("Warehouse & Online", "Online Only").
    const prev = k > 0 ? itemIdx[k - 1] + 1 : 0;
    let headLines = lines.slice(Math.max(prev, i - 8), i);
    const cut = headLines.map((l) => /^Buy Online$/i.test(l)).lastIndexOf(true);
    if (cut >= 0) headLines = headLines.slice(cut + 1);
    const head = headLines.join(" ");

    // Tile layout: [category] Name / channel label lines / Name / [size line] / Item ...
    // The lines after the channel label are the name, then an optional size/spec line.
    const isLabel = (l) => l === "" || l === "&" || /^(Warehouse|Online|Online[- ]Only|In[- ]Warehouse( Only)?)$/i.test(l);
    const lastLabel = headLines.map(isLabel).lastIndexOf(true);
    const after = headLines.slice(lastLabel + 1).filter(Boolean);
    const name = after[0] || lines[i - 1] || "";
    const spec = after.slice(1).join(", ");
    const title = spec ? `${name}, ${spec}` : name;

    let channel = "both";
    if (/Online[- ]Only/i.test(head)) channel = "online";
    else if (/Warehouse/i.test(head) && !/Online/i.test(head)) channel = "warehouse";

    // Body of this tile: from the Item line up to the next Item line.
    const body = lines.slice(i + 1, end).join("\n");
    let discount = null;
    let price = null;
    let m;
    if ((m = body.match(/\$([\d,]+(?:\.\d{2})?)\s*\n?\s*After\s*\$([\d,]+(?:\.\d{2})?)\s*OFF/i))) {
      price = money(m[1]);
      discount = money(m[2]);
    } else if ((m = body.match(/\$([\d,]+(?:\.\d{2})?)\s*OFF/i))) {
      discount = money(m[1]);
    } else if ((m = body.match(/Save\s*\n*\s*\$([\d,]+(?:\.\d{2})?)(?![\d,.])(?!\s*\n*\s*-)/i))) {
      discount = money(m[1]);
    }
    if (!discount || !itemNumbers.length) continue;

    offers.push({ itemNumbers, title, name, discount, price, channel, validFrom, validTo });
  }
  return { validFrom, validTo, offers };
}
